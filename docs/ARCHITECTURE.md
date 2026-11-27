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
                                                   ├─ idle watcher ─► launches Aurora {fireworks, returnTo}
                                                   ├─ screen-off latch (re-off if an app wakes the panel)
                                                   └─ Bing wallpaper cache (/media/developer/aurora/wallpaper)

 Boot: Homebrew Channel runs /var/lib/webosbrew/init.d/*
   aurora     → bind-mount hosts block over /etc/hosts, start aurorad supervisor loop
   inputhook  → (created by lginputhook) inject the hook into lginput2 / micomservice
```

## Components

### `tv/aurorad.js` — backend daemon (runs as root)
No npm dependencies. Talks to webOS with `luna-send` subprocesses.

| Endpoint | Purpose |
|---|---|
| `GET /apps` | visible installed apps `{id,title,icon,color,system}`; icon is `/icon?p=<abs path>` |
| `GET /icon?p=` | serves an app icon (only under `/usr/palm`, `/media/cryptofs`, `/media/developer`, …) |
| `GET/POST /dock` | dock order (`/media/developer/aurora/dock.json`) |
| `POST /launch {id, params}` | launch an app |
| `GET /wallpaper`, `GET /wallpaper.jpg` | current wallpaper meta + image |
| `GET /wallpapers` | last ~16 Bing images `{id,title,copyright,thumb}` |
| `POST /wallpaper {id}` or `{next:true}` | pick a wallpaper (stays until Bing's next daily image) |
| `GET/POST /picture` | `{backlight, pictureMode}` |
| `GET /status` | network status and sleep timer for the control center |
| `GET /sleep`, `POST /sleep {minutes}` | sleep timer (max 1440, `0` cancels; kept in memory only) |
| `GET /inputs`, `POST /inputs {id, kind?, hidden?}` | HDMI shortcuts (`inputs.json`) |
| `GET/POST /settings` | theme, greeting, notifications, DND, profiles (`settings.json`; other keys ignored) |
| `GET /recent` | recently opened apps |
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
foreground-app changes (luna subscription). Automatic fireworks require Aurora in front, idle ≥ `idleSeconds`, active power state,
a successful foreground-media reply with no playback, and a successful active-pipeline reply with no allocated resources.
The foreground app and activity timestamp are checked again before launch. Other apps manage their own idle screens.
The native LG screensaver replacement follows the same policy. Manually requested fireworks remain available from the remote.

Requests whose `Origin` is an ordinary website are refused (the daemon runs as root). This is not full authentication: pages with
a `null` origin and simple requests that send no origin headers still get through.

State files in `/media/developer/aurora/`: `config.json`, `dock.json`, `inputs.json`, `settings.json`, `tmdb.key`, `state.json` (recent apps, last non-Game picture mode, `lgScreensaverWas`), `wallpaper/` (`<date>.uhd.jpg`, `uhd.json`), `plex.json` (token, 0600), `plex-posters.json`, `plex-cache/`, `home-app/`.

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
`plex-posters.json`). Launcher: the PC tab, poster grid (order and names from `plexLibs`), episodes screen and a `<video>` player layer.

### Global keys (aurorad watches `/tmp/lginput-hook-lginput2.log`: inotify + every 100 ms)
Every press is activity for the idle screensaver. **BACK (412) is taken over**: lginputhook keeps it (`tvctl.sh back`); on release before
450 ms aurorad sends one BACK with `luna://com.webos.service.networkinput/sendSpecialKey {"key":"BACK"}` (network-input-service's own
input device: webOS reads it, the hook never sees it); held 450 ms it opens Recently opened and the app gets no BACK. webOS therefore
never sees a held BACK, so its built-in long-BACK action (in `surface-manager`, no setting) cannot fire. If aurorad does not answer within
1 s, `tvctl.sh` sends the BACK itself. Blue (401) held 600 ms toggles Game Optimizer (no binding: the short press passes). Hook-mapped
buttons reach Aurora only as `/cmd/*` calls, so `/cmd/*` closes the fireworks first (except the screensaver commands, `launcher`,
`recents` and `back`); `/screensaver` is how the launcher reports them open/closed. The launcher ignores keydown 1536/1537 (the Magic
Remote pointer appearing / hiding), which used to close the fireworks after ~5 s.

### Control center overlay (`com.aurora.cc`)
`build.sh` packages `app/` a second time with `defaultWindowType: "overlay"` and `transparent: true` (like LG's own overlays).
`main.js` detects it (`OVERLAY`, from `PalmSystem.identifier`, or `?overlay` in a browser): only `#cc` and its pop-ups are shown, the
page is see-through, closing the drawer ends the app, launching something ends it, and full-screen things are handed to the launcher
(`launch {view}` / `{open}`). aurorad's `control-center` command opens it over any app other than Aurora and falls back to the
launcher's own control center if the overlay does not open. aurorad ignores it in the foreground-app subscription.

The overlay starts at generated `overlay.html`, which loads only `main.js` and `features.js`. It skips app-list, dock, input,
wallpaper, weather, notification and recent-library startup. It paints the drawer immediately, with a transparent page background
set before scripts run and no slide or backdrop filter. Full-screen actions are forwarded to the launcher.

### `tv/tvctl.sh`
Called by lginputhook. Hits `/cmd/<name>`; if aurorad is down, falls back to calling luna directly for the simple commands.

### `app/` — launcher web app (`com.aurora.launcher`)
Plain HTML/CSS/JS at 1920×1080: four views (home, apps, wallpapers, PC), a control center, spatial focus navigation (every focusable element has
class `f`; the dock moves by index, everything else by on-screen rectangles). Backdrop blur is used only on `#tabs`, `#dockBar`, `#cc`, notification banners and the greeting. If aurorad isn't reachable it falls back to calling luna through `PalmServiceBridge`
(works on non-rooted TVs, minus the root-only features). Launch params: `{fireworks:true, returnTo:"<appId>"}` or `{controlCenter:true}`.

The TV header shortcut uses the standard app-launch path to open `com.webos.app.browser` with `{target:"https://watched.cx/"}`.
Watched runs as a top-level page in LG Web Browser, which handles navigation and playback.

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

## Deploy flow
`deploy.ps1` → tar `tv/` + `dist/` → `ssh root@tv sh install.sh` (stdin) → `install.sh`:
syntax-check every module → copy files → optionally install keybinds (`-RemoteButtons`) → install every IPK in `dist/` via `appInstallService/dev/install` →
restart the supervisor → health-check `/config` → wait for the Home copy to be restaged → close the Aurora pages → reopen Aurora only if
it was in front (an input or app on screen is left alone). aurorad's own 25 s boot launch is skipped too when something else is in front.
The installer watches each install subscription until its terminal status, then closes the subscriber and fails the deploy on errors.
Release syntax checks and `test/*.test.js` run on the TV's Node.
