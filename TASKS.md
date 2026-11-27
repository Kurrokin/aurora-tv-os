# Tasks

Status: ✅ done and verified on the TV · 🟡 done in code, not deployed or not verified · 🔨 in progress · ⬜ not started · ⛔ declined

## Round 1 (original request)

- ✅ Channel ▲/▼ → brightness ±5
- 🟡 LIST (left of 0) → screen off that stays off in every app incl. YouTube (bound, not pressed yet)
- ✅ Alexa → brightness 0 (press again restores)
- 🟡 LG Channels (1043) → Eco picture mode (bound, not pressed yet)
- 🟡 Movies (1083) → fireworks screensaver (bound, not pressed yet)
- ✅ Launcher that looks like the user's screenshot (clock, date, weather, app dock)
- ✅ Daily Bing wallpaper
- ✅ Long-press OK on an app: Open / Move / Remove / Add apps
- ✅ Home button opens Aurora; Aurora opens at boot
- ✅ Screensaver after 15 s idle, never during video, HDMI or live TV
- ✅ ACR / ad hosts blocked (HDMI untouched). User should still turn off **Live Plus** in the TV menu.

## Round 2 (2026-11-26)

- 🟡 **[HIGH]** Screensaver popping up when switching screens and ignoring the remote
  - ✅ backend: own fireworks + `returnTo`, idle reset on app switch, lginputhook log as activity signal
  - 🟡 `app/main.js`: any key / click / wheel during fireworks relaunches `returnTo`
  - ⬜ deploy + verify: idle 15 s in another app → fireworks; press any key → back where you were
- 🟡 No brightness toast from the remote buttons
- 🟡 Eco button toggles back to the last non-Eco picture mode
- 🟡 Weather in London
- 🟡 Everything smaller; clock moves every 2 minutes
- 🟡 New look from the reference video (v1.1.0; tested in desktop Chromium only)
  - ✅ markup, styles, spatial focus navigation, long-press OK, control center, Apps and Wallpapers views
  - ✅ `index.next.html` is now `index.html`
  - ⬜ deploy, then run the TV checklist in HANDOFF.md
- 🟡 Wallpaper swap backend (`POST /wallpaper`, `GET /wallpapers`)
- 🟡 **Debloat**: script written (`tv/debloat.sh` + `tv/debloat.conf`), tested on a fake filesystem only, **never run on the TV**
  - ⬜ run `debloat.sh plan` on the TV and review the matches
  - ⬜ **user approves the list**
  - ⬜ `debloat.sh apply --yes`, reboot, check that everything still works
  - User apps in the list (backed up to `/media/developer/aurora/backup/`, then uninstalled): Apple TV, Disney+ (two copies),
    PlxNative, Watched Stream, Homebrew Channel Updater
  - Built-in LG apps (hidden with a bind mount, reversible): ad overlays, `aipromotion`, `sportsalarm`, `store-demo`, `sync-demo`,
    `helpandtips`, `homeoffice`, `seniorhome`, `kidshome`, `livedmost`, `liveginga`, `crb`, `masterbrand`, `lifeonscreen`,
    `sportsteamsettings`, `homeconnect`. "Food-delivery overlays" are **not** in the list: their app IDs aren't known.
- ⛔ Movie/TV search header playing from watched.cx (unlicensed streaming). Offered instead: search that opens Jellyfin / official apps.

## Round 3 (2026-11-27)

All 🟡: tested in desktop headless Chromium against a fake TV and a fake TMDB, **not on the TV**.

