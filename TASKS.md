# Tasks

Status: ✅ done and verified on the TV · 🟡 done in code, not deployed or not verified · 🔨 in progress · ⬜ not started · ⛔ declined

## TV header shortcut (v1.6.1)

- 🟡 **TV** opens Watched in LG Web Browser. Remote and pointer activation, retry and the direct Luna fallback passed a desktop
  browser check. The LG C4 has the browser installed and can reach Watched over HTTPS. On-TV playback is unverified.

## Open: next round (added 2026-11-27, not started; the user said not to start them yet)

- ⬜ **Fix: the screensaver starts while a film or YouTube is playing.** While watching, the TV switches to the launcher and then the
  fireworks start, even though the video is playing (same in YouTube). aurorad's idle watcher asks `com.webos.media/getForegroundAppInfo`
  whether something plays; that apparently says no for these players, or the call fails. Find out what those apps report (check the
  media service and `/tmp/aurorad.log` while one plays), and never start the screensaver while any media pipeline is playing.
- ⬜ **Fix: the Settings button is choppy and flickers for a few seconds** when pressed anywhere but the launcher (the control-center
  overlay `com.aurora.cc` starting over an app). Likely the cost of starting a second full copy of the launcher page (all of
  main.js/features.js/media.js/plex.js, app list, settings) every time: make the overlay page light (only the control center), keep it
  running in the background instead of starting it each time, or show it at once without the slide.
- ⬜ **Add: a larger tile in quick settings to swap the picture mode quickly** (for example the current mode with ◀ ▶ to step through
  the modes, or a row of mode buttons), in addition to the Picture mode round button.
