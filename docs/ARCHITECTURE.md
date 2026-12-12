# Architecture

## 2.5.5 changes

**Settings pages in four designs (`app/features.js`, `app/themes.css`).** `settingsDesign` (`split` by default, `tiles`, `sidebar`,
`classic`), chosen in Launcher settings > Appearance > Settings pages, decides how a category page is drawn; the main Launcher
settings list (`settingsIndex`) is the same in all of them. The rows still come from `pages[id](draw)` (`[label, value, run, hold,
class]`); `META` adds each setting's group, a line that says what it does and an icon, `SUMMARY` a line per category.
`fillRows()` draws them: Split view groups them under their names beside a card with the category's icon, name and summary;
Tiles puts one tile per setting in a four-column grid; Sidebar (`sidebarPage()`) lists every category in the saved order with
Power last, shows a category's settings 160 ms after the focus lands on it, and sends ◀ from the settings back to the category.
Classic is the 2.5.4 list. A value of On or Off is drawn as a switch (`.isSwitch`, `.switchOn`) in the new designs. Every pane is a
`.settingsCard`, so it takes the Liquid Glass material and `placeGlass()` lines it up with the wallpaper. Changing the design
reopens the Appearance page in the new one (`reopenCategory`).

**Remote picture after the owner's remote (`app/features.js` `REMOTE_KEYS`, `REMOTE_PRINT`, `app/themes.css`, `tv/remote.js`).** The
drawing (260 x 880) follows the owner's photo of 2026-12-12. `tv/remote.js` uses the codes the owner's remote sent in the button check of 2026-12-12: Apps 1038 (LG's `IR_KEY_AMAZON` slot) and
AD/SAP 994 (`IR_KEY_SCREEN_REMOTE`) are new and left to the TV by the preset, LIST is 362 and VIVO go 1083. The number keys, volume, mute, the wheel and
NETFLIX are drawn as the TV's own.

**Next episode in the PC player for Aurora's grouped episodes (`native/pc-next.patch`, `app/pc-catalog.js`, `tv/aurorad.js`).** The
Torrents library has no metadata agent, so Plex keeps every file as a film and the PC player's queue has no next episode. When an
episode is opened from a show Aurora grouped from file names, `pc-catalog.js` adds `parameters.aurora.next` (the keys of the episodes
after it, in season and episode order, at most 200). The patch keeps them in `plx_os::tv::launch` (`aurora_next_set`,
`aurora_has_next`, `aurora_next_after`); the player bar's `Controls::now` shows Next for such a title, and Next
(`perform_hud_command`) offers a new launch payload for the following key, the way a new link from Aurora would. The link leaves the
film and plays the next one behind the black curtain of `pc-return.patch`; `aurora_left_player(now)` takes that leave for the switch
(the frame clock, within 8 s of the press), so the app does not quit to Aurora in between. aurorad's watch after a passed BACK waits
12.5 s (instead of 0.9 s) without a film before it brings Aurora back for a film Aurora started, so a Next switch is not taken for
Stop. `prepare-pc-player.py` applies the patch after `pc-return.patch`; `pc-player.yml` records its hash as `nextPatch`, which
`package-release.cjs` checks.

**PC player checks.** The `build-bench: FAILED ... left 1 entry in its TMPDIR` lines in the upstream checks are printed by upstream's
own self-test of its bench tool (`ci/test_build_bench.py`), on purpose; they appear in the passing 2.4.0 run too. The 2.5.3 run
(48612291607) concluded success.

Evidence: [docs/verification/2.5.5.md](docs/verification/2.5.5.md).

**LAN presence (`tv/ssh.js` `lanPresence`, `defaultRoute`, `tv/aurorad.js`).** The "SSH not reachable" outage was reproduced on
2026-12-12: the TV stayed associated and its own SSH answered, yet the PC on the router's wired side reached nothing for five
minutes. Every 15 s while the TV is on, aurorad now pings the default router (read from `/proc/net/route`) and sends an
unsolicited ARP for its own address (`arping -U`), and logs a change in the router's answer as `LAN: router <address> answers`
/ `does not answer` (kept in `logs/aurorad.log`). Broadcast ARP from the TV gets no reply on this network, so the check uses ping.

**Sidebar as the main menu (`app/features.js` `sidebarPage(id, focus, root)`, `openRoot`, `reopenCategory`).** With Sidebar chosen,
Launcher settings opens as the sidebar itself (root): focus on the first category, hold OK picks a category up (▲ ▼, OK saves
`settingsOrder`, BACK cancels), BACK closes the settings (`closeSettings`). Changing Settings pages closes the whole settings
screen without its onClose (`switching`) and opens it again in the new design on the same setting.

**Quick Settings timing (`tv/aurorad.js`, `app/main.js`).** In Aurora the page keeps one `GET /page-events` request waiting; the
Settings and Input buttons answer it with their parameters (`pushToPage`), else the webOS relaunch is used. Over another app the
glass screen picture is taken in parallel with the overlay launch; the overlay is launched with `keepAlive` (also in its appinfo;
webOS did not keep it on the C4) and killed after 10 minutes unused (`armOverlayIdle`); the memory guard lists it. The drawer slides
once the glass is baked (`glassReady`, at most 120 ms) and the status reads run at 260 ms, after the slide. The page posts
`/cc-shown`; aurorad logs `Quick Settings shown N ms after the button (...)` (kept log).

**Quick Settings preload (`tv/aurorad.js` `preloadOverlay`, life-status subscription; `app/main.js` `params.preload`).** The overlay
is launched hidden with SAM's `preload: "full"` at every power-on and 0.3 s after it stops (SAM `getAppLifeStatus`; the overlay is
never in `getForegroundAppInfo`). The page answers `params.preload` by doing nothing; the next button launch is a relaunch of
the loaded page. A preload that turns "foreground" within 6 s with no overlay launch asked for is closed and preloading stays
off until aurorad restarts. Not when memory is under 250 MB available; `settings.json` `ccPreload: false` switches it off. The
overlay posts its start-up marks with `/cc-shown` ("page ms: html, parsed, main, featuresStart, features, ready, preloaded,
open, glass, slide").

**Quick Settings smoothness (`app/main.js` `whenSteady`, `measureGlide`, `ccGlided`; `app/style.css` `#cc`).** The drawer fades in
(opacity .01 → 1 in 0.2 s; .01 so it is drawn before it shows) once four frames in a row came under 22 ms (at most 0.4 s), the
preloaded page reads the drawer's values while hidden, the status reads run 0.5 s after the fade starts, and the page reports
its timing and frame gaps in one `/cc-shown` request after the fade ("Quick Settings glide frames: ... | longest N"). The direct
opening by the preloaded page (`openOverlayDirect`, webOS `activate`) is kept in the code but off (`overlayDirect = false`).

**Cold start (`tv/services.js` `holdDownAll`, `tv/aurorad.js` `armBootLaunch`, `uptimeS`).** The privacy pass holds every service down
in one mask-reload-stop round: on the C4 each `systemctl daemon-reload` during the start was followed by systemd restarting
WebAppMgr (which ends every web app), so one round per service closed Aurora four times. Before arming the boot activity, aurorad
cancels every activity named `com.aurora.launcher.boot` (`activitymanager/list` needs `details`, `subscribers`, `current` and
`internal`), since each `luna-send` is another creator and a timed-out cancel used to leave one behind. "launcher start" and
"Aurora opened on boot" lines carry the TV's uptime.

**Installer with Aurora on screen (`tv/install.sh` `REOPEN_AURORA`).** Aurora in front no longer stops a deploy: its pages are
replaced and `/cmd/launcher` reopens it at the end. Inputs and other apps in front are left alone as before.

**Remote button check.** LIST sends 362, the ••• key 994, Apps 1038 and VIVO go 1083 on the owner's remote (quiet mode: every
key bound to `ignore` for the check; lginputhook logs a key before it applies a binding). The channel rocker's arrows are icons:
the TV's fonts lack the ⌃ ⌄ characters.

