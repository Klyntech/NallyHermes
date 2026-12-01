# NallyHermes Android: takeover plan

Goal: the native app becomes the primary way to talk to Nally (the agent in `v4`), replacing Telegram
as the main chat interface, and gives Nally controlled device access the way Gemini, Bixby and Siri do.

Nothing on this branch has been compiled yet. Build it in Android Studio or CI before merging, and
expect to fix a few import or type errors from the file split.

## Done on this branch

| Area | Change |
|------|--------|
| Voice | Reconnect budget refills only after 15 s of stable listening (was: reset on every Listening, so a flapping server caused an endless reconnect loop with the mic open). |
| Voice | Backend detail (`DEEPGRAM_API_KEY`, `VOICE_ENABLED`, `WS 1006`, PCM jargon) no longer reaches the UI; `friendlyMessage()` maps it to short sentences and the raw text goes to logcat. |
| Login | `BloomLoginBackdrop`: Screen-blended violet, blue, sage and ember light sources at 20 to 46 percent alpha (old backdrop was 4 to 8 percent). Also used behind the pairing, welcome-back and sync screens so sign-in feels like one surface. |
| Structure | `NallyHermesApp.kt` went from about 107 KB to about 30 KB (shell only). Screens now live in `AuthScreens.kt`, `ChatScreen.kt`, `ChatComposer.kt`, `SettingsScreen.kt`, with a shared `NallyIcon` in `Components.kt`. |
| Sync | Message polling backs off (1.5 s up to 12 s) while the network is failing and resets on success. |
| Settings | Removed rows that only showed a toast and did nothing (Skills, Connectors, the fake "Voice persona" toggle). App Updates is now a row in the App group. |
| Copy | Sign-in and sync text no longer says everything is "synced with Telegram"; approval and failure messages are plainer. |

## Still open

### Voice call path

| # | Finding | Where |
|---|---------|-------|
| 3 | A permanent `AUDIOFOCUS_LOSS` leaves the UI on Interrupted until the user speaks (audio still recovers on the next reply). | `NativeVoiceSession.requestAudioFocus` |
| 4 | API < 31 never starts Bluetooth SCO, so a Bluetooth headset mic is not used. | `NativeVoiceSession.configureLegacyRoute` |
| 5 | An expired login (HTTP 401 on the ticket) ends the call with text only; it should route to sign-in. Needs a typed error from `MobileApi`. | `VoiceCallManager.connect` |
| 6 | The audio-focus callback mutates `phase` on the main thread while OkHttp threads read it. | `NativeVoiceSession` |
| 7 | No headset-button hang-up and no incoming-call style UI. | new |

### Needs backend work on `v4`

| Today | Native replacement |
|-------|--------------------|
| Approvals happen in Telegram ("Approval needed" card) | In-app approve / deny sheet with action summary and expiry. Needs a mobile approvals endpoint. |
| Attachments do not exist in the composer | Photo, camera, file and voice-note attachments. Needs an upload endpoint and a message schema with attachment refs. |
| Account linking: "send /linknallyaccount in Telegram" | Link Google / GitHub from Settings. Needs an authenticated link-start endpoint. |
| Email sign-in shows "coming in a later build" | Real email sign-in. |

### Design system

Screens still use scattered literal colours and dp values. Next: a `theme/` token set (colour roles,
type scale, spacing, radius, motion), then move each screen onto it so a restyle is one file.

## Device control (Companion)

Existing: protocol, registry with confirmation tiers, bound service, four actions
(`get_battery`, `set_volume`, `set_flashlight`, `launch_app`).

Roadmap, in order:

1. Enforce confirmation tiers (declared, but nothing blocks on them yet).
2. Tool schema on the `v4` side so the agent can emit `CompanionRequest`s, over a signed, short-lived
   channel from server to device.
3. In-app approval UI for SOFT / HARD actions, plus an audit-log screen of everything Nally did.
4. Capabilities that need runtime permission: notifications (NotificationListenerService), contacts,
   calendar, SMS / calls (default-dialer limits apply), media search.
5. Screen control through an AccessibilityService. Highest risk, so last, behind HARD confirmation and
   an explicit Settings opt-in.
6. Register as the device assistant role (`NallyAssistant` already exists) so the power-button gesture
   opens Nally.

Hard rules: only registry action ids are callable; every capability declares its permission; nothing in
the HARD tier runs without an on-screen tap that the agent cannot synthesise.

## Order of work from here

1. Merge this branch after a clean build and a device smoke test (sign-in, sync, chat, voice call, settings).
2. Design tokens and type scale, then restyle chat and composer onto them.
3. Companion enforcement (tiers), then the `v4` tool schema.
4. Backend approvals and attachments endpoints, then the native UI for them.
5. Remaining voice items above.
