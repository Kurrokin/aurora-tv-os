# Architecture

```
 Magic Remote ──► lginput2 (LG) ──► lginputhook (injected .so) ──► exec tvctl.sh <cmd> ──► HTTP 127.0.0.1:7777/cmd/<cmd>
                                   (keybinds.json)                                              │
                                                                                                ▼
 Aurora launcher (web app) ◄──── HTTP API ────► aurorad.js (Node, root) ──► luna-send ──► webOS services
   app/index.html, main.js                         │  /apps /icon /dock /launch             settingsservice (picture)
   - clock, weather (Open-Meteo)                   │  /wallpaper(s) /picture /status         tvpower (screen off, state)
   - dock, views, control center                   │  /cmd/*                                 applicationManager (apps)
   - fireworks screensaver (fireworks.js)          │                                         media (is video playing?)
                                                   ├─ idle watcher ─► opens fireworks in Aurora or its overlay
                                                   ├─ screen-off latch (re-off if an app wakes the panel)
                                                   └─ Bing wallpaper cache (/media/developer/aurora/wallpaper)

 Boot: Homebrew Channel runs /var/lib/webosbrew/init.d/*
   aurora     → bind-mount hosts block over /etc/hosts, start aurorad supervisor loop
   inputhook  → (created by lginputhook) inject the hook into lginput2 / micomservice
```

## Components

The deployed installation has `/media/developer/aurora/home-independent`. SAM blocks the original
`com.webos.app.home` and persists that block in its system app list. Aurora runs under `com.aurora.launcher`.
The Home button binding uses the same ID even while aurorad is starting. The previous bind-mounted Home files
are retained in `home-app/` for rollback, and LG's files remain in read-only firmware.

LG's startup setting stays on Recent Input. The boot hook opens Aurora once when the TV becomes active,
then aurorad listens for standby-to-active transitions. The installation invokes the hook with `--deploy`
so it can update the running system in the background. The original LG startup values are saved in
`/media/developer/aurora/lg-startup-before-aurora.json`. The `home.js` recovery commands are `unblock-stock` and
`restore-startup`.

The backend publishes the cached UHD JPEG locally. `tv/wallpaper.py` derives a 384×216 preview for the startup stylesheet
and a 1920×1080 PNG for the webOS splash. The page gives the preview time to paint before loading the UHD JPEG into the
active wallpaper layer. The same image supplies the glass texture. On HDMI, aurorad can preload Home in the background.

### `tv/wallpapers.js` — gallery and rotation
The gallery reads regional Bing daily feeds. It uses a bounded monthly archive lookup to fill a smaller collection and requests
original Bing image URLs. JPEG dimensions are checked before an import and again on download. The scene identifier deduplicates
translated copies of a photo and retains distinct regional releases. Existing daily selections and cached files migrate by date ID.

`wallpaper/library.json` stores entries, favorites, removals and the next rotation deadline. The active picture and its cached file are in
`meta.json`. The daemon serializes library edits, selection and rotation. It saves the catalog before evicting old files, preserving
favorites and the current wallpaper. Current image URLs contain the library ID. A visible launcher polls local metadata to update
the background after a timer fires.

### `tv/aurorad.js` — backend daemon (runs as root)
No npm dependencies. Talks to webOS with `luna-send` subprocesses.