## 2.5.4 changes

**Power entry and hold-to-move (`app/features.js`, `app/themes.css`).** Launcher settings > Power holds Restart the TV and Turn off
the TV in one entry. Hold OK on a settings category picks it up: ◀ ▶ ▲ ▼ or the pointer move it, OK saves, BACK puts it back.
"Reorder categories" is removed.

**Remote buttons picture (`app/features.js`, `app/themes.css`, `tv/remote.js`).** A picture of the remote. Hovering a button shows what
it does now and Aurora's preset. `POST /remote {code, action}` sets a button to the TV's own binding, nothing, or one of Aurora's
actions. BACK takes only Aurora's BACK or the TV's; the Blue hold takes Game Optimizer or nothing. A "before Aurora" copy that holds
Aurora's own bindings is never taken for the TV's.

**Picture mode names and all presets (`app/main.js`, `tv/aurorad.js`, `app/features.js`).** `currentPicturePreset` names the picture by
the preset chosen last while the TV is still in its mode (`presetId` in `GET /picture`), else the one with this mode and backlight, else
this mode's preset without a backlight, else the nearest backlight. `GET /picture` also returns `allModes` (read from the TV's mode list).
"Show all presets" (`pictureShowAll`) lists presets of every kind of picture; Hide and Show in a preset's hold menu set `pictureHidden`.

**Screensaver after a pause (`tv/aurorad.js`, `tv/idle.js`, `app/features.js`).** Pointer motion restarts only the general idle time; the
paused wait counts button presses (`lastPress`). New setting "After a title is paused" (`pausedIdleSeconds`; 0 = the general time). BACK
while the screensaver lies over an app only ends the saver. The overlay closes whatever is in front (Home, the Movies button, any key
aurorad sees, another app coming in front).

**Empty foreground after a PC film (`tv/aurorad.js`).** Nothing in front for 1.2 s while the TV is on: Aurora opens its PC submenu after
a PC film, Home otherwise. The power state is read again first. An input in front after the player left: the player is asked again
every 0.5 s for 5 s; once it has quit, the PC submenu opens unless a key was pressed meanwhile. New log lines:
`nothing in front after com.aurora.pcplayer -> Aurora's PC submenu` and `PC player: BACK passed to the film (open)`.