- 🟡 HDMI shortcuts above the app bar (PS5 / PC / streamer icons, hold OK to change or hide)
- 🟡 Themes: Classic and Glass (from the reference video)
- 🟡 “hello” greeting, new control center, Wi-Fi list, volume and picture panels
- 🟡 Sleep time picker, Do Not Disturb, notification banners
- 🟡 Profiles, recent apps (hold BACK), Aurora settings
- 🟡 Search, content shelf and Cinema Mode (need the user's TMDB key: `tv/TMDB_KEY.txt`)
- 🟡 Backend refuses requests from ordinary websites
- ⬜ deploy and run the TV checklist in HANDOFF.md (items 8-13 are new)

## Round 4 (2026-11-27): privacy, debloating and ad & telemetry blocking ported from Glasshouse (MIT)

Source: https://github.com/rorygallagher2024/glasshouse. Credit and license: `THIRD_PARTY_NOTICES.md`. Details: `docs/PRIVACY.md`.
All 🟡: 27 unit tests pass (in-memory filesystem, fake settings service) and the Privacy screen was driven in a browser against a mock
backend. **Not deployed, not run on the TV** (the TV was off / unreachable when this was written).

- 🟡 Ad & telemetry blocker: Glasshouse's host lists with regional names, written in place over `/etc/hosts`, kept in step in app sandboxes,
  Homebrew Channel's update-block lines preserved, optional `hosts-custom.txt`. On by default. Replaces the 20-name v1 list.
- 🟡 Privacy switches: ACR (Live Plus + the consent flags the ACR client names), consent flags, Limit ad tracking, LG's on-screen ad and
  diagnostics-upload settings (uploads are put back if the TV re-enables them), one "switch off everything that tracks me" action
- 🟡 Background-service debloat: telemetry / promotion daemons held down with runtime masks, nothing deleted, nothing off until chosen
- 🟡 Privacy & ads screen in Aurora settings (`app/privacy-ui.js`) and `privacyctl.sh` for ssh
- 🟡 `debloat.sh` refuses to touch Glasshouse's core-app list (+ system shells)
- ⬜ Deploy, run the checklist in `docs/PRIVACY.md`, then decide whether to use "Switch off everything that tracks me"
- ⬜ Check on the TV that the consent write and the service masks work on this firmware (never seen there)
- ⬜ Decide about `ngfts.lge.com`, `homeprv.lge.com`, `rdl.lge.com` (v1 blocked them; Glasshouse treats them as platform servers). They can go in `hosts-custom.txt`
- ⛔ Glasshouse's "Everything" blocker tier: it blocks the server the TV's clock comes from and needs a clock-sync wait. Not ported.

## Round 5 (2026-11-28)

- ✅ **Recent apps on hold BACK in every app**: aurorad reads lginputhook's log as it grows (press/release of 412) and opens Aurora
  with `{recents:true}` after 650 ms held. Checked on the TV (the user's own long presses and injected ones; a short BACK does not open it).
  Side effect: the app in front also gets that BACK. In Aurora, BACK now acts on the press (no more waiting for the release).
- ✅ **Recent apps follow the theme**: Glass = frosted card over the wallpaper, Classic = dark full screen. (Browser mock + TV launch path.)
- 🟡 App Store in the launcher: LG's Content Store (`com.webos.app.discovery`, titled “Apps” by LG) is shown as **App Store**, first in the Apps view with the Homebrew Channel, and in the default dock.
- ✅ Reapplied after the user temporarily removed root (it wiped `/media/developer`): backend, launcher, lginputhook + button bindings, boot scripts. See HANDOFF.md.

## Round 6 (2026-11-27), v1.4.0, deployed

- ✅ **LG's Home replaced by Aurora** (`tv/home.js`, method from Glasshouse): bind mount over `com.webos.app.home`, sam reread with
  block + release (webOS 11.2 needs `forceBlockSystemApp:false`). On the TV: sam reports Home as web/`appCategory home`, LG's Flutter
  Home stopped, Home not left blocked. Reversible: `homeTakeover:false` in config.json, or `node home.js release`. Boot script releases Home at every start.
- 🟡 **Smoother launcher**: live backdrop blur replaced by a blur baked once per wallpaper ("liquid glass" at no per-frame cost); views
  and pop-ups slide/fade in (transform + opacity only); grids and rows scroll smoothly; focus scale 200 ms. Checked in the browser; feel on the TV unverified.
- 🟡 **Fireworks slower** by default, with Calm / Slow / Normal / Lively in the control center (screensaver button: OK = speed, hold = start).
  Sparks are drawn from pre-rendered glows (cheaper). Not yet seen on the TV by the user.
- 🟡 **Disney+ button (1042) toggles the screensaver**, like Movies (1083); every hook-mapped button (brightness, Eco, screen off...) also
  closes it. Toggle + close checked on the TV via the backend; the Disney+ ID itself is from lginputhook's list and **not yet confirmed**.
- ✅ **Glass is the default theme**, with the top tabs now shown in Glass; the "hello" greeting is off by default.
- ✅ **TV tab** (empty for now) and **Plex tab** in the header. Plex: link by code (plex.tv/link), libraries, Continue, posters with
  progress/watched/unwatched counts, shows → episodes (first unwatched focused), Aurora's own player (direct play when the TV takes the
  codecs, otherwise the server's HLS transcoder; resume, ◀ 10 s / 30 s ▶, progress and watched status reported to Plex).
  The user linked Plex on the TV (server "PC", local). **Playback not yet tried on the TV.**
- ✅ **Removals the user asked for** (all reversible from Aurora settings → Privacy & ads):
  - background tracking services held down: uploadd, rdxd, contentminer, nudge (killed: it ignores SIGTERM), remotelogger
  - sports alerts (`sportsalarm`) removed; the "Sports" settings tile cannot be blocked (LG keeps a fixed tile) → hidden in Aurora
  - welcome/tips: Tips, Learning, Learn Remote Control, AI Promotion removed; Aurora's "hello" greeting off. First Use/setup deliberately kept
  - demo apps: Store Demo, Sync Demo removed
  - LG Channels: no app on this TV (not offered in this country); its servers are blocked
  - Live Plus off and held off; ACR consent flag off; Live Promotion and all LG ad/tip/upload settings off and held off
  - `additional3Allowed` left on: it rests only on the basic Terms of Use + Privacy Policy and only sam reads it
- ⬜ **User test** (see HANDOFF.md "Test round 6")

## Ideas / later

- 🟡 Control center from a remote button: `tvctl.sh control-center` works in tests. **Not bound** to a button yet, because the
  Settings/gear button ID is unknown (read it from the hook log, then add it to `tv/keybinds.json`)
- 🟡 Sleep timer tile in the control center
- 🟡 Per-app idle exceptions: `idleIgnoreApps` in `tv/config.json` (list of app IDs)

## Waiting on the user (needs the TV or a decision)

0. **Switch the TV on** (it was off or unreachable on 2026-11-27, so nothing from rounds 2 to 4 is deployed yet)
1. Deploy (`sh build.sh`, then `.\deploy.ps1`) and run the TV checklists in HANDOFF.md and docs/PRIVACY.md
2. Press LIST, LG Channels and Movies to confirm those bindings
3. Turn off **Live Plus** in the TV menu
4. Approve the debloat list
5. Create a TMDB key if you want search and Cinema Mode
6. Say which device is on which HDMI port if the icons are wrong (or change them with hold OK)