| Endpoint | Purpose |
|---|---|
| `GET /apps` | visible installed apps `{id,title,icon,color,system,removable}`; icon is `/icon?p=<abs path>` |
| `POST /apps/uninstall` | requires the installed launcher's local capability, verifies removability and asks webOS to uninstall the selected app |
| `GET /cmd/soundbar` | sends the native Universal Control Power command for a configured optical soundbar |
| `GET /icon?p=` | serves an app icon (only under `/usr/palm`, `/media/cryptofs`, `/media/developer`, …) |
| `GET/POST /dock` | dock order (`/media/developer/aurora/dock.json`) |
| `POST /launch {id, params}` | launch an app |
| `GET /wallpaper`, `GET /wallpaper.jpg?id=...` | current wallpaper metadata and the cached UHD JPEG by ID |
| `GET /wallpapers` | categorized library, favorites, rotation settings and refresh status |
| `POST /wallpapers` | refresh the catalog, favorite or remove a specific image, or save rotation preferences |
| `POST /wallpaper` | select an ID, cycle by direction, or pick a random wallpaper |
| `GET/POST /picture` | `{backlight, pictureMode}` |
| `GET /status` | network status and sleep timer for the control center |
| `GET /sleep`, `POST /sleep {minutes}` | sleep timer (max 1440, `0` cancels; kept in memory only) |
| `GET /inputs`, `POST /inputs {id, kind?, hidden?}` | EIM HDMI status, shortcut icons and picker visibility (`inputs.json`) |
| `GET/POST /settings` | validated launcher preferences including explicit overall/picker themes, category order, and hidden app tiles (`settings.json`) |
| `GET /recent`, `POST /recent/close-all` | read the history or close running user apps, leave an active HDMI, and clear the history |
| `GET /volume`, `POST /volume {volume}` | TV volume |
| `GET /wifi` | nearby network names (view only) |
| `GET /media/{status,search,trending,discover,providers,title}` | TMDB proxy (`tv/media.js`); the key is read from `tmdb.key` and never sent to the app |
| `GET /privacy` | blocker mode and counts, ACR / Live Plus state, consent flags, Limit ad tracking, LG ad and upload settings, background services |
| `POST /privacy {action,...}` | `adblock {mode}`, `acr {on}`, `consent {key,on}`, `limitAdTracking {on}`, `resetAdId`, `lgSetting {id,on}`, `service {id,on}`, `lockdown` |
| `GET /config` | weather location (the launcher's choice in `settings.json` wins over `config.json`), idle seconds |
| `GET /cmd/<name>` | `bright-up`, `bright-down`, `bright-zero`, `screen-off`, `eco` (Eco ↔ Cinema), `game` (Game Optimizer on/off), `screensaver`, `screensaver-start`, `launcher` (Home tab), `recents`, `wallpaper-next`, `control-center` (overlay app over other apps), `back` (alive check for tvctl.sh), `activity` (the launcher reports key presses) |
| `GET /plex/img?src=&w=&h=` | a poster, fetched once (server transcoder or TMDB) and kept in `plex-cache/` |
| `POST /plex/refresh` | the Plex server scans all libraries ("Sync PC") |
| `POST /recent/close {id}` | the × in Recently opened: stops the app and takes it off the list |
| `POST /reboot` | restart the TV (tvpower reboot, else `/usr/sbin/reboot`) |

`/settings` keys: theme, intro, notifications, dnd, profiles, activeProfile, profilesOff, fwSpeed, ccOrder, ccShown, ccApps, weather,
idleSeconds, plexLibs. Picture modes are handled by base name (`eco`, `cinema`, `standard`, `game`...) and turned into the name for the
picture on screen (`hdrEco`, `dolbyHdrCinema`...); `GET /picture` returns `{backlight, pictureMode (base), raw, range, modes}`.
The frontend serializes mode writes. Advanced picture settings opens `com.palm.app.settings` with `{target:"AddOptions"}`,
verified against the C4's installed settings router.

Every launch of Aurora (`com.aurora.launcher`, `com.webos.app.home`, `com.aurora.cc`) carries `_t` (the time): the launcher acts on a
launch once and ignores old ones, because webOS hands an app its previous launch parameters again on a relaunch without any.

Idle detection uses these activity signals: the launcher's `/cmd/activity` pings (while Aurora is in front), `/dev/input/event*` key/pointer events, growth of the lginputhook log, and
foreground-app changes (luna subscription). Automatic start is available in Aurora and other foreground apps after `idleSeconds`,
with active power and successful foreground-media and pipeline checks. HDMI IDs and any IDs in `idleIgnoreApps` are excluded.
Allocated media resources block automatic start unless their pipeline ID matches a positively identified paused or stopped stream.
An unfocused background HDMI receiver can retain its resources. The foreground app and activity timestamp are checked again before launch.
The native LG screensaver replacement follows the same policy. Manually requested fireworks remain available from the remote.

Requests whose `Origin` is an ordinary website are refused (the daemon runs as root). This is not full authentication: pages with
a `null` origin and simple requests that send no origin headers still get through.

State files in `/media/developer/aurora/`: `config.json`, `dock.json`, `inputs.json`, `settings.json`, `tmdb.key`, `state.json` (recent apps, last non-Game picture mode, `lgScreensaverWas`), `wallpaper/` (`<date>.uhd.jpg`, `uhd.json`), `plex.json` (token, 0600), `plex-posters.json`, `plex-cache/`, `home-app/`.
The installer provisions a TV-local capability for app uninstall and embedded Plex playback. The backend copy is stored in
`app-local-key`. The installed launcher and its staged Home copy load the matching generated `app-local.js`.

### `tv/privacy.js`, `tv/services.js` — privacy (ported from Glasshouse, MIT)
Factory modules (`require('./privacy')({ luna, log, services, ...})`) with every outside dependency injectable (`fs`, `run`, `luna`,
paths), which is how `test/privacy.test.js` runs them against an in-memory filesystem and a fake settings service. Both also work as
commands: `node privacy.js boot|table|block|status|adblock|lockdown`, `node services.js list|apply|recommended|on|off`.
`aurorad` starts them inside a `try`, so a failure there never stops the launcher backend. Details and the not-ported parts:
[PRIVACY.md](PRIVACY.md). State files in `/media/developer/aurora/`: `adblock.mode`, `hosts-custom.txt`, `country`, `privacy-holds.json`,
`services-disabled.json`; the table itself is `/tmp/aurora-hosts`, bind-mounted over `/etc/hosts`.
The launcher side is `app/privacy-ui.js` (the "Privacy & ads" screen under Aurora settings).

### `tv/home.js` — Aurora in LG Home's place
Stages a copy of the installed Aurora app as `com.webos.app.home` in `/media/developer/aurora/home-app`, bind-mounts it over
`/usr/palm/applications/com.webos.app.home`, makes sam reread it (block + release), then stops LG's Flutter Home. aurorad calls `take()`
4 s after start when `homeTakeover` is on, and `release()` when it is off. The mount is in memory: without aurorad the TV boots on LG's Home.

### `tv/plex.js` + `app/plex.js` — Plex (shown as "PC" on screen)
Backend: PIN sign-in (`plex.tv/api/v2/pins`), server discovery (`clients.plex.tv/api/v2/resources`: every address probed at once, home
network > internet > relay, LAN retried every 5 min while on the relay), sections (sorted Torrents, TV torrent, Movies Torrent, TV Shows,
Movies), items, On Deck, episodes, play info (direct URL when container/codecs suit the TV and not on the relay, else HLS; 720p / 2 Mbit/s
over the relay), timeline/scrobble, library scan. Posters: episodes use the show poster; files from libraries without an agent
(`tv.plex.agents.none`) are parsed by name and matched to the user's own libraries, then to `discover.provider.plex.tv` search (cached in
`plex-posters.json`). The PC tab handles browsing, including the poster grid and episodes screen. With Aurora player selected,
`POST /plex/play?key=<ratingKey>` returns the stream options and track information for the authenticated local player. Aurora
seeks and reports progress through the existing Plex timeline API. Selecting PlxNative uses `GET /plex/native?key=<ratingKey>` and
launches `com.beb.plxnative` with the server identity and rating key. PlxNative handles its own sign-in.

