# Aurora: launcher and remote tweaks for an LG C4 (webOS, rooted)

```
app/        launcher web app (packaged into dist/*.ipk)
tv/         runs on the TV as root
  aurorad.js       backend: app list/launch, Bing wallpaper, idle screensaver, screen-off lock, button actions
  tvctl.sh         button actions, called by lginputhook
  config.json      idle time, screensaver type, weather city, brightness step...
  hosts-block.txt  ACR / tracking domains
  debloat.sh/.conf optional manual debloat (see HANDOFF.md before using)
  init.d/aurora    Homebrew Channel boot script: hosts block + starts aurorad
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
| Movies | 1083 | `/media/developer/aurora/tvctl.sh screensaver` |
| Home | 773 | launch `com.aurora.launcher` |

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

## 4. ACR / HDMI tracking
* The boot script blocks the LG ad and ACR (Alphonso) hosts in `hosts-block.txt` by bind-mounting `/etc/hosts`.
  HDMI, eARC, SIMPLINK/CEC and the LG Content Store are not touched.
* Also turn these off in the TV menus. This is the real off switch:
  * **Settings → General → System → Additional Settings → Live Plus: Off** (this is the HDMI ACR)
  * **Settings → Support → Privacy & Terms → User Agreements**: decline *Viewing Information* and *Interest-Based Recommendations*
  * **Settings → General → System → Additional Settings → Home Settings**: turn off *Home Promotion* and *Content Recommendation*
* Optional: uncomment `snu.lge.com` / `su.lge.com` in `hosts-block.txt` to block firmware updates, which can remove root.

## Using the launcher
* The top bar has **Home**, **Apps** and **Wallpapers**, plus the control-center button on the right. Press ▲ from the dock to reach it.
* **OK** opens an app. **BACK** returns to Home.
* **Hold OK** (or hold the pointer click) to open a menu.
  * In the dock: Open, Move, Remove from dock, Add apps…
  * In Apps: Open, Add to / Remove from dock.
  * **Add apps…** opens the Apps view, where OK adds or removes an app. BACK finishes.
* **Control center**: picture mode and brightness (◀ ▶), network, Eco, screensaver, wallpaper (OK = next, hold = gallery),
  sleep timer, screen off, settings, inputs, apps, wallpapers and LG Home.
* `tvctl.sh control-center` can be bound to a remote button. It opens the control center when Aurora is in front, otherwise TV settings.
* The wallpaper is Bing's image of the day (1080p). It's checked every 30 min. One you pick stays until Bing's next daily image.
* The clock moves every 2 minutes to protect the OLED panel.
* Weather uses Open-Meteo for the city in `config.json` (Tel Aviv by default).

## Troubleshooting
* Backend log: `ssh root@10.0.0.6 tail -f /tmp/aurorad.log`
* Test a button action: `ssh root@10.0.0.6 /media/developer/aurora/tvctl.sh eco`
* After changing `app/`, run `sh build.sh` in Git Bash, then `.\deploy.ps1`.
