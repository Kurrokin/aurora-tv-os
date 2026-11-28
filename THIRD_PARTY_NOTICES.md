# Third-party notices

The Watched webOS tile uses the Watched logo from the owner-supplied Watched Android TV app.

## Glasshouse

Parts of the privacy features in this project are ported from **Glasshouse**
(https://github.com/rorygallagher2024/glasshouse), which is released under the MIT License.
The code was rewritten for Node 20 and for this project's own structure; the host names, the findings about LG's firmware
behind them, the consent-flag logic and the service catalog are Glasshouse's work.

| Here | Taken from Glasshouse | What |
|---|---|---|
| `tv/privacy.js` | `server/lib/privacy.js` | ad and telemetry host lists, regional name variants, hosts-file layering (`mountinfo`, slave mounts, other tools' lines), ACR and consent-flag logic, ad-tracking switch |
| `tv/privacy.js` | `server/lib/apphosts.js` | refreshing the hosts copies in app sandboxes (`/var/palm/jail`) |
| `tv/privacy.js` | `server/lib/lgsettings.js` | the table of LG's own ad and diagnostics-upload settings |
| `tv/services.js` | `server/lib/services.js` | the background-service catalog and the way services are held down (runtime masks, Upstart stop) |
| `tv/debloat.sh`, `tv/privacy.js` | `server/lib/apps.js` | the list of core apps that must never be removed or hidden |
| `tv/home.js` | `server/lib/home-takeover.js`, `server/lib/samrescan.js` | replacing LG's Home: the staged app under Home's id, the bind mount, sam's reread with block + release (and `forceBlockSystemApp` on webOS 11), stopping LG's Flutter Home |
| `docs/PRIVACY.md` | `docs/ACR.md` and the code comments | what LG's ACR is, the consent flags and which ones matter |

Not ported: Glasshouse's "Everything" blocker tier (it blocks the servers the TV takes its clock from and needs a clock-sync
wait), the Home Assistant, MQTT, Prometheus, dashboard and screensaver parts.

```
MIT License

Copyright (c) 2026 Rory Gallagher

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## TMDB and JustWatch

Movie and show data in the launcher's search comes from TMDB; where-to-watch data from JustWatch. See the credits line in
Aurora settings. Check their current terms before sharing this project publicly.

## lginputhook

Remote button remapping uses **lginputhook** (https://github.com/Simon34545/lginputhook), installed separately from its release
page. Nothing from it is copied into this project.
