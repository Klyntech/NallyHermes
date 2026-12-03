"""Bounded Playwright browser automation for agent use.

Safety:
  - public http(s) URLs only (reuse crawler SSRF checks)
  - single browser process, limited concurrency
  - action/timeout/result size caps
  - no file://, no privileged browser flags
  - browser contexts persist only inside an authenticated, six-hour session
"""
from __future__ import annotations

import asyncio
import base64
import logging
import os
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Literal

from .crawler import is_public_url, normalize_url

logger = logging.getLogger(__name__)

_browser_lock = asyncio.Lock()
_sessions_lock = asyncio.Lock()
_playwright = None
_browser = None
_browser_init_error: str | None = None

MAX_ACTIONS = 12
MAX_TABS = 3
MAX_PERSISTED_SESSIONS = 32
BROWSER_SESSION_TTL_SECONDS = 6 * 60 * 60
DEFAULT_TIMEOUT_MS = 12_000
MAX_EXTRACT_CHARS = 40_000
MAX_SCREENSHOT_BYTES = 1_500_000

ActionType = Literal[
    "goto",
    "click",
    "type",
    "press",
    "wait",
    "wait_ms",
    "extract",
    "screenshot",
    "new_tab",
    "switch_tab",
    "close_tab",
    "evaluate",  # disabled by default for safety unless explicitly allowed
]


@dataclass
class BrowserSession:
    session_id: str
    context: Any
    pages: list[Any]
    active: int
    created_at: float
    last_used_at: float

    @property
    def expires_at(self) -> float:
        # The six-hour limit is absolute for each session, not extended by use.
        return self.created_at + BROWSER_SESSION_TTL_SECONDS


_sessions: dict[str, BrowserSession] = {}


def browser_enabled() -> bool:
    return os.getenv("PLAYWRIGHT_ENABLED", "false").lower() in {"1", "true", "yes"}


def _iso_timestamp(epoch_seconds: float) -> str:
    return datetime.fromtimestamp(epoch_seconds, tz=timezone.utc).isoformat().replace("+00:00", "Z")


async def _ensure_browser():
    global _playwright, _browser, _browser_init_error
    if _browser is not None:
        return _browser
    if _browser_init_error:
        raise RuntimeError(_browser_init_error)
    if not browser_enabled():
        raise RuntimeError("Playwright browser is disabled. Set PLAYWRIGHT_ENABLED=true.")

    async with _browser_lock:
        if _browser is not None:
            return _browser
        try:
            from playwright.async_api import async_playwright

            _playwright = await async_playwright().start()
            _browser = await _playwright.chromium.launch(
                headless=True,
                args=[
                    "--disable-dev-shm-usage",
                    "--no-sandbox",
                    "--disable-gpu",
                    "--disable-extensions",
                    "--disable-background-networking",
                ],
            )
            return _browser
        except Exception as exc:  # noqa: BLE001
            _browser_init_error = f"Playwright init failed: {exc}"
            logger.exception("playwright init failed")
            raise RuntimeError(_browser_init_error) from exc


async def _assert_public(url: str) -> str:
    normalized = normalize_url(url)
    if not normalized:
        raise ValueError("URL must be http(s) without credentials or nonstandard ports")
    if not await is_public_url(normalized):
        raise ValueError("URL is not a permitted public HTTP(S) destination")
    return normalized


async def _close_session(session: BrowserSession) -> None:
    try:
        await session.context.close()
    except Exception:  # noqa: BLE001
        logger.debug("browser session close failed", exc_info=True)


async def _reap_expired_sessions(now: float | None = None) -> None:
    now = now if now is not None else time.time()
    expired: list[BrowserSession] = []
    async with _sessions_lock:
        for session_id, session in list(_sessions.items()):
            if session.expires_at <= now:
                expired.append(_sessions.pop(session_id))
    for session in expired:
        await _close_session(session)


