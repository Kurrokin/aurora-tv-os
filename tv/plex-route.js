'use strict';
const { isIPv4 } = require('net');

// Keep the installer-configured route attached to the interface that can reach its gateway.
// The TV may move between Ethernet and Wi-Fi without rebooting.
module.exports = function createPlexRoute(readConfig, ip, log) {
  let checking = null;
  async function ensure() {
    const [host, gateway, extra] = readConfig().trim().split(/\s+/);
    if (!isIPv4(host) || !isIPv4(gateway) || extra) return false;

    const defaults = await ip(['-4', 'route', 'show', 'default']);
    if (defaults === null) return false;
    const route = defaults.split('\n').map(line => line.trim().split(/\s+/)).find(fields =>
      fields[0] === 'default' && fields[fields.indexOf('via') + 1] === gateway && fields.includes('dev'));
    if (!route) return false;
    const device = route[route.indexOf('dev') + 1];
    if (!/^[\w.:-]+$/.test(device || '')) return false;

    const target = host + '/32';
    const existing = await ip(['-4', 'route', 'show', target]);
    if (existing === null) return false;
    const current = existing.trim().split('\n').filter(Boolean).map(line => line.trim().split(/\s+/));
    if (current.some(fields => fields[fields.indexOf('via') + 1] === gateway &&
      fields[fields.indexOf('dev') + 1] === device)) return false;
    if (current.length && (current.length !== 1 || current[0][current[0].indexOf('via') + 1] !== gateway ||
      current[0][current[0].indexOf('proto') + 1] !== 'static')) return false;

    const result = await ip(['-4', 'route', current.length ? 'replace' : 'add', target,
      'via', gateway, 'dev', device, 'proto', 'static']);
    if (result === null) return false;
    log('Plex LAN route refreshed via ' + device);
    return true;
  }
  return function checkRoute() {
    if (!checking) checking = ensure().catch(err => { log('Plex LAN route:', err.message); return false; })
      .finally(() => { checking = null; });
    return checking;
  };
};