### Global keys (aurorad watches `/tmp/lginput-hook-lginput2.log`: inotify + every 100 ms)
Every press is activity for the idle screensaver. **BACK (412) is taken over**: lginputhook keeps it (`tvctl.sh back`); on release before
450 ms aurorad sends one BACK with `luna://com.webos.service.networkinput/sendSpecialKey {"key":"BACK"}` (network-input-service's own
input device: webOS reads it, the hook never sees it); held 450 ms it opens Recently opened and the app gets no BACK. webOS therefore
never sees a held BACK, so its built-in long-BACK action (in `surface-manager`, no setting) cannot fire. If aurorad does not answer within
1 s, `tvctl.sh` sends the BACK itself. Blue (401) held 600 ms toggles Game Optimizer (no binding: the short press passes). Hook-mapped
buttons reach Aurora only as `/cmd/*` calls, so `/cmd/*` closes the fireworks first (the screensaver commands, `launcher`,
`recents` and `back` handle dismissal themselves). `/screensaver` records which Aurora window opened or closed the fireworks.
Aurora ignores keydown 1536/1537 (the Magic
Remote pointer appearing / hiding), which used to close the fireworks after ~5 s.

The red button and the round Soundbar shortcut use the same `/cmd/soundbar` handler. It checks LG's Universal Control device list
and sends `IR_KEY_POWER` through its configured optical audio profile. The service acknowledges the command and the soundbar
handles the toggle. The TV leaves its current sound output selected.