async def _create_session() -> BrowserSession:
    browser = await _ensure_browser()
    now = time.time()
    context = await browser.new_context(
        user_agent="NallyCreepyCrawley/0.6.9 (+bounded playwright agent browser)",
        viewport={"width": 1280, "height": 720},
        java_script_enabled=True,
        ignore_https_errors=False,
    )
    session = BrowserSession(
        session_id=uuid.uuid4().hex,
        context=context,
        pages=[await context.new_page()],
        active=0,
        created_at=now,
        last_used_at=now,
    )
    evicted: BrowserSession | None = None
    async with _sessions_lock:
        if len(_sessions) >= MAX_PERSISTED_SESSIONS:
            oldest_id = min(_sessions, key=lambda item: _sessions[item].last_used_at)
            evicted = _sessions.pop(oldest_id)
        _sessions[session.session_id] = session
    if evicted is not None:
        await _close_session(evicted)
    return session


async def _get_session(session_id: str | None) -> BrowserSession:
    await _reap_expired_sessions()
    if not session_id:
        return await _create_session()
    async with _sessions_lock:
        session = _sessions.get(session_id)
        if session is not None:
            session.last_used_at = time.time()
    if session is None:
        raise ValueError("browser session not found or expired; omit session_id to create a new session")
    return session


async def close_browse_sessions() -> None:
    """Close all persisted contexts during application shutdown."""
    async with _sessions_lock:
        sessions = list(_sessions.values())
        _sessions.clear()
    for session in sessions:
        await _close_session(session)


