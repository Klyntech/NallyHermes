"""Bounded Playwright browser automation for agent use.

Safety:
  - public http(s) URLs only (reuse crawler SSRF checks)
  - single browser process, limited concurrency
  - action/timeout/result size caps
  - no file://, no privileged browser flags
"""
from __future__ import annotations

import asyncio
import base64
import logging
import os
import time
from typing import Any, Literal
from urllib.parse import urlparse

from .crawler import is_public_url, normalize_url

logger = logging.getLogger(__name__)

_browser_lock = asyncio.Lock()
_playwright = None
_browser = None
_browser_init_error: str | None = None

MAX_ACTIONS = 12
MAX_TABS = 3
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


def browser_enabled() -> bool:
    return os.getenv("PLAYWRIGHT_ENABLED", "false").lower() in {"1", "true", "yes"}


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


async def run_browse_session(actions: list[dict[str, Any]], *, allow_evaluate: bool = False) -> dict[str, Any]:
    """Run a bounded sequence of browser actions in one session."""
    if not actions:
        raise ValueError("actions must be a non-empty list")
    if len(actions) > MAX_ACTIONS:
        raise ValueError(f"at most {MAX_ACTIONS} actions allowed")

    browser = await _ensure_browser()
    started = time.perf_counter()
    context = await browser.new_context(
        user_agent="NallyCreepyCrawley/0.6 (+bounded playwright agent browser)",
        viewport={"width": 1280, "height": 720},
        java_script_enabled=True,
        ignore_https_errors=False,
    )
    pages = [await context.new_page()]
    active = 0
    step_logs: list[dict[str, Any]] = []
    extract_text: str | None = None
    extract_html_len = 0
    screenshot_b64: str | None = None
    final_url: str | None = None
    title: str | None = None

    try:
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
                    # Prefer readable text; fall back to body inner_text.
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
                        # retry viewport-only smaller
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
                # Stop on hard failures for navigation/security; continue optional?
                if action_type in {"goto", "evaluate"} or "not a permitted" in str(exc):
                    break
                # For click/type/wait failures, stop to avoid cascading nonsense
                break
            else:
                step_logs.append(step)

        # Auto-extract if never requested and page exists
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
    finally:
        await context.close()
