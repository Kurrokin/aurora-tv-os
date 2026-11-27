# Aurora: launcher and remote tweaks for an LG C4 (webOS, rooted)

Records: [HANDOFF.md](HANDOFF.md) (where things stand), [TASKS.md](TASKS.md) (done and open work), [RULES.md](RULES.md) (how to work
on this project), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/PRIVACY.md](docs/PRIVACY.md).

```
app/        launcher web app, packaged twice by build.sh: com.aurora.launcher (the launcher, also LG Home)
            and com.aurora.cc (the same files as a transparent overlay: only the control center, over any app)
tv/         runs on the TV as root
  aurorad.js       backend: app list/launch, 4K Bing wallpaper, idle screensaver, screen-off lock, button actions, BACK takeover
  home.js          Aurora in LG Home's place
  plex.js          the PC (Plex) library: sign-in by code, libraries, posters (cached on the TV), playback
  media.js         movie / show info from TMDB (search, Cinema Mode)
  tvctl.sh         button actions, called by lginputhook
  config.json      idle time, screensaver type, weather city, brightness step...
  privacy.js       ad & telemetry blocker, privacy switches, LG ad settings (from Glasshouse, MIT)
  services.js      switch off LG telemetry / promotion background services (from Glasshouse, MIT)
  privacyctl.sh    command line for the above, over ssh
  hosts-block.txt  static fallback table, used only if node fails at boot
  debloat.sh/.conf optional manual app debloat (see HANDOFF.md before using)
  init.d/aurora    Homebrew Channel boot script: hosts block + services + starts aurorad
  install.sh       installer run on the TV by deploy.ps1
build.sh    rebuilds the IPK (Git Bash)
deploy.ps1  copies everything to the TV and installs it
```

## 1. Install (one time)
1. On the TV, open **Homebrew Channel → Settings** and turn on **SSH Server**. Root status must show as rooted.
2. On the PC, run `.\deploy.ps1` from this folder and enter the TV's root SSH password when asked.
   It installs the launcher, backend, boot script and hosts block. The new Aurora loads on the next Home press.

## 2. Remote buttons (lginputhook)
Install **lginputhook** (https://github.com/Simon34545/lginputhook, from its Releases page) and launch it once.
For each button, choose **Add keybind**, enter the ID, pick **Execute**, paste the command, then **Save changes**.

| Button | ID | What it does |
|---|---|---|
| Channel ▲ / ▼ | 402 / 403 | brightness +5 / −5 (`bright-up` / `bright-down`) |
| Alexa | 1086 | brightness 0, pressed again back (`bright-zero`) |
| Disney+ | 1042 | screen off (`screen-off`) |
| LG Channels | 1043 | Eco, pressed again Cinema (`eco`) |
| Movies | 1083 | fireworks on / off (`screensaver`) |
| Home | 773 | Aurora's Home tab (`launcher`; Aurora is also LG Home) |
| Settings (gear) | 139 | Aurora's control center over whatever is on screen (`control-center`) |
| BACK | 412 | taken over: a short press is sent on as BACK, holding it 0.45 s opens Recently opened (`back`) |
| Channel List / Guide | 787 / 362 | switched off (`ignore`): one of them is the button left of 0 |
| Blue (held 0.6 s) | 401 | Game Optimizer on / off (not a binding: aurorad reads the hook log; a short press stays the blue button) |

`deploy.ps1` preserves the TV's current remote bindings. To apply Aurora's button layout, run `.\deploy.ps1 -RemoteButtons`.
The first existing layout is backed up to `/media/developer/aurora/keybinds-before-aurora.json`. Blue-hold Game Optimizer is enabled
when Aurora bindings are installed. IDs come from LG's own key map on the TV, `/etc/webos-profile/common/profile_keymap.json`, or from
lginputhook's log (`/tmp/lginput-hook-lginput2.log`, `uinput_code=N`). To give BACK back to webOS, remove "412" from `tv/keybinds.json`.

* Pressing Alexa a second time restores your previous brightness. Remote shortcuts show no pop-ups.
* Brightness changes the picture setting **OLED Pixel Brightness** (`backlight`) in steps of 5. Change the step in `config.json`.
* Screen-off stays off even when YouTube or another app tries to wake the screen. Press any button to turn the screen back on.

## 3. Screensaver
`aurorad` starts Aurora's fireworks after **15 s** without remote input while Aurora is in front (change it in **Aurora settings → Screensaver starts after**,
or in the Fireworks panel of the control center: 15 s to 30 min, or Never). It should never start while video is playing, or on HDMI
or live TV. Both foreground-media and active-pipeline queries must confirm that media is idle. Any key closes the fireworks.
Fireworks: one at a time by default, small, at random places, no trails. LG's own clock screensaver is switched off by aurorad
(`"lgScreensaver": true` in `tv/config.json` gives it back).

## 4. Privacy, ACR and ad blocking
**Aurora settings → Privacy & ads** (or `privacyctl.sh` over ssh). Full details: [docs/PRIVACY.md](docs/PRIVACY.md).
* **Ad & telemetry blocker** (on by default): LG's ad, ACR (Alphonso), usage-report and remote-diagnostics servers are blocked in
  `/etc/hosts`, including the copies in app sandboxes. HDMI, eARC, SIMPLINK/CEC and the LG Content Store are not touched.
* **Screen recognition (ACR)**, **agreements**, **Limit ad tracking**, LG's **on-screen ads** and **diagnostics uploads** can each be
  switched off, one at a time or all at once with **Switch off everything that tracks me**.