async def run_browse_session(
    actions: list[dict[str, Any]],
    *,
    session_id: str | None = None,
    allow_evaluate: bool = False,
) -> dict[str, Any]:
    """Run a bounded sequence of browser actions in a six-hour persisted session."""
    if not actions:
        raise ValueError("actions must be a non-empty list")
    if len(actions) > MAX_ACTIONS:
        raise ValueError(f"at most {MAX_ACTIONS} actions allowed")

    started = time.perf_counter()
    session = await _get_session(session_id)
    session.last_used_at = time.time()
    pages = session.pages
    active = session.active
    context = session.context
    step_logs: list[dict[str, Any]] = []
    extract_text: str | None = None
    extract_html_len = 0
    screenshot_b64: str | None = None
    final_url: str | None = None
    title: str | None = None

    for index, raw in enumerate(actions):
        action_type = str(raw.get("type") or "").strip().lower()
        page = pages[active]
        step: dict[str, Any] = {"index": index, "type": action_type, "ok": False}

        try:
            if action_type == "goto":
                url = await _assert_public(str(raw.get("url") or ""))
                timeout = int(raw.get("timeout_ms") or DEFAULT_TIMEOUT_MS)
                timeout = min(max(timeout, 1000), 30_000)
                response = await page.goto(url, wait_until="domcontentloaded", timeout=timeout)
                final_url = page.url
                title = await page.title()
                step["url"] = final_url
                step["status"] = response.status if response else None
                step["ok"] = True

            elif action_type == "click":
                selector = str(raw.get("selector") or "").strip()
                if not selector:
                    raise ValueError("click requires selector")
                timeout = min(int(raw.get("timeout_ms") or 8_000), 20_000)
                await page.click(selector, timeout=timeout)
                final_url = page.url
                step["selector"] = selector
                step["url"] = final_url
                step["ok"] = True

            elif action_type == "type":
                selector = str(raw.get("selector") or "").strip()
                text = str(raw.get("text") or "")
                if not selector:
                    raise ValueError("type requires selector")
                if len(text) > 4_000:
                    raise ValueError("type text too long")
                timeout = min(int(raw.get("timeout_ms") or 8_000), 20_000)
                clear = bool(raw.get("clear", True))
                if clear:
                    await page.fill(selector, text, timeout=timeout)
                else:
                    await page.type(selector, text, timeout=timeout)
                step["selector"] = selector
                step["ok"] = True

            elif action_type == "press":
                key = str(raw.get("key") or "").strip()
                if not key:
                    raise ValueError("press requires key")
                selector = str(raw.get("selector") or "").strip()
                if selector:
                    await page.press(selector, key, timeout=8_000)
                else:
                    await page.keyboard.press(key)
                step["key"] = key
                step["ok"] = True

            elif action_type == "wait":
                selector = str(raw.get("selector") or "").strip()
                state = str(raw.get("state") or "visible")
                timeout = min(int(raw.get("timeout_ms") or 10_000), 25_000)
                if not selector:
                    raise ValueError("wait requires selector")
                await page.wait_for_selector(selector, state=state, timeout=timeout)
                step["selector"] = selector
                step["ok"] = True

            elif action_type == "wait_ms":
                ms = min(max(int(raw.get("ms") or 500), 0), 10_000)
                await page.wait_for_timeout(ms)
                step["ms"] = ms
                step["ok"] = True

            elif action_type == "extract":
                try:
                    text = await page.inner_text("body", timeout=5_000)
                except Exception:  # noqa: BLE001
                    text = await page.content()
                text = (text or "").strip()
                if len(text) > MAX_EXTRACT_CHARS:
                    text = text[:MAX_EXTRACT_CHARS]
                extract_text = text
                html = await page.content()
                extract_html_len = len(html or "")
                final_url = page.url
                title = await page.title()
                step["chars"] = len(text)
                step["ok"] = True

            elif action_type == "screenshot":
                full_page = bool(raw.get("full_page", False))
                data = await page.screenshot(full_page=full_page, type="png")
                if len(data) > MAX_SCREENSHOT_BYTES:
                    data = await page.screenshot(full_page=False, type="png")
                if len(data) > MAX_SCREENSHOT_BYTES:
                    raise ValueError("screenshot too large")
                screenshot_b64 = base64.b64encode(data).decode("ascii")
                step["bytes"] = len(data)
                step["ok"] = True

            elif action_type == "new_tab":
                if len(pages) >= MAX_TABS:
                    raise ValueError(f"at most {MAX_TABS} tabs allowed")
                pages.append(await context.new_page())
                active = len(pages) - 1
                step["tab"] = active
                step["ok"] = True

            elif action_type == "switch_tab":
                tab = int(raw.get("tab", 0))
                if tab < 0 or tab >= len(pages):
                    raise ValueError("invalid tab index")
                active = tab
                step["tab"] = active
                step["ok"] = True

            elif action_type == "close_tab":
                if len(pages) <= 1:
                    raise ValueError("cannot close the last tab")
                tab = int(raw.get("tab", active))
                if tab < 0 or tab >= len(pages):
                    raise ValueError("invalid tab index")
                await pages[tab].close()
                pages.pop(tab)
                if active >= len(pages):
                    active = len(pages) - 1
                elif active > tab:
                    active -= 1
                step["tab"] = active
                step["ok"] = True

            elif action_type == "evaluate":
                if not allow_evaluate:
                    raise ValueError("evaluate is disabled (set allow_evaluate only for trusted operators)")
                expression = str(raw.get("expression") or "")
                if not expression or len(expression) > 2_000:
                    raise ValueError("invalid evaluate expression")
                result = await page.evaluate(expression)
                step["result"] = result
                step["ok"] = True

            else:
                raise ValueError(f"unsupported action type: {action_type}")

        except Exception as exc:  # noqa: BLE001
            step["ok"] = False
            step["error"] = str(exc)[:240]
            step_logs.append(step)
            break
        else:
            step_logs.append(step)

    session.pages = pages
    session.active = active
    session.last_used_at = time.time()

    if extract_text is None and pages:
        page = pages[active]
        try:
            extract_text = (await page.inner_text("body", timeout=5_000) or "").strip()[:MAX_EXTRACT_CHARS]
            final_url = page.url
            title = await page.title()
        except Exception:  # noqa: BLE001
            pass

    return {
        "ok": all(s.get("ok") for s in step_logs) if step_logs else False,
        "session_id": session.session_id,
        "session_expires_at": _iso_timestamp(session.expires_at),
        "final_url": final_url,
        "title": title,
        "content": extract_text or "",
        "content_chars": len(extract_text or ""),
        "html_chars": extract_html_len,
        "screenshot_base64": screenshot_b64,
        "tabs": len(pages),
        "active_tab": active,
        "steps": step_logs,
        "duration_seconds": round(time.perf_counter() - started, 3),
        "engine": "playwright-chromium",
    }