**Persistent log and wake (`tv/aurorad.js`, `tv/ssh.js`, `tools/wake-tv.ps1`, `deploy.ps1`).** `/media/developer/aurora/logs/aurorad.log`
(two files of 256 KB at most) keeps the lines that matter across restarts: `network:`, `power:` (every power state change), the SSH keeper,
`SSH on <address>: answers / does not answer` (a banner check on the TV's own address once a minute, logged on a change), `front:`,
screensaver and PC player lines. `tools/wake-tv.ps1` sends Wake-on-LAN to the TV's Wi-Fi and wired addresses and waits for SSH;
`deploy.ps1` runs it when port 22 is closed.

Evidence: [docs/verification/2.5.4.md](docs/verification/2.5.4.md).

## 2.5.2 changes

**Memory guard and watched.cx trips (`tv/aurorad.js` `openSiteTrip`, memory guard).** The cause of the 2.5.2 crash was the kernel's
out-of-memory panic (`vm.panic_on_oom=1`) with the LG browser on watched.cx at about 950 MB. Every watched.cx page Aurora opens (the TV
tab in Browser mode, "Play on watched.cx", "Watch on watched.cx") goes through `openSiteTrip()`: a browser left in the background is
closed first, the heavy background apps (PC player, Netflix, Amazon, Disney+, Apple TV, YouTube, AirPlay) are closed for room, and the
memory is logged. The browser is closed 3 s after the viewer leaves it. The guard reads `/proc/meminfo` every 2 s. Short: heavy apps
not in front are closed. About to run out with the browser in front: the browser is closed and Aurora opens with the note "The web
browser was closed: the TV was about to run out of memory." No other app in front is closed. The last resort is not verified on the C4.

**Paused media screensaver (`tv/idle.js` `mediaPaused()`, `mediaActive()`; `tv/aurorad.js` `pausedScreensaver()`).** The general idle check
asks the TV's media pipelines too, and a paused player keeps its decoders, so playback looked active and the saver never started. Now,
when the media report says the app in front has paused media and nothing plays anywhere, the saver starts `pausedIdleSeconds` (default
15; 0 = off) after the last key press. The media report is read at most every 4 s while waiting; playback restarts the wait. HDMI inputs
stay excluded. Launcher Screensaver settings say "...and 15 seconds after a title is paused".

**Watch on watched.cx (`app/watched-player.js`).** The Playback settings menu ends with "Watch on watched.cx" ("Opens the TV's browser").
It pauses the player and opens the title's page through `openSiteTrip()`. Home comes back to the same player.

**Network and log lines (`tv/aurorad.js`).** Each change of the connection is logged as `network: ...` (Wi-Fi address and channel, wired,
internet). New lines: `watched.cx in the browser: <url> | MemAvailable <n> MB, swap free <n> MB`, `closed <app> (<why>)`,
`paused 15s in <app> -> screensaver`, and `memory low: ... MB swap free`.

Evidence and measurements: [docs/verification/2.5.2.md](docs/verification/2.5.2.md).

## 2.5.1 changes

**Screensaver keeps the screen (`app/main.js` `showFireworks`).** The idle screensaver (`#fw`) covers the screen in place. It no
longer closes the TV submenu, the PC submenu, a playing title's overlay or settings first. A key ends it on the same screen. On the
C4 the setting is `fwSpeed: off` (black screen), which looked like a crash before.

**Quick Settings over any screen (`app/main.js` `ccBase`, `ccOnTop`, `syncCcStack`; `app/themes.css` `body.ccOver #layers`).** The
drawer opens over the screen in front. `body.ccOver` puts `#layers` under `#cc` (z-index 14). BACK or the Settings button closes only
the drawer, and focus returns to the screen. A panel opened from the drawer sits above it.

**Icons at cold start (`app/main.js` `iconWithRetry`).** A failed `/icon` is asked again after 3, 6, 12, 24 and 48 s. `refresh()` shows
no "Could not read installed apps" toast in the first 90 s.

**Screen-size wallpaper (`tv/wallpaper.py`, `tv/wallpapers.js`, `tv/aurorad.js`).** Each picture gets `<id>.screen.jpg` (1920x1080)
with its preview, and it is removed with the picture. The launcher's Home asks for `/wallpaper.jpg?size=screen&id=<id>` at 1.2 s; the
gallery keeps the 4K file, which `?full=1` also gives.

**Subtitles through the backend first (`app/watched-player.js`, `/watched/subtitle`).** Phoenix's subtitle links redirect a page's
request to a decoy video. The player reads a subtitle through aurorad first; aurorad keeps the resolved stream for 30 minutes so no
new Phoenix session opens. The page's own read is only a fallback, and it refuses redirects, non-text answers and files without cues.

**Home after a watched.cx trip (`app/main.js` `backFromSite`).** Home within 30 minutes of "Play on watched.cx" returns to the same TV
submenu and player, which asks Aurora's servers again. The no-source note says watched.cx may first ask to confirm a human, which
Aurora does not answer. The wait shows a seconds count from 4 s.

**PC Stop (`tv/aurorad.js` `watchPcStop`, `leavePcPlayer`).** After Stop (or BACK on a paused film) Aurora opens its PC submenu, the
one the film came from (`{ view: 'plex', resumePc: true }`), and closes the PC player 2.5 s later (it used 135 MB).

**Launcher reports and logs (`tv/aurorad.js`).** `POST /launcher-event` takes the launcher's start, ready, error and rejection
reports, with the memory available. `/tmp/aurorad.log` also gets `front: a -> b` for every change of the app in front and `memory low`
under 120 MB (at most every 10 minutes). `cmd media-active` is no longer logged.

Evidence and measurements: [docs/verification/2.5.1.md](docs/verification/2.5.1.md).

## 2.5.0 changes

**Playback resolver (`tv/watched.js`, `tv/watched-hls.js`).** Watched's TV API offers only Kitsune (box) and Phoenix (API) for
anime; Kitsune's segments answer 502 and Phoenix lists only TMDB episodes, so some titles cannot play through the API. The
resolver:

- Box hosts: `brightside.rest` first (as the site does), the published host as fallback. Raf (margiela) regional boxes via
  `clubpenguin.quest/<eu|east|west>/g`. Mounts `tanuki` (`n`) and `prism` (`p`). `boxHost()` accepts `clubpenguin.quest`.
  `tv/watched-hls.js` applies the same host rule.
- Box servers are asked in parallel; API servers are asked one at a time in Watched's order (each Phoenix `/server` answer opens
  one of the household's few stream sessions).
- A box source whose segments fail is excluded and the box asked again (up to 3 times). A busy box (5xx or timeout) is asked once
  more. A refused ticket (401/403) does not fail the play.
- A provider whose segments fail is recorded as down for 10 minutes and left out, so plays do not wait on it.
- No server playable: HTTP 200 with `unavailable: true`, `limited` (Phoenix at its limit) and `site` (the episode in Watched's own
  player). Every play answer carries `site`. The player shows "Play on watched.cx" (`A.openSite`, https://watched.cx only).
- Aired-but-not-on-TMDB anime episodes are looked up only for animated shows (client `anime: true`, else genre/meta). Browsing
  does not call `/play` for other shows (the old listing did, for AniList data).
- `refresh` action: forgets every catalog, title, season copy, AniList count, missing-host and down-provider entry.

**TV submenu (`app/tv-submenu.js`, `app/watched-player.js`, `app/main.js`, `watched/standalone.js`).** Refresh reads everything again:
aurorad and the session forget their copies, every open page is read again (the one on screen first), then Home, Movies, Shows and
Anime in turn; the library is synced and new episodes are looked for. Hold OK (or the pointer; 550 ms, also in the standalone app)
on a title card adds or removes it from the Watchlist; saved titles wear a bookmark badge. Tests: `test/watched.test.js` (15).

**PC BACK (`tv/aurorad.js`, `pcFilmOpen`).** `returnFromPcTitle` used to turn a short BACK into STOP while the themed PC catalog was
up, which ended the film before the player's "Stop watching?" card. Now, while a film is open (media state playing, paused or
loading, or a player pipeline with decoders), BACK goes to the player. On the player's own screens BACK returns to Aurora's PC
catalog as before.

**Cold-start activity (`tv/aurorad.js`, `state.json` `bootActivity`).** A cold start reaches Aurora at about 62 s on the C4: webOS
shows its first app (HDMI 3) at 13 s and the activity manager comes up at 37.5 s. aurorad keeps a persisted activity-manager activity
(id 239 on the C4) that launches Aurora while boot-done is still false, so the activity manager starts it at about 38 s. It is
re-armed after every start and on every standby, is not created during a boot, and is removed when "Start on Aurora at power-on" is
off. Activities are cancelled by id; each `luna-send` is another creator. Measured on a real C4 restart in 2.5.1: Aurora in front at 41.9 s
(was 62.3 s); see docs/verification/2.5.1.md, section 7.

## 2.4.0 changes

**TV submenu rebuilt (`app/tv-submenu.js`).** New code on the same layout and API replaces 2.3.0's `app/watched.js`. A shell
holds the rail, the backdrop and a page stack (`browsePage` for Home, Movies, Shows and Anime; `titlePage`; `searchPage`;
`watchlistPage`). `slider()` moves a row's track sideways and a page's column down with a composited `translate3d`
transition (`.tvTrack`, `.tvColumn` in `streaming.css`), never `scrollTop`/`scrollLeft`. Cards keep their artwork in
`data-src` until `wake()` loads the rows near the focus. `catalog` keeps one copy per page, title and season for the
session (requests in flight are shared); a page seen before opens from its copy, and an older copy is read again behind
it. The launcher calls `Aurora.tvPrefetch()` after start, so the first opening is instant. The library
(`Aurora.tvLibrary`, stored format unchanged) and BACK (content → rail → Home → close; title page → previous page) work as in
2.3.0. **Player:** moved unchanged to `app/watched-player.js` (`Aurora.watchedPlay`); `build.sh` packages both files into
the launcher and the standalone Watched app.

**Liquid Glass, one material (`themes.css`, `streaming.css`).** Every Liquid Glass surface (Quick Settings, panels, dialogs,
settings cards, menus, notes, the input picker, the TV submenu theme) uses the dock's material: in the launcher the blurred
wallpaper (`--glass-img`) under a neutral tint, which `placeGlass()` lines up for each surface as it opens
(`GLASS_SURFACES`, the menu); over another app or HDMI a neutral graphite gradient. No live blur over video. The themed PC catalog follows the same
material (see "Plex and the PC header").
Since 2.4.1 the material applies with the Glass Home layout (`body[data-theme="glass"]`) as well as the Liquid Glass theme, so
an Aurora or Default palette with the Glass layout gets it too, and the TV submenu's "Match overall theme" follows the same rule
(`A.hooks.streamingTheme`; the standalone app receives `theme` with its appearance). Every surface colour in `style.css`,
`themes.css` and `streaming.css` is a neutral grey (no navy or blue cast); only state accents (an on switch, the Play button
of the Aurora streaming theme) keep a colour.

**Liquid Glass tint (`themes.css`, `features.js`, `tv/tv-settings-glass.js`).** Settings `glassTint` (none, blue, purple, pink,
red, orange, gold, green, teal) and `glassTintStrength` (light .12, medium .22, strong .34 alpha) set `body[data-glass-tint]`
and `body[data-glass-strength]`, which define `--glass-color`; every glass background starts with a
`linear-gradient(var(--glass-color), …)` layer (transparent for none), including the TV submenu's glass variables. aurorad
validates both and remounts Glass TV settings with `tintRule()` when the tint changes. Panels over a full screen other than
settings (the TV submenu, a player) use the plain material, since the wallpaper is not behind them. `classic` restores the
glass as it was before the tints; `none` gives the dock the Quick Settings tint.

Full-height containers of the TV's own settings app (base rule `height: 100%`) are left as LG paints them; painting them as
glass made one large box (`derived()` in `tv/tv-settings-glass.js`).

**Overlay glass (`main.js` `overlayGlass`, `tv/aurorad.js` `captureGlass`).** Quick Settings and the input picker opened over HDMI or
another app have no wallpaper behind them. aurorad captures the screen at 480×270 JPEG just before the overlay opens
(`/tmp/aurora-glass-shot.jpg`, served only for 8 s to the local pages as `/glass-shot.jpg`); the overlay blurs it into the
glass with `bakeGlass`. A black capture (a protected app) keeps the graphite glass.

**Home HDMI shortcuts style (`hdmiStyle`).** Dark (default) or Liquid Glass: `body[data-hdmi-style="glass"]` gives the
shortcuts the dock's material, and `placeGlass()` lines each one up with the wallpaper.

**Input button and HDMI dots (`main.js`).** The `inputs` launch parameter adds the picker on top of the current layers (a
second press removes only the picker); the overlay app keeps its own behaviour. `loadInputs()` runs at start, on every
`visibilitychange` to visible and every 2 s on Home.

**Second clock and temperature (`main.js`, `features.js`).** `clockZone`, `clockTemp` (Home time pill: `#tZone`, `#tTemp`) and
`ccClockZone`, `ccTemp` (Quick Settings clock: `#ccZone`, `#ccTemp`). `CLOCK_ZONES` lists 21 cities; `zoneTime` uses Intl and
falls back to a table with the EU, US, Israel, Sydney and Auckland summer-time rules. aurorad validates the zone names.

**Motion.** Quick Settings slides in over 0.22 s and out over 0.17 s (`--ease-in`, `--ease-out`). In the overlay app the drawer
is drawn closed first and slides in once the window shows (`whenShown`). Closed panels, dialogs, settings screens, recents,
shelves and the TV submenu fade and slide out (`leave()`, `.leaving`); a reopened element cancels its removal.

**Glass TV settings (`tv/tv-settings-glass.js`, `tv/tv-settings-glass.css`).** Setting `glassTvSettings`, switched from a Quick
Settings button (`glassSettings`) or Launcher settings > Appearance. The launcher sets `body[data-settings-glass="on"]`, which
gives Aurora's settings screens, panels and dialogs the Liquid Glass material in any theme. aurorad applies or removes the
style on the TV's settings web apps when the setting changes and 20 s after a start: for each stylesheet the start page links,
it writes a copy with the glass rules appended to `/media/developer/aurora/tv-settings-glass/` and bind-mounts it over the
original; switching off unmounts. The app is closed only when it is not in front. The C4's `com.palm.app.settings` takes its
colours from `:root` semantic tokens, which the rules override; Enact Sandstone builds use `--sand-*` variables and component
names. The C4's panels are build-hashed classes painted with `color(from var(--semantic-color-background-overlay-default) …)`,
so `derived()` finds every rule in the TV's own stylesheet whose background uses the overlay or full-screen token and appends
those selectors with the glass gradient (`--aurora-glass`, `--aurora-glass-full`, `--aurora-glass-depth`); high-contrast
variants keep their colours. When a copy from an older Aurora is mounted, `apply()` unmounts it and mounts the current one.
The C4's Quick Settings app is Flutter and is not restyled.

**Power-on (`tv/aurorad.js`, `tv/home.js`).** `home.opensOnPower` decides at a start or wake: Aurora replaces an input, Live TV,
LG Home, an empty screen or the app left in front at power-off (`foregroundBeforeOff`); an app the power-on opened stays.
`startOnLauncher: false` (Launcher settings > System) restores the old rule. After opening, `powerGuard` relaunches Aurora (twice
at most, within 6 s) if an input takes the screen without a key press. The first try runs 200 ms after the power state
turns Active, with eight retries.

**Startup.** The PC catalog loads only for the previous PC appearance (decided after `DOMContentLoaded`). The TV header is enabled
once its scripts load (`loadAsset`, in an idle callback 1.6 s after start). `privacy-ui.js` loads on first use. `init.d/aurora`
runs the boot-time privacy pass with `nice -n 10`.

## 2.3.0 changes

**TV submenu (2.3.0's `app/watched.js`, replaced in 2.4.0 by `app/tv-submenu.js`; `app/streaming.css`, `watched/standalone.js`).** One shell holds the left rail, the spotlight
and a view stack. Rail items open Home, Search, Movies, Shows, Anime, Watchlist, Refresh and Back. Views push onto the stack, so
BACK pops one level: content → rail → Home → close. A title page remembers the page it came from and restores its focus.
Home rows are titled. Up and Down move between rows; Left at a row's start opens the rail. The spotlight follows the focused
poster (kicker, backdrop, title logo or name, facts, overview; cast and director on title pages). Search uses an on-screen a–z/0–9
keyboard, plus typed keys, and runs results as you type; an empty query shows "Popular right now". The standalone app
(`watched/standalone.js`) shows the same views.

**Library sync (`tv/watched-library.js`, aurorad `GET/POST /watched-library`).** The watchlist and resume positions are stored in
`/media/developer/aurora/watched-library.json`. Each app also keeps a local copy; when they differ, the newer copy wins.
Refresh reloads the current page past the backend's five-minute catalog cache, then re-syncs the library, and keeps focus on
Refresh.

**Backend actions (`tv/watched.js`).** Rails return `key` and `kind`, and title logos. New: a `title` action (genre, extent,
rating, credits, seasons with counts, similar titles), episode overview, still and runtime, and `refresh: true` on catalog
requests to bypass the cache for that request.

**Playback defaults (`app/watched.js`, TV submenu player only).** Fixed HLS renditions are ranked by height; Auto and unlabelled
sources are fallbacks, and the stall fallback still steps down. English audio is chosen when the stream has it. Subtitles start on:
English non-forced tracks first (up to three tried quietly), otherwise the first track, at 50% size. Player menu choices win for
that playback. The PC player keeps its own Small subtitle default.

**Input picker (`app/features.js`, `app/main.js`, `tv/aurorad.js`).** The picker's first read runs at once instead of after the
1.5 s poll. The overlay shows the last known list. The Input button (`tvctl.sh inputs`) makes aurorad start the EIM read early,
and that result is reused for 0.8 s.

**PC player launch parameters (`tv/aurorad.js` `launch()`, `app/main.js` `tryLaunch`).** Every PC player launch that names no
title sends `{aurora: {resume: true}, _t}`. The retail TV replays an app's previous launch parameters when it is relaunched with
none, which restarted films from an older `deeplink: Play rk=…` position. A title launch carries only the plex link.

**Native PC player controls (`native/pc-controls.patch`).** Applied by `native/prepare-pc-player.py` after `pc-audio.patch`.
On the ARM TV build, BACK during playback shows "Stop watching?" (Keep watching is focused; Stop, paused or loading leave at once).
GREEN (scancode 487 on the C4; its SDL2 maps the colour keys to 486–489) closes an open section, otherwise toggles the transport.
Build: `.github/workflows/pc-player.yml` installs sdl2 and sdl2_ttf with Homebrew (150 min timeout) and records a `controlsPatch`
hash; `native/package-release.cjs` checks it. The IPK is not yet installed on the TV.

**Emulator tooling.** webOS OSE 2.28.0 runs in VirtualBox 7.2.22 as VM `aurora-ose-2.28` (headless start with `VBoxManage startvm`).
SSH goes to host port 6622; WebAppMgr DevTools to host port 9998 once a developer app runs. `tools/cdp.js` drives a page
(eval, keys, screenshots) and runs inside the emulator; `tools/measure-inputs.js` times the Input button. The real `tv/install.sh`
installs Aurora there. This image does not play HLS, so playback checks used local MP4 fixtures behind a mocked catalog.
Evidence: `docs/verification/2.3.0.md`.

## 2.2 checkpoint changes

PC playback/settings target `com.aurora.pcplayer`. `native/prepare-pc-player.py` transforms the complete pinned upstream source,
preserving the native screens and engines while assigning separate DB8 kinds, client/session identity and runtime roots.
`native/pc-audio.patch` adds a typed local profile bundle for language/subtitle defaults and uses the existing guarded persistence
door and preference command worker. Saves do not PUT Plex account preferences. Playback reads a present local bundle before
account defaults, including an explicit empty language. Build provenance records hashes of both integration inputs; release
packaging rejects an artifact built from different inputs. The final native build remains a separately tracked verification task.

The launcher renders cached Home content before preparing PC/TV catalogs. Those headers remain disabled during preparation.
The selected full-size wallpaper is atomically replaced at `startup-wallpaper/current.jpg`, with a fingerprint to reuse unchanged
content. The gallery retains its own originals and the existing 7 AM daily selection policy.

Picture presets have stable IDs, editable names, mode and optional backlight. Both the tile and list use the same preset selector.
Mode is applied before its saved backlight; an unavailable mode aborts the request. Open picture/input panels refresh their data,
and input polling stops when hidden or covered by another layer.

SSH recovery checks an actual SSH banner and only restarts a uniquely identified Homebrew listener parent after repeated failures.
Idle browsing needs two valid empty media snapshots; active or unknown playback blocks the saver and refreshes idle timing.

The private updater checks a fixed repository, authenticated API assets, version, checksum and archive paths, then starts the shared
installer from a detached worker. API credentials are stripped on asset-CDN redirects. The TV-only credential is currently absent
by user choice, so authenticated self-update is deferred. Normal GitHub upload and SSH deployment do not depend on that credential.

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
                                                   ├─ one-shot picture off using tvpower
                                                   └─ Bing wallpaper cache (/media/developer/aurora/wallpaper)

 Boot: Homebrew Channel runs /var/lib/webosbrew/init.d/*
   aurora     → start aurorad under a supervisor, reapply privacy settings in the background,
                then make sure the remote button hook is loaded (see below)
   inputhook  → (created by lginputhook) inject the hook into lginput2 / micomservice
```

**Remote button hook check.** lginputhook's `init.d/inputhook` deletes itself when its first `start` call returns an error,
which can happen while the bus is still starting. Without the hook, Home has no route to Aurora, because LG Home is blocked.
On `--boot`, `init.d/aurora` runs `ensure_inputhook` in the background. While `lginput2` lacks `libinputhookpp` in its
memory maps, it calls `org.webosbrew.inputhook.service/start` every 5 s, for up to 2 minutes. The service injects when it loads,
and its `/tmp/inputhook` marker prevents a second injection. The check then waits for the Homebrew startup run to clear
`webosbrew_failsafe`, so lginputhook's own script has finished. If that script is gone, it calls `autostart` to recreate it.
Results go to `/tmp/aurorad.log` as `[aurora boot]` lines. `install.sh` runs the same check through `init.d/aurora --inputhook`
with four tries. Exit codes: 0 loaded, 1 not loaded, 2 lginputhook not installed. Tests: `test/boot-inputhook.test.js`.

## Components

The deployed installation has `/media/developer/aurora/home-independent`. SAM blocks the original
`com.webos.app.home` and persists that block in its system app list. Aurora runs under `com.aurora.launcher`.
The Home button binding uses the same ID even while aurorad is starting. The previous bind-mounted Home files
are retained in `home-app/` for rollback, and LG's files remain in read-only firmware.

Aurora blocks `com.webos.app.livetv` through SAM while another foreground is confirmed. The
`live-tv-blocked-by-aurora` marker tracks an Aurora-owned block for release when `blockLiveTv` is disabled.
Aurora also filters the blocked app out of its launcher and rejects direct launch requests.

The supervisor restores missing or empty backend modules from the copy in `/var/lib/webosbrew/aurora-backend` and
retries when the Node process exits. The Home fallback can restart the supervisor. Explicit Home requests share an
in-flight launch. Aurora requests SAM's `keepAlive` flag for the launcher. A running Home page handles the relaunch
in place and keeps its existing view when it is already on an unobstructed Home screen.

LG's startup setting stays on Recent Input. The boot hook opens Aurora once when the TV becomes active and Home can be shown
without interrupting the current app or input. aurorad uses the same foreground check after standby. The installation invokes the hook with `--deploy`
so it can update the running system in the background. The original LG startup values are saved in
`/media/developer/aurora/lg-startup-before-aurora.json`. The `home.js` recovery commands are `unblock-stock` and
`restore-startup`.

The backend publishes the cached UHD JPEG locally. Identical cached assets are reused on daemon startup. `tv/wallpaper.py` derives a 384×216 preview for the startup stylesheet
and a 1920×1080 PNG for the webOS splash. The page gives the preview time to paint before loading the UHD JPEG into the
active wallpaper layer. The same image supplies the glass texture.

### `tv/wallpapers.js` — gallery and rotation
The gallery reads regional Bing daily feeds. It uses a bounded monthly archive lookup to fill a smaller collection and requests
original Bing image URLs. JPEG dimensions are checked before an import and again on download. The scene identifier deduplicates
translated copies of a photo and retains distinct regional releases. Existing daily selections and cached files migrate by date ID.

`wallpaper/library.json` stores entries, favorites, removals, the last applied daily slot and the next rotation deadline.
At 07:00 TV time a small request checks the configured Bing market independently of gallery imports. If that feed is late, Aurora
tries editions from the UK, Germany and Japan for the same date. Power wake and periodic checks catch up after sleep, clock changes
or delayed feeds. The scheduler applies each day's image once and restarts any active rotation
interval. The active picture and its cached file are in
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
| `GET /wallpaper`, `GET /wallpaper.jpg?id=...` | current wallpaper metadata and the cached JPEG by ID; `&size=screen` gives the 1920x1080 copy (`<id>.screen.jpg`, the launcher's Home), `&full=1` the 4K file |
| `POST /launcher-event` | the launcher's start, ready, error and rejection reports, with the memory available (logged to `/tmp/aurorad.log`, 2.5.1) |
| `/watched/subtitle` | a subtitle read through the backend first (2.5.1; see the 2.5.1 changes) |
| `GET /wallpapers` | categorized library, favorites, rotation settings and refresh status |
| `POST /wallpapers` | refresh the catalog, favorite or remove a specific image, or save rotation preferences |
| `POST /wallpaper` | select an ID, cycle by direction, or pick a random wallpaper |
| `GET/POST /picture` | `{backlight, pictureMode}`; GET also returns `presetId` and `allModes` (2.5.4) |
| `POST /remote {code, action}` | one remote button's binding: the TV's own, nothing, or an Aurora action (2.5.4; see the 2.5.4 changes) |
| `GET /status` | network status and sleep timer for the control center |
| `GET /sleep`, `POST /sleep {minutes}` | shutdown timer (max 1440 minutes, `0` cancels) |
| `POST /sleep {powerOff: true}` | immediate TV shutdown |
| `GET /pixel-cleaning` | last recorded activation and completion |
| `POST /pixel-cleaning {start: true, localKey}` | start LG Pixel Cleaning after confirmation |
| `GET /connection-features`, `POST /connection-features {id, enabled}` | available Quick Settings features and their saved preferences |
| `GET /inputs`, `POST /inputs {id, kind?, hidden?}` | EIM HDMI status, shortcut icons and picker visibility (`inputs.json`) |
| `GET/POST /watched-library` | watchlist and resume positions (`watched-library.json`, see 2.3.0); the newer copy wins |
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
idleSeconds, plexLibs, pausedIdleSeconds, pictureShowAll, pictureHidden (2.5.4). Picture modes are handled by base name (`eco`, `cinema`, `standard`, `game`...) and turned into the name for the
picture on screen (`hdrEco`, `dolbyHdrCinema`...); `GET /picture` returns `{backlight, pictureMode (base), raw, range, modes}`.
The frontend serializes mode writes. Advanced picture settings opens `com.palm.app.settings` with `{target:"AddOptions"}`,
verified against the C4's installed settings router.

Every launch of Aurora (`com.aurora.launcher`, `com.webos.app.home`, `com.aurora.cc`) carries `_t` (the time): the launcher acts on a
launch once and ignores old ones, because webOS hands an app its previous launch parameters again on a relaunch without any.

Idle detection considers launcher activity, direct input events, lginputhook activity, foreground changes and power changes.
The launcher also reports active embedded media. The daemon polls the actual foreground when subscription updates are quiet.
Automatic start requires active power, successful media and pipeline checks, and an unchanged foreground and activity revision
throughout the checks. HDMI variants, Live TV, other live inputs and `idleIgnoreApps` are excluded. Apps outside Home
need explicit foreground playback state. A paused stream can keep its allocated resources. An overlay that fails to
report its session token within five seconds is closed, and automatic retry waits for activity or a foreground change.
The daemon also handles physical key presses so a stalled renderer can release the foreground.

Screen off calls the TV's picture-only method once. Home restores the picture when the power service reports Screen Off.
`tv/ssh.js` checks for a listening port while the TV is active, in Screen Off, or showing its saver. If Homebrew SSH is
enabled and port 22 is missing, Aurora starts the installed Dropbear with the existing host key. The check leaves an
existing listener alone.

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
`/usr/palm/applications/com.webos.app.home`, makes sam reread it (block + release), then stops LG's Flutter Home. aurorad calls
`take()` early in startup when `homeTakeover` is on and `release()` when it is off. The mount lives in memory.

### Plex and the PC header

The PC header, Quick Settings PC shortcut and `{view: "plex"}` action open `com.beb.plxnative` by default. The
optional previous PC appearance loads `pc-catalog.js` and its stylesheet on demand. It uses Aurora's saved theme
and linked Plex account to browse libraries. The saved PC theme sets only the layout (columns, Home Theater's library rail);
colours and material follow the launcher theme. In the Glass layout the rail is the dock's glass, lined up with the wallpaper
by `placeGlass()` through the `.viewGlass` class (offsets are measured inside the view, so it stays aligned while the view
slides in); library buttons are clear leaves and the selected one a brighter leaf. `pc-appearance.css` no longer has its own
palette. `/plex/native` hands a server-scoped title to the native app for playback.
The 0.10.1 repack changes only the webOS splash and spinner settings in the native manifest.

The themed catalog asks the daemon to scope Back to the title it launches in PlxNative. The first short Back from
that native foreground sends Stop and returns to the existing PC view. The handoff ends when another app takes
the foreground. The native release's published launch links take a Plex title and action, so the Settings item
provides access to the native app with directions to its gear.

The `tv/plex.js` service still provides Sync PC and compatibility endpoints.
The backend handles PIN sign-in through `plex.tv/api/v2/pins` and server discovery through `clients.plex.tv/api/v2/resources`.
It prefers the home network, then internet access and Plex Relay. Concurrent requests share discovery. A failed connection probes
saved alternatives for the same server, and an authentication rejection refreshes the server token. `tv/plex-route.js` refreshes any
explicit PC host route after an interface change. The library backend includes sections (sorted Torrents, TV torrent, Movies Torrent, TV Shows,
Movies), items, On Deck, episodes, play info (direct URL when container/codecs suit the TV and not on the relay, else HLS; 720p / 2 Mbit/s
over the relay), timeline/scrobble, library scan. Posters: episodes use the show poster; files from libraries without an agent
(`tv.plex.agents.none`) are parsed by name and matched to the user's own libraries, then to `discover.provider.plex.tv` search (cached in
`plex-posters.json`). The compatibility playback endpoints return authorized Plex URLs for older launchers.
`GET /plex/native?key=<ratingKey>` provides a scoped title link for clients that already know which item to open.

### Global keys (aurorad watches `/tmp/lginput-hook-lginput2.log`: inotify + every 100 ms)
Every press is activity for the idle screensaver. **BACK (412) is taken over**: lginputhook keeps it (`tvctl.sh back`); on release before
450 ms aurorad sends one BACK with `luna://com.webos.service.networkinput/sendSpecialKey {"key":"BACK"}` (network-input-service's own
input device: webOS reads it, the hook never sees it); held 450 ms it opens Recently opened and the app gets no BACK. webOS therefore
never sees a held BACK, so its built-in long-BACK action (in `surface-manager`, no setting) cannot fire. If aurorad does not answer within
1 s, `tvctl.sh` sends the BACK itself. Blue (401) held 600 ms toggles Game Optimizer (no binding: the short press passes). Hook-mapped
buttons reach Aurora only as `/cmd/*` calls, so `/cmd/*` closes the fireworks first (the screensaver commands, `launcher`,
`recents` and `back` handle dismissal themselves). The input watcher counts the bound screensaver key as activity and lets its
command toggle the overlay. `/screensaver` records which Aurora window opened or closed the fireworks.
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
launcher's own control center if the overlay does not open. aurorad tracks the overlay as the visible window and keeps the underlying
app for Back, Recents and returning to the previous view.

The overlay starts at generated `overlay.html`, which loads `fireworks.js`, `main.js` and `features.js`. It skips launcher startup work
and paints the drawer immediately. Recently opened launches this same transparent app over HDMI and other apps with the current
app and recent IDs in its launch parameters. It resolves app and HDMI labels after drawing, so it can open before those calls
complete. BACK closes the overlay and a successful selection switches directly to the chosen app. Within the launcher, Quick
Settings scrolls the drawer itself when remote focus moves beyond its visible rows.

The sleep timer first calls LG's `com.webos.service.tvpower/power2/shutDown` with `offTimer`. The immediate action
uses `remoteKey`. Aurora can also call the older retail or webOS OSE shutdown methods. The timer lives in memory and
is reset when aurorad restarts. [webOS OSE shutdown API](https://www.webosose.org/docs/reference/ls2-api/com-webos-service-power2/#shutdown)

`tv/pixel-cleaning.js` calls LG's `setPixelRefresherMode` with the same `start_now` option as the C4 Settings screen.
Aurora records accepted manual starts and relevant power events. Completion timestamps can also come from the TV's
completed-cycle counters. The large tile shows an unknown activation time when the TV has no historical start timestamp.
The launcher and Quick Settings overlay receive the local capability during installation.

`tv/connectivity.js` stores shortcut choices in `connectivity.json` and applies them to recognized systemd service and socket
units. Masks in `/run/systemd/system.control` take precedence over firmware units and clear on reboot. The registry records
which masks Aurora owns and which services were active. When a systemd command fails, Aurora reads the resulting unit states
before reporting the change. The Optional webOS services
toggle only manages units in the existing background service catalog. Individual privacy masks remain in effect when the
optional services are allowed again.

### `tv/tvctl.sh`
Called by lginputhook. Hits `/cmd/<name>`; if aurorad is down, falls back to calling luna directly for the simple commands.

### `app/` — launcher web app (`com.aurora.launcher`)
Plain HTML/CSS/JS at 1920×1080 with Home, Apps and Wallpapers views, a control center and spatial focus navigation (every focusable element has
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

The TV header reads `tvLaunchMode`. The `watched` mode loads its stylesheet, catalog and video player on demand.
The home API provides the artwork and collections for the in-launcher shelves. Its playback response gets mapped into
the player controls. An unavailable server or quality leaves the active stream alone.
The launcher posts to aurorad’s `/watched/home`, `category`, `search`, `seasons`, `episodes` and `play` handlers
with its local capability. The TV API's `/browse/shows`, `/browse/movies` and `/browse/anime` routes supply the categories.
The backend shares catalog requests and caches successful results for five minutes.
`tv/watched.js` contacts Watched's fixed HTTPS API origin. It can authenticate using a personal device session in
`/media/developer/aurora/watched.token`. The initial `/play` request sends the provider-routes header from the supplied
API schema. If it returns no playable source, Aurora tries the advertised online API servers through `/server` and can
resolve signed routes on Watched's provider host. It uses the route ticket for that request and resolves relative stream
and caption URLs under the provider mount before returning them. Older TV responses can still advertise Voltality.
Aurora can use the replacement Brightside host for the same signed route after a transport or availability failure.
Kitsune requests include `audio=dual` and `server=all`, and anime provider routes take priority over API file sources.
Since December 2026 Watched publishes regional boxes (`eu.`, `east.`, `west.voltality.xyz`) and per-route boxes
(`iris.voltality.xyz`, mount `i`): any `*.voltality.xyz` or `*.brightside.rest` host the response names is accepted
(`watched-hls.js` `boxHost`, shared by the relay), known providers keep their fixed mount and a new provider may name a
one-letter mount. Order: multi-audio box providers (Kitsune, `audioLookup`), then the API servers, then the other box providers.
Before a box stream is returned, `segmentWorks()` reads its first media playlist and asks for one byte of the first segment;
an HTTP error skips the provider (Kitsune answered 502 for every segment on 2026-12-08). A host whose name does not resolve is
skipped for ten minutes. A server at its stream limit (Phoenix's HTTP 429 "Too many streams") leaves the next server to try;
429 is returned only when no server played. The player leaves a server after three failed opens in a row instead of trying
every quality and the direct URL of each. Captions (`app/captions.js`) are parsed and timed in JavaScript from the video's
clock (a blob `<track>` never loaded on the C4); the subtitle fallback through aurorad may read `manifest.casa` and
`docker.surf` captions too.

**Episodes.** The TV API lists 40 episodes a page, oldest first, from TMDB. The title page reads one page at a time: range
pills (1–40, 41–80, …) appear under the season pills for a long season, and the season opens on the page with the episode in
progress. Copies of a page are kept for 2 minutes (Refresh reads at once). For an anime season, `episodes` adds the episodes
AniList reports as aired that TMDB does not list yet (`animeAired`: the anime id comes from Watched's `/play` target; kept 30
minutes; nothing personal is sent), marked `aired` and shown as "New". Continue watching brings back a show the viewer has
caught up with when its next episode appears (`checkReleases`, on opening the submenu at most every 20 minutes and on
Refresh), labelled "New episode"; Next episode continues across pages and into the next season.
`tv/watched-hls.js` reads the language renditions from approved HLS masters. The player prefers the source with the most
language options. `tv/watched-media.js` relays provider HLS through local playlist, segment and key routes with explicit
media types. Child requests share the parent playback capability and retain the encrypted media bytes. Playlist size
and upstream timeouts are bounded. Language selection uses a master that keeps quality variants offering the selected
language and preserves subtitle declarations. The player reopens it at the current playback position. For Watched MP4 providers, the
video element receives an optional loopback media URL. The backend registers only
resolved provider URLs. It reads the complete file size from a byte-range response and streams the requested bytes with
explicit length and range headers. A provider that caps a response at a smaller range is read in successive ranges.
The player can retry the original HTTPS URL if opening the file relay fails. If the variants on the current server
fail, the player can try another advertised online server and carries the current playback position into the attempt.
`browser` opens the website in LG Web Browser. The `app` mode launches the selected installed app, including Watched.
`plxnative` opens PlxNative directly. Old `aurora-play` settings resolve to the same app.
`livetv` opens LG's native `com.webos.app.livetv` when the Live TV block is disabled.
`com.aurora.watched` packages the shared catalog and player with its own focus navigation and
`com.aurora.watched.service`. The standalone page requests catalog data and playback URLs through this Luna service.
The service uses the same HTTPS client as the launcher. The video element streams media directly. The shared player uses
the full duration for on-demand seeking and the current seekable ranges for live streams. From 2.0.2, the timeline
captures the pointer and updates the preview as it moves. Releasing commits one seek, and cancelling restores the actual position.
The player follows window pointer events through release, including when LG's range control drops pointer capture.
If the native player acknowledges a stale position, the pending seek is retried up to three times.
An explicit hide with Green survives playback recovery. The player only writes timeline and label
values when they change. The transport row uses adjacent buttons for remote focus. A sustained stall can
switch to an untried source at the current position. The player keeps the active source when it has no alternative.
The catalog, featured carousel, playback controls and option panels use `app/streaming.css` in both packages. The streaming
viewports hide native scrolling chrome. `app/streaming-motion.js` batches wheel input and focus reveals on animation frames.
The catalog maps remote focus by row and column, and search and player menus use the same motion controller. The saved `streamingTheme`
preference applies independently of the launcher theme. The standalone app reads Aurora's settings at startup and when it
resumes, and keeps the last selection locally.

The Quick Settings overlay handles Launcher Settings directly. Header tabs, input visibility, large shortcut visibility and
per-tile widths use the shared settings data. Tile reordering follows the actual grid rows. The round shortcuts retain their
elements when their visibility and app icons are unchanged. The Wallpaper tile has an adjustment mode with Left and Right assigned to cycling.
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
| `tv-submenu.js` | the TV submenu (loaded with the TV header); `watched-player.js` its player |
| `privacy-ui.js` | the Privacy & ads screen (loaded on first use) |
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
restart the supervisor → health-check `/config` → wait for the Home copy to be restaged → refresh background Aurora pages.
The installer waits for a confirmed foreground it can leave in place and checks it again before replacing each package.
It skips the optional native IPK when the installed version already carries the launch flags.
The installer watches each install subscription until its terminal status, then closes the subscriber and fails the deploy on errors.
Release syntax checks and `test/*.test.js` run on the TV's Node.