* **Background services** that report to LG or push ads can be held down (nothing is deleted, nothing is held down until you choose).
* The same switches exist in the TV's own menus, which is the other way to do it:
  * **Settings → General → System → Additional Settings → Live Plus: Off** (this is the HDMI ACR)
  * **Settings → Support → Privacy & Terms → User Agreements**: decline *Viewing Information* and *Interest-Based Recommendations*
  * **Settings → General → System → Additional Settings → Home Settings**: turn off *Home Promotion* and *Content Recommendation*
* Firmware updates: the Homebrew Channel can block them (its own setting). Aurora keeps that block's lines when it rewrites `/etc/hosts`.
* Credit: the host lists, consent logic and service catalog are ported from [Glasshouse](https://github.com/rorygallagher2024/glasshouse)
  (MIT). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Using the launcher
### Themes
Pick one in **Aurora settings** (the last round button in the control center).
* **Classic:** Home / Apps / Wallpapers tabs, moving clock, app dock.
* **Glass:** based on the reference video. Large app tiles and a time + profile pill. ▼ from the dock opens a six-column app grid.
  With a TMDB key, ▲ past the HDMI shortcuts opens a shelf of popular titles for the streaming app you were on.

### Basics
* **OK** opens an app. **BACK** goes back. **Hold BACK** shows recently opened apps.
* **Hold OK** (or hold the pointer click) opens a menu. In the dock: Open, Move, Remove, Add apps…
* **HDMI shortcuts** sit above the app bar. Icons are picked from the TV's input names (PS5, PC, streamer).
  Hold OK on one to change its icon or hide it. You can use your own images: see `tv/logos/README.txt`.

### Control center
Opened by the remote's Settings button (over any app, as an overlay) or the time pill. Tiles: Wi-Fi list (view only), Do Not Disturb,
Bluetooth (opens TV settings), sleep time picker, brightness. Round buttons by default: Picture mode, Sound, Inputs, TV settings,
Fireworks, Wallpaper (OK = next), Eco, Launcher settings, Game Optimizer, Sync PC. Choose the buttons and add app shortcuts in
**Aurora settings → Quick settings buttons**; hold OK on a button to Move or Remove it. Also: screen off and profiles in the header.

The larger **Picture mode** tile supports ◀ ▶ to cycle through the available modes. OK opens the mode list, including **Advanced picture
settings**, which opens LG's settings for the current input and picture.

### Aurora settings
Theme, greeting, notification banners, Do Not Disturb, Profiles on/off, Profile, Weather location (any city), Screensaver starts after,
Quick settings buttons, PC libraries (order and names), Restart the TV, Search & Cinema Mode, Privacy & ads, TV settings.

### PC (Plex) tab
Sign-in by code at plex.tv/link. Libraries in this order by default: Torrents, TV torrent, Movies Torrent, TV Shows, Movies, Continue
(change it in Aurora settings). Posters, not frames: files without metadata are matched by name to the shows and films in your
libraries or to Plex's search. Posters are kept on the TV. If the TV cannot reach the server PC on the home network, Plex's relay is
used (slow, 720p) and a note says so.

### TV shortcut
Select **TV** in the header to open [Watched](https://watched.cx/) in the LG Web Browser. The browser loads Watched's own interface
and player over HTTPS. Aurora needs no API key for this shortcut. Press **Home** to return to Aurora.

### Other features
* **“hello” greeting** at start. Any key skips it; it can be turned off.
* **Notification banners:** weather, strong wind in the forecast (not an official warning) and newly installed apps.
  Do Not Disturb silences them.
* **Profiles:** each has its own name, picture, app dock and theme. They are not locked and are not a parental control.
* **Cinema Mode:** switches to the Cinema picture mode and Do Not Disturb, asks four questions and suggests titles.
  Turning it off puts both settings back. “With the kids” and “Family” apply a kid-friendly filter based on TMDB's data.
  That data is not guaranteed.
* `tvctl.sh control-center` can be bound to a remote button.
* The wallpaper is Bing's image of the day, in 4K only (pictures without a 4K file are left out of the gallery).
  The clock is 24-hour; the Classic clock moves every 2 minutes to protect the OLED panel.
* Weather uses Open-Meteo for the city chosen in Aurora settings (Tel Aviv by default).

### Search and Cinema Mode setup
Both need your own free TMDB key: see `tv/TMDB_KEY.txt`. The key stays on your PC and TV. Set `tmdbRegion` in `config.json`
(default `IL`). Nothing is streamed by Aurora: **Open Netflix** (and so on) opens the official app, not necessarily on that title.

This product uses the TMDB API but is not endorsed or certified by TMDB. Where-to-watch data comes from JustWatch.

## Troubleshooting
* Backend log: `ssh root@10.0.0.6 tail -f /tmp/aurorad.log`
* Test a button action: `ssh root@10.0.0.6 /media/developer/aurora/tvctl.sh eco`
* After changing `app/`, run `sh build.sh` in Git Bash (it builds both packages), then `.\deploy.ps1`. Deploying never changes what is
  on screen: if an input or app is in front, Aurora is reloaded in the background.
* BACK stopped working: `ssh root@10.0.0.6 /media/developer/aurora/tvctl.sh back` should print nothing; check `/tmp/aurorad.log` for
  `could not send BACK`. Removing "412" from `tv/keybinds.json` and deploying hands BACK back to webOS.
