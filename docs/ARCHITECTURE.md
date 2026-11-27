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
| `GET /config` | weather location, idle seconds |
| `GET /cmd/<name>` | `bright-up`, `bright-down`, `bright-zero`, `screen-off`, `eco`, `screensaver`, `launcher`, `wallpaper-next`, `control-center`, `activity` (the launcher reports key presses) |

Idle detection uses these activity signals: the launcher's `/cmd/activity` pings (while Aurora is in front), `/dev/input/event*` key/pointer events, growth of the lginputhook log, and
foreground-app changes (luna subscription). The screensaver starts only if: idle ≥ `idleSeconds`, screen on, not HDMI/live TV,
and the media service reports nothing playing.

Requests whose `Origin` is an ordinary website are refused (the daemon runs as root). This is not full authentication: pages with
a `null` origin and simple requests that send no origin headers still get through.

State files in `/media/developer/aurora/`: `config.json`, `dock.json`, `inputs.json`, `settings.json`, `tmdb.key`, `state.json` (last non-Eco picture mode), `wallpaper/`.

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

### `tv/plex.js` + `app/plex.js` — Plex
Backend: PIN sign-in (`plex.tv/api/v2/pins`), server discovery (`clients.plex.tv/api/v2/resources`, local connection first), sections,
items, On Deck, episodes, play info (direct URL when container/codecs suit the TV, else a universal-transcoder HLS URL), timeline/scrobble.
Endpoints under `/plex/`. Launcher: the Plex tab, poster grid, episodes screen and a `<video>` player layer.

### Global keys (aurorad reads `/tmp/lginput-hook-lginput2.log` every 100 ms)
Every press is activity for the idle screensaver; BACK (412) held 650 ms opens recent apps (`launch {recents:true}`). Hook-mapped buttons
reach Aurora only as `/cmd/*` calls, so `/cmd/*` closes the fireworks first (except the screensaver commands); `/screensaver` is how the
launcher reports them open/closed.

### `tv/tvctl.sh`
Called by lginputhook. Hits `/cmd/<name>`; if aurorad is down, falls back to calling luna directly for the simple commands.

### `app/` — launcher web app (`com.aurora.launcher`)
Plain HTML/CSS/JS at 1920×1080: three views (home, apps, walls), a control center, spatial focus navigation (every focusable element has
class `f`; the dock moves by index, everything else by on-screen rectangles). Backdrop blur is used only on `#tabs`, `#dockBar`, `#cc`, notification banners and the greeting. If aurorad isn't reachable it falls back to calling luna through `PalmServiceBridge`
(works on non-rooted TVs, minus the root-only features). Launch params: `{fireworks:true, returnTo:"<appId>"}` or `{controlCenter:true}`.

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
syntax-check aurorad → copy files → install keybinds → install IPK via `appInstallService/dev/install` →
restart the supervisor → health-check `/config` → launch Aurora.
