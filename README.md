# Aurora: launcher and remote tweaks for an LG C4 (webOS, rooted)

```
app/        launcher web app (packaged into dist/*.ipk)
tv/         runs on the TV as root
  aurorad.js       backend: app list/launch, Bing wallpaper, idle screensaver, screen-off lock, button actions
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
   It installs the launcher, the backend, the boot script and the hosts block, then opens Aurora.

## 2. Remote buttons (lginputhook)
Install **lginputhook** (https://github.com/Simon34545/lginputhook, from its Releases page) and launch it once.
For each button, choose **Add keybind**, enter the ID, pick **Execute**, paste the command, then **Save changes**.

| Button | ID | Command |
|---|---|---|
| Channel ▲ (right rocker up) | 402 | `/media/developer/aurora/tvctl.sh bright-up` |
| Channel ▼ (right rocker down) | 403 | `/media/developer/aurora/tvctl.sh bright-down` |
| LIST (left of 0) | 787 | `/media/developer/aurora/tvctl.sh screen-off` |
| Alexa | 1086 | `/media/developer/aurora/tvctl.sh bright-zero` |
| LG Channels | 1043 | `/media/developer/aurora/tvctl.sh eco` |
| Movies | 1083 | `/media/developer/aurora/tvctl.sh screensaver` (start / stop) |
| Disney+ | 1042 | `/media/developer/aurora/tvctl.sh screensaver` (start / stop) |
| Home | 773 | `/media/developer/aurora/tvctl.sh launcher` (Aurora is also LG Home now) |

These are already set on your TV in `/home/root/.config/lginputhook/keybinds.json` (backup copy in `/media/developer/aurora/keybinds.json`).

The IDs come from lginputhook's list for the MR21–MR23 remotes. It has no ID for **LG Channels** or **Movies**.
To find them, open lginputhook's log view, press the button, and read the first number in `id => N`.
If a listed ID does nothing on your remote, look it up the same way.

* Pressing Alexa a second time restores your previous brightness.
* Brightness changes the picture setting **OLED Pixel Brightness** (`backlight`) in steps of 5. Change the step in `config.json`.
* Screen-off stays off even when YouTube or another app tries to wake the screen. Press any button to turn the screen back on.

## 3. Screensaver
`aurorad` starts Aurora's fireworks after **15 s** without remote input. It never starts while video is playing, or on HDMI or live TV.
Any key closes it and returns to the app you were in. To change it, edit `idleSeconds` or `screensaver` (`"aurora"` or `"native"`)
in `tv/config.json`, then redeploy (deploying overwrites the TV's copy).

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
Cinema Mode, Wi-Fi list (view only), Do Not Disturb, Bluetooth (opens TV settings), sleep time picker, brightness, search,
inputs, picture mode, apps, wallpaper (OK = next, hold = gallery), volume, screensaver, Eco, recent apps, TV settings,
LG Home, Aurora settings, screen off and profiles.

### Other features
* **“hello” greeting** at start. Any key skips it; it can be turned off.
* **Notification banners:** weather, strong wind in the forecast (not an official warning) and newly installed apps.
  Do Not Disturb silences them.
* **Profiles:** each has its own name, picture, app dock and theme. They are not locked and are not a parental control.
* **Cinema Mode:** switches to the Cinema picture mode and Do Not Disturb, asks four questions and suggests titles.
  Turning it off puts both settings back. “With the kids” and “Family” apply a kid-friendly filter based on TMDB's data.
  That data is not guaranteed.
* `tvctl.sh control-center` can be bound to a remote button.
* The wallpaper is Bing's image of the day. The Classic clock moves every 2 minutes to protect the OLED panel.
* Weather uses Open-Meteo for the city in `config.json` (Tel Aviv by default).

### Search and Cinema Mode setup
Both need your own free TMDB key: see `tv/TMDB_KEY.txt`. The key stays on your PC and TV. Set `tmdbRegion` in `config.json`
(default `IL`). Nothing is streamed by Aurora: **Open Netflix** (and so on) opens the official app, not necessarily on that title.

This product uses the TMDB API but is not endorsed or certified by TMDB. Where-to-watch data comes from JustWatch.

## Troubleshooting
* Backend log: `ssh root@10.0.0.6 tail -f /tmp/aurorad.log`
* Test a button action: `ssh root@10.0.0.6 /media/developer/aurora/tvctl.sh eco`
* After changing `app/`, run `sh build.sh` in Git Bash, then `.\deploy.ps1`.
