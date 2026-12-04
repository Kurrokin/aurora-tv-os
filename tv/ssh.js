'use strict';

const MARKER = '/var/luna/preferences/webosbrew_sshd_enabled';
const DROPBEAR = '/media/developer/apps/usr/palm/services/org.webosbrew.hbchannel.service/bin/dropbear';
const HOST_KEY = '/var/lib/webosbrew/sshd/dropbear_ed25519_host_key';

module.exports = function sshRecovery({ fs, run, log }) {
  let checking = false;
  return async function ensureSsh() {
    if (checking || !fs.existsSync(MARKER) || !fs.existsSync(DROPBEAR) || !fs.existsSync(HOST_KEY)) return;
    const tables = ['/proc/net/tcp', '/proc/net/tcp6'].flatMap(file => {
      try { return [fs.readFileSync(file, 'utf8')]; } catch (_) { return []; }
    });
    if (!tables.length || tables.some(table => table.split('\n').some(line => {
      const [, local, , state] = line.trim().split(/\s+/);
      return state === '0A' && local?.endsWith(':0016');
    }))) return;

    checking = true;
    try {
      await run(DROPBEAR, ['-r', HOST_KEY]);
      log('Restored the configured Homebrew SSH listener');
    } catch (error) {
      log('Homebrew SSH recovery:', error.message);
    } finally {
      checking = false;
    }
  };
};
