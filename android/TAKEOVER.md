# NallyHermes Android: takeover plan

Goal: the native app becomes the primary way to talk to Nally (the agent in `v4`), replacing Telegram
as the main chat interface, and gives Nally controlled device access the way Gemini, Bixby and Siri do.

This branch (`takeover/foundation`) is the first slice. Nothing here has been compiled yet: build it in
Android Studio or CI before merging.

## Audit findings

### Voice call path

| # | Finding | Status |
|---|---------|--------|
| 1 | `reconnectAttempt` reset to 0 on every `Listening`, so a server that drops the socket every few seconds reconnected forever with the mic held open. | Fixed: budget only refills after 15 s of stable listening. |
| 2 | Backend detail reached the UI (`DEEPGRAM_API_KEY`, `VOICE_ENABLED`, `WS 1006`, PCM format text). | Fixed: `friendlyMessage()` maps to short sentences; raw text goes to logcat. |
| 3 | A permanent `AUDIOFOCUS_LOSS` (another app starts media) leaves the UI on Interrupted with no recovery. | Open. `NativeVoiceSession.requestAudioFocus` |
| 4 | API < 31 never starts Bluetooth SCO, so a Bluetooth headset mic is not used. | Open. `configureLegacyRoute` |
| 5 | An expired login (HTTP 401 on the ticket) ends the call with text only; it should route to sign-in. | Open. Needs a typed error from `MobileApi`. |
| 6 | Audio-focus callback mutates `phase` on the main thread while OkHttp threads read it. | Open. Make `phase` update go through one thread. |
| 7 | No hardware / headset button hang-up, no ringing-style call UI. | Open. |

### Architecture

`ui/NallyHermesApp.kt` is about 107 KB: login, pairing, sync, chat, composer, settings and navigation
in one file. Every redesign below is risky until it is split. Proposed layout:

```
ui/auth/       LoginScreen, PairingScreen, BloomLoginBackdrop
ui/chat/       ChatScreen, MessageList, Composer, AttachmentTray, ApprovalCard
ui/settings/   SettingsScreen, rows, device-access screen
ui/components/ icons, buttons, empty/error states
ui/theme/      tokens, type scale, motion
```

### Login

The existing backdrop drew its colour fields at 4 to 8 percent alpha, so the gradients were barely
visible. `BloomLoginBackdrop` (this branch) uses Screen-blended light sources at 20 to 46 percent with
one shared looping phase. It is not wired in yet: `NallyHermesApp.kt` still calls
`PolishedLoginBackdrop()`. Wiring it is part of the file split.

### Telegram dependence (what has to move native)

| Today | Native replacement |
|-------|--------------------|
| Approvals: "Approval in Telegram" card, `awaiting_approval` status | In-app approval sheet with approve / deny, action summary, expiry |
| Sign-in: Telegram login or `/mobile` one-time code | Keep as options; add Google/GitHub/email as first-class |
| Account linking: "send /linknallyaccount in Telegram" | Link flow inside Settings |
| Attachments: none in the composer today | Photo, camera, file and voice-note attachments |
| Settings rows that only show a toast (Appearance, Skills, Connectors, Voice persona) | Real screens |

Backend work is required for approvals and attachments (new mobile endpoints on `v4`). Nothing in this
branch assumes their shape yet.

## Device control (Companion)

Existing: protocol, registry with confirmation tiers, bound service, four actions
(`get_battery`, `set_volume`, `set_flashlight`, `launch_app`).

Roadmap, in order:

1. Enforce confirmation tiers (the tiers are declared, nothing blocks on them yet).
2. Tool schema on the `v4` side so the agent can emit `CompanionRequest`s, with a signed, short-lived
   channel from server to device.
3. In-app approval UI for SOFT / HARD actions, and an audit log screen of everything Nally did.
4. Capabilities that need runtime permission: notifications (NotificationListenerService), contacts,
   calendar, SMS / calls (default-dialer limits apply), media search.
5. Screen control through an AccessibilityService. Highest risk, so last, behind HARD confirmation
   and an explicit Settings opt-in.
6. Register as the device assistant role (`NallyAssistant` already exists) so the power-button gesture
   opens Nally.

Hard rules: only registry action ids are callable; every capability declares its permission; nothing
in the HARD tier runs without an on-screen tap that the agent cannot synthesise.

## Order of work

1. (this commit) voice reconnect fix and error text, bloom backdrop, this plan
2. Split `NallyHermesApp.kt`, wire the bloom backdrop, no visual change elsewhere
3. Design tokens and type scale, then the chat surface and composer
4. Attachments, then native approvals (needs backend endpoints)
5. Settings rebuilt as real screens
6. Companion enforcement, tool schema, approval UI
