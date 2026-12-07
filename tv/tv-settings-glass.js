/* Liquid Glass for the TV's own settings screens (Quick Settings > Glass TV settings).
   LG's settings screens are web apps in the read-only firmware. While the option is on, each stylesheet their start
   page links is replaced by a copy with Aurora's Liquid Glass rules (tv-settings-glass.css) appended, through a
   bind mount, the same way Aurora takes LG Home's place. Nothing in the firmware changes: the mounts live in memory,
   switching the option off unmounts them, and a restart drops them (aurorad applies them again at start).
   The settings app is closed in the background so its next opening reads the new style; never while it is in front. */
'use strict';

const APPS = ['com.palm.app.settings', 'com.webos.app.tvsettings', 'com.webos.app.picturesettings', 'com.webos.app.soundsettings'];

function create(opts) {
  const fs = opts.fs || require('fs');
  const path = opts.path || require('path');
  const log = opts.log || function () {};
  const run = opts.run;
  const luna = opts.luna;
  const appsDir = opts.appsDir || '/usr/palm/applications';
  const stageDir = opts.stageDir || '/media/developer/aurora/tv-settings-glass';
  const glassCss = opts.glassCss || path.join(__dirname, 'tv-settings-glass.css');
  const mountsFile = opts.mountsFile || '/proc/mounts';
  const MARK = '/* aurora-liquid-glass */';

  function mounted(target) {
    try {
      return fs.readFileSync(mountsFile, 'utf8').split('\n').some(line => line.split(' ')[1] === target);
    } catch (_) { return false; }
  }
  // The stylesheets an app's start page (and its prerendered locale pages) link, inside the app's folder.
  function stylesheets(appDir) {
    let info;
    try { info = JSON.parse(fs.readFileSync(path.join(appDir, 'appinfo.json'), 'utf8')); } catch (_) { return []; }
    if (info.type !== 'web' || typeof info.main !== 'string') return [];
    const pages = [info.main];
    try { fs.readdirSync(appDir).forEach(name => { if (/^index\.[\w-]+\.html$/.test(name)) pages.push(name); }); } catch (_) { /* main only */ }
    const found = new Set();
    pages.slice(0, 2).forEach(page => {
      let html = '';
      try { html = fs.readFileSync(path.join(appDir, page), 'utf8'); } catch (_) { return; }
      const re = /<link\b[^>]*\bhref=["']([^"':?#]+\.css)["'][^>]*>/gi;
      let m;
      while ((m = re.exec(html))) {
        if (!/rel=["']?stylesheet/i.test(m[0])) continue;
        const file = path.normalize(path.join(path.dirname(path.join(appDir, page)), m[1]));
        if (file.startsWith(appDir + path.sep) && fs.existsSync(file)) found.add(file);
      }
    });
    return [...found];
  }
  function installed() {
    return APPS.map(id => ({ id, dir: path.join(appsDir, id) })).filter(app => fs.existsSync(path.join(app.dir, 'appinfo.json')));
  }
  async function closeInBackground(id) {
    if (!luna) return;
    const front = await luna('luna://com.webos.applicationManager/getForegroundAppInfo', {}, 3000);
    if (front && front.appId === id) return;
    await luna('luna://com.webos.applicationManager/closeByAppId', { id }, 3000);
  }

  async function apply() {
    const rules = fs.readFileSync(glassCss, 'utf8');
    const result = { ok: true, styled: [], skipped: [] };
    for (const app of installed()) {
      const sheets = stylesheets(app.dir);
      if (!sheets.length) { result.skipped.push(app.id); continue; }
      let changed = false;
      for (const sheet of sheets) {
        if (mounted(sheet)) continue;
        const original = fs.readFileSync(sheet, 'utf8');
        if (original.includes(MARK)) continue;
        const copy = path.join(stageDir, app.id, path.relative(app.dir, sheet));
        fs.mkdirSync(path.dirname(copy), { recursive: true });
        fs.writeFileSync(copy + '.tmp', original + '\n' + MARK + '\n' + rules);
        fs.renameSync(copy + '.tmp', copy);
        const r = await run('mount', ['--bind', copy, sheet]);
        if (r.err || !mounted(sheet)) { result.ok = false; log('glass TV settings: could not mount', sheet); continue; }
        changed = true;
      }
      result.styled.push(app.id);
      if (changed) await closeInBackground(app.id);
    }
    return result;
  }

  async function remove() {
    const result = { ok: true, restored: [] };
    for (const app of installed()) {
      let changed = false;
      for (const sheet of stylesheets(app.dir)) {
        if (!mounted(sheet)) continue;
        const r = await run('umount', [sheet]);
        if (r.err || mounted(sheet)) { result.ok = false; log('glass TV settings: could not unmount', sheet); continue; }
        changed = true;
      }
      if (changed) { result.restored.push(app.id); await closeInBackground(app.id); }
    }
    return result;
  }

  function status() {
    return installed().map(app => ({ id: app.id, sheets: stylesheets(app.dir).length,
      glass: stylesheets(app.dir).some(mounted) }));
  }

  return { apply, remove, status, stylesheets };
}

module.exports = create;
create.APPS = APPS;