### Control center overlay (`com.aurora.cc`)
`build.sh` packages `app/` a second time with `defaultWindowType: "overlay"` and `transparent: true` (like LG's own overlays).
`main.js` detects it (`OVERLAY`, from `PalmSystem.identifier`, or `?overlay` in a browser). It draws the drawer, its pop-ups, recents
and the fireworks canvas. The page is see-through, closing the drawer ends the app, launching something ends it, and other full-screen
views are handed to the launcher
(`launch {view}` / `{open}`). aurorad's `control-center` command opens it over any app other than Aurora and falls back to the
launcher's own control center if the overlay does not open. aurorad ignores it in the foreground-app subscription.

The overlay starts at generated `overlay.html`, which loads `fireworks.js`, `main.js` and `features.js`. It skips launcher startup work
and paints the drawer immediately. Recently opened launches this same transparent app over HDMI and other apps with the current
app and recent IDs in its launch parameters. It resolves app and HDMI labels after drawing, so it can open before those calls
complete. BACK closes the overlay and a successful selection switches directly to the chosen app. Within the launcher, Quick
Settings scrolls the drawer itself when remote focus moves beyond its visible rows.

### `tv/tvctl.sh`
Called by lginputhook. Hits `/cmd/<name>`; if aurorad is down, falls back to calling luna directly for the simple commands.

### `app/` — launcher web app (`com.aurora.launcher`)
Plain HTML/CSS/JS at 1920×1080: four views (home, apps, wallpapers, PC), a control center, spatial focus navigation (every focusable element has
class `f`; the dock and Watched transport row move by index, with spatial navigation elsewhere). Liquid Glass uses
translucent gradients on surfaces and limits extra blur to compact panels, menus and dialogs. If aurorad isn't reachable it falls back to calling luna through `PalmServiceBridge`
(works on non-rooted TVs, minus the root-only features). The backend passes `{fireworks:true, fwSpeed:"off"}` for the zero-firework
mode. The canvas stays black without scheduling animation frames. Dismissing the screensaver closes its overlay and leaves the
original app running underneath. `{controlCenter:true}` opens Quick Settings.
Its date comes from the TV clock, and its temperature comes from the same Open-Meteo location used by Aurora's weather notifications.
Settings categories and their order are saved independently of the selected overall theme. The three Home HDMI slots are
independent of picker visibility. Apps hidden by the launcher remain available to the Home dock and installed-app selectors.
Default stores a TV-local appearance snapshot in `mylook-theme.json` and an independent UHD wallpaper in `wallpaper/mylook.uhd.jpg`.
Choosing Default restores the snapshot through `POST /settings`. Holding OK on Default selects a new base style through the same
endpoint. The snapshot's Home layout, shortcut preferences and wallpaper are retained when changing the base style.

The TV header reads `tvLaunchMode`. The `watched` mode opens the catalog and video player in `app/watched.js`.
The home API provides the artwork and collections for the in-launcher shelves. Its playback response gets mapped into
the player controls. An unavailable server or quality leaves the active stream alone.
The launcher posts to aurorad’s `/watched/home`, `search`, `seasons`, `episodes` and `play` handlers with its local capability.
`tv/watched.js` contacts Watched's fixed HTTPS API origin. It can authenticate using a personal device session in
`/media/developer/aurora/watched.token`. The video element receives the direct HTTPS media URLs and fetches the stream itself.
`browser` opens the website in LG Web Browser. The `app` mode launches the selected installed app, including Watched.
`plxnative` opens the installed PlxNative client for its native player and Plex libraries.
`livetv` opens LG's native `com.webos.app.livetv` from the TV header.
`com.aurora.watched` packages the shared catalog and player with its own focus navigation and
`com.aurora.watched.service`. The standalone page requests catalog data and playback URLs through this Luna service.
The service uses the same HTTPS client as the launcher. The video element streams media directly. The shared player uses
the seekable ranges when present and the transport row uses adjacent buttons for remote focus.
The catalog, featured carousel, playback controls and option panels use `app/streaming.css` in both packages. The streaming
viewports hide native scrolling chrome. `app/streaming-motion.js` batches wheel input and focus reveals on animation frames.
The catalog maps remote focus by row and column, and search and player menus use the same motion controller. The saved `streamingTheme`
preference applies independently of the launcher theme. The standalone app reads Aurora's settings at startup and when it
resumes, and keeps the last selection locally.

Aurora's PC player persists playback defaults in local storage. Plex text subtitles are fetched by a separate
authorized request and rendered as timed cues over the existing video. Subtitle sizing changes the renderer.
Changes requiring a different Plex stream keep the playback position and restore the previous stream if startup fails.
The Torrent library groups loose episode files before poster pagination.
For Original-quality Dolby Vision titles, `/plex/play` can return a scoped PlxNative deep link before changing Plex track settings.
The built-in player uses detected containers to decide whether a Dolby Vision file can play directly. PC themes style the shared
catalog and web player from `app/pc-themes.js` and `app/pc-themes.css`.

The Quick Settings overlay handles Launcher Settings directly. Header tabs, input visibility and large shortcut visibility use
the shared settings data. The Wallpaper tile has an adjustment mode with Left and Right assigned to cycling.
The second OK opens the gallery even with the Wallpapers header tab hidden. The small Wallpaper control selects a
random entry. A long press on an overall theme option shows a confirmation before resetting the appearance preferences.

The Game Optimizer shortcut and Dashboard read LG's `other/gameMode` for the current `gameInput` through `/picture`. `/cmd/game`
toggles the native setting for that input, keeps the other entries in LG's settings map, and switches the picture preset.
Aurora remembers the prior picture preset per input. `/cmd/dashboard` checks the setting again and sends the native Settings key
to open LG's Game Dashboard. When Game Optimizer is off or the key cannot be sent, it opens LG's Game Optimizer panel.

On a TV with a configured `plex-lan-route` file, Aurora's startup hook adds a route for the configured Plex IPv4 host through the
configured LAN gateway when that gateway is the active default. Direct connectivity lets either player reach the source stream.

| File | Contents |
|---|---|
| `main.js` | home, apps, wallpapers, HDMI row, control center, focus, keys, the layer stack; exports `window.Aurora` |
| `features.js` | themes, greeting, notifications, panels, sleep picker, profiles, recent apps, settings |
| `media.js` | search, content shelf, Cinema Mode |
| `style.css`, `themes.css` | base styles; pop-up screens and the Glass theme |

Pop-up screens are "layers" (`Aurora.pushLayer`): focus stays inside the top one and BACK closes it. A focusable element may carry
`el.run` (OK) and `el.hold` (hold OK). The TV's browser is older than desktop Chrome, so check newer CSS before using it.

### `tv/keybinds.json` — lginputhook bindings
Format: `{"<uinput_code>": {"action": "exec", "command": "..."} | {"action":"launch","id":"..."} | {"action":"replace","keycode":N} | {"action":"ignore"}}`.
lginputhook watches the file and reloads it on change.
The Magic Remote's Input button (241) calls `tvctl.sh inputs` to show the HDMI picker in Aurora or in the transparent
`com.aurora.cc` overlay. Both this action and the Quick Settings shortcut use the same picker. EIM provides cable detection,
video signal, CEC power and port activation. The picker retains an active, connected port with blank video, which can occur
when a Windows PC blanks its display. The fixed Home shortcuts use the same status for their indicators.

## Deploy flow
`deploy.ps1` → tar `tv/` + `dist/` → `ssh root@tv sh install.sh` (stdin) → `install.sh`:
syntax-check every module → copy files → optionally install keybinds (`-RemoteButtons` or targeted switches such as `-InputButton`) → install every IPK in `dist/` via `appInstallService/dev/install` →
restart the supervisor → health-check `/config` → wait for the Home copy to be restaged → close the Aurora pages → reopen Aurora only if
it was in front (an input or app on screen is left alone). aurorad's own 25 s boot launch is skipped too when something else is in front.
The installer watches each install subscription until its terminal status, then closes the subscriber and fails the deploy on errors.
Release syntax checks and `test/*.test.js` run on the TV's Node.