- ⬜ **Add: in the Picture mode list of quick settings, an entry that opens the TV's advanced settings for the current picture mode**
  (LG's picture settings screen; find the launch id/params that open it on the current mode).
- ⬜ **Fix (repo): remote remapping must be optional and applied only when asked.** Today `deploy.ps1`/`install.sh` always write
  `tv/keybinds.json` to `/home/root/.config/lginputhook/keybinds.json`, so anyone deploying this repo gets the button changes. Make the
  bindings an option (off by default for a fresh install, for example a `remoteButtons` switch or a separate command), keep the user's
  current bindings on their TV, and document how to turn them on.
- ⬜ **Add: a harsh critic** (an agent like the Ultra Emerald critics, scoring 0-10, nothing below 9.5 passes) that goes over every
  screen and every feature of the app and backend, and lists what needs polish and what is missing. Then work through its list.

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
- 🟡 Weather in Tel Aviv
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
  - LG Channels: no app on this TV (not offered in Israel); its servers are blocked
  - Live Plus off and held off; ACR consent flag off; Live Promotion and all LG ad/tip/upload settings off and held off
  - `additional3Allowed` left on: it rests only on the basic Terms of Use + Privacy Policy and only sam reads it
- ⬜ **User test** (see HANDOFF.md "Test round 6")

## Round 7 (2026-11-27), v1.5.0, deployed (the TV was on HDMI 3 the whole time: nothing was pressed or opened on it)

Buttons (codes from LG's own `/etc/webos-profile/common/profile_keymap.json` on the TV):
- 🟡 Button left of 0: **ignored** (`"action": "ignore"`). It is Channel List (787) or Guide (362) depending on the remote; both are ignored
  (no live TV is used). 787 never showed up in the hook log, so it was never the screen-off button before.
- 🟡 Disney+ (1042, confirmed in the hook log) → **screen off** (was: fireworks). Movies (1083) still toggles the fireworks.
- 🟡 LG Channels (1043) → Eco, pressed again → **Cinema**. Picture modes are now named per picture: SDR `eco`/`cinema`/`normal`,
  HDR `hdrEco`/`hdrCinema`/`hdrStandard`, Dolby Vision `dolbyHdr*` (no Eco). The old code always sent the SDR name, which is why it
  did not toggle back on HDR content (the PC on HDMI 3 sends HDR). `GET /picture` returns `{pictureMode: base, raw, range}`.
- 🟡 No pop-ups from remote shortcuts (Eco no longer toasts; brightness never did).
- 🟡 Home inside Aurora → always the Home tab (closes pop-ups, the control center and the fireworks; does not go back to the app
  behind the fireworks).

Screensaver / launch parameters:
- 🟡 **Fireworks popping up right after HDMI → Home**: webOS hands Aurora its *previous* launch parameters again on a relaunch without
  any. After fireworks started over HDMI (Movies/Disney+), the next Home press started them again (the log shows 5-8 Home presses in a
  row). Every launch of Aurora now carries `_t` (aurorad `launch()`); the launcher acts only on launches newer than any it has handled
  and younger than 30 s. Checked in the browser by replaying the old parameters.
- 🟡 aurorad's 25 s "open Aurora after boot" no longer opens it over an HDMI input or an app (deploys start aurorad with `--boot`).
  ✅ Seen in the log on all three deploys: `boot: com.webos.app.hdmi3 is in front, not opening Aurora`.
- 🟡 Idle watcher: no luna calls every 2 s while an HDMI input is in front.

Wallpaper:
- 🟡 Launcher: tracks the picture really on screen; a failed load (backend not up yet) is retried 5 s, 10 s, 20 s… (before: never, until
  the next day). Checks every 10 min and after midnight. Backend: checks Bing every 10 min, retries 1, 2, 4… min after a failure.

Fireworks:
- 🟡 Smaller (fewer, slower, smaller sparks; bursts between 25 % and 56 % of the height). Default ("slow", now labelled **One at a
  time**) sends the next rocket only after the last sparks are gone. Calm is one at a time too; Normal/Lively overlap.

Animations:
- 🟡 Control center: own GPU layer (`will-change`), shown at once / hidden after the slide, no layers for its 17 buttons, Wi-Fi and picture
  are read after the slide. Pop-up screens start their transition two frames after being added (`.pre`), not in the frame they are built.
  Recent apps open from the list sent with the launch (no round trip). Dock/app refresh waits 700 ms after Aurora comes to the front.
  Not felt on the TV yet.

Header / control center / recent apps (second request of the day):
- 🟡 Tabs: Home, Plex, TV, Apps, Wallpapers.
- 🟡 Control center: Cinema, Plex, Search, All apps and Recently opened removed. Round buttons: Picture mode, Sound, Inputs, TV settings /
  Fireworks, Wallpaper, Eco, Launcher settings. **Hold OK on any tile or round button → Move** (arrows, OK puts it down); the order is
  saved in `settings.json` (`ccOrder`). Wallpaper and Fireworks keep their extra hold action in the same menu. Checked in the browser
  against the TV's backend (moved, saved, put back to this order).
- 🟡 Recently opened: an × above each app (▲ from the app). It stops the app (`applicationManager/closeByAppId`, else
  `webappmanager/killApp`; an HDMI input is only taken off the list) and removes it from the list. Not pressed on the TV yet.
- 🟡 Picking an app in Recently opened fades to black for a moment before the app opens (no glimpse of the home screen in between).
  Read as a request from "make the screen go black for a split second when pressing the button"; ask the user if that was meant as a bug.

Plex:
- ✅ **Why it was slow / stuck**: the TV cannot reach the Plex PC on the LAN. `10.0.0.4` answers this dev PC (wired) but from the TV
  (Wi-Fi) ARP fails (`EHOSTUNREACH`, `ip neigh` FAILED), and the server's internet address does not loop back. So everything went
  through Plex's relay. Likely router Wi-Fi client isolation, or the PC on another Wi-Fi network. **Fix on the network side**: turn off
  AP/client isolation on the router (10.0.0.138), or put the TV or the PC on Ethernet. Aurora switches to the LAN by itself within 5 min.
- 🟡 Server choice: all addresses tried at once (LAN plex.direct, LAN `http://ip:32400`, internet, relay), best answer in ≤ 5 s, one search
  at a time; the LAN is tried again every 5 min while on the relay. The Plex tab shows a one-line note while on the relay.
- 🟡 Over the relay: no direct play; HLS at 720p / 2 Mbit/s (the relay carries only a few Mbit/s). A toast says so when playback starts.
- ✅ Libraries: torrent libraries first (Torrents, TV torrent, Movies, TV Shows, then Continue); the first one opens by default.
- ✅ Posters, not frames: episodes show their show's poster. The Torrents library has no metadata agent (`tv.plex.agents.none`): file names
  are read (`animal.control.s05e01…` → Animal Control S5 E1, `Ghosts 2021 S06E02` → Ghosts), matched to the user's own matched shows and
  films, else to Plex's search (`discover.provider.plex.tv`); a frame stays only when neither knows it. Checked on the TV: 80 of the first
  120 Torrents items got posters before the "year in the name" fix (12 misses in that sample were that case).
- ✅ Posters through aurorad (`/plex/img`), kept in `plex-cache/` (≤ 2500 files): 0.3-0.5 s the first time over the relay, 3 ms after.
  The first page of every library is cached 60 s after aurorad starts.
- 🟡 Launcher waits 25 s for Plex answers (was 8 s) and every failure ends on a screen with Try again.

## Round 8 (2026-11-27), v1.5.1, deployed (TV on HDMI 3, untouched)

- ✅ **LG's clock screensaver off**: it is LG's own (`general/screenSaverEnabled` "on", `option/screenSaverTimer` 3 min) and came up over
  Aurora's fireworks. aurorad switches it off (checked every 30 min; the old value is kept in `state.json` → `lgScreensaverWas`;
  `"lgScreensaver": true` in config.json gives it back). If `com.webos.app.screensaver` still comes to the front, aurorad closes it and
  starts the fireworks over what was on screen. Checked on the TV: `LG screensaver on -> off`.
- 🟡 **Fireworks without trails**: the canvas is cleared every frame (a pixel a spark left is black at once). Smaller bursts (~120-260 px
  across, 34-56 sparks of 2-3.4 px). Each firework appears at a random place (a 60-150 px rise from a random point). Checked in the
  browser: at most ~1100 lit pixels at a time in Normal speed.
- 🟡 **Quick settings drawer**: always drawn, waiting 560 px past the right edge on its own layer (no `visibility`/`opacity` change, so
  opening never has to draw it first); focus changes inside it are instant; profile/DND/Wi-Fi/picture are written after the slide.
  Not felt on the TV yet. Note from the WebAppMgr command line: webOS purges a background web app after 10-15 s
  (`--min-delay-to-purge-after-backgrounded-in-seconds=10`), so Aurora is drawn from scratch whenever it comes back from another app.
- 🟡 **Recently opened from a BACK hold**: hold time 650 → 450 ms. The launcher ignores the held BACK's auto-repeat and webOS's own
  relaunch until BACK is let go (4 s at most): both closed the screen right after it opened. It appears at once (no slide) when coming
  from another app. If webOS's long-BACK action takes the screen to another app while BACK is held, aurorad opens Recently opened
  again when BACK is let go, and logs what happened (`during the BACK hold: … -> …`).
- ✅ **BACK taken over, webOS's long-BACK action gone** (tested on the TV with the user's OK). The long-BACK action ("back to the last
  app" after ~1.5 s) is inside `/usr/bin/surface-manager`, with no setting. Now lginputhook keeps BACK (412 → `tvctl.sh back`) and
  aurorad decides from the hook log (watched with inotify + read every 100 ms):
  - short press → one BACK is sent on release with `luna://com.webos.service.networkinput/sendSpecialKey {"key":"BACK"}`
    (network-input-service's own input device, created at boot: webOS reads it, the hook does not see it, so no loop)
  - held 450 ms → Recently opened; the app on screen gets no BACK at all (YouTube no longer closes its video on a hold)
  - aurorad not answering within 1 s (`curl -f`) → `tvctl.sh` sends the BACK itself at once, so BACK keeps working during restarts
  - To give BACK back to webOS: remove "412" from `tv/keybinds.json` and deploy (`backTaken()` reads that file).
  Checked on the TV by replaying hook lines: short BACK over the fireworks → back on HDMI 3 within 0.25 s of release; held BACK on
  HDMI 3 → Recently opened, still there 1.5 s after release. Not yet pressed on the real remote by the user.
  What did not work: a new uinput device (python3) is never opened by surface-manager (it reads only event0-12 from boot);
  `/tmp/netinput.pointer.sock` with the text protocol had no visible effect.
- Note: WebAppMgr runs with `--remote-debugging-port=9998`, but Aurora as `com.webos.app.home` is not listed there (system apps).

## Rounds 9-10 (2026-11-27), v1.5.2-1.6.0, deployed (TV on HDMI 3, untouched)

- 🟡 Quick settings: **Sync PC** (`/plex/refresh`: the server scans every library) and **Game Optimizer** (on, pressed again back to the
  mode before; also **blue held 600 ms**, the short blue press is untouched). New buttons go after a saved order.
- ✅ Wallpaper **4K only**: `<date>.uhd.jpg`, size read from the JPEG header (≥ 3840 wide), 1080p files removed; the gallery lists only
  pictures whose 4K file exists (first 32 KB read once, remembered in `wallpaper/uhd.json`). Checked: 15 of 15 are 4K today.
- 🟡 Launcher settings (now two columns): **Weather location** (Open-Meteo place search, kept in settings.json), **Profiles** on/off (off:
  no circle next to the clock, no profile button), **Screensaver starts after** (15 s … 30 min, Never; also in the Fireworks panel of
  quick settings), **Quick settings buttons** (built-in buttons on/off + app shortcuts; hold OK on a button → Move / Remove),
  **PC libraries: order and names**, **Restart the TV** (tvpower/power/reboot, else /usr/sbin/reboot; nothing deleted; not tried).
- ✅ PC header order by name: Torrents, TV torrent, Movies Torrent, TV Shows, Movies, Continue. "Plex" is called **PC** everywhere on screen.
- 🟡 24-hour clock. Gear icon for TV settings.
- ✅ **Screensaver quitting after ~5 s**: webOS sends keydown 1536/1537 when the Magic Remote pointer appears/hides (it hides ~5 s
  after the remote stops moving); any key closed the fireworks. Those two codes are ignored now.
- 🟡 **Settings button (139) → control center over the current app**: a second app, `com.aurora.cc` (build.sh makes it from the same
  files: `defaultWindowType: overlay`, `transparent`, like LG's own overlays), shows only the control center over whatever is on screen;
  the app below keeps playing. Pressing Settings again or BACK closes it; launching something from it ends it; full-screen things
  (settings, apps, wallpapers, PC) are handed to the launcher. If the overlay cannot open, the launcher shows the control center and
  BACK returns to the app. Registered on the TV as overlay + transparent; **not yet seen on screen**.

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
