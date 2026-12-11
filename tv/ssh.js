'use strict';
const net = require('node:net');

const MARKER = '/var/luna/preferences/webosbrew_sshd_enabled';
const DROPBEAR = '/media/developer/apps/usr/palm/services/org.webosbrew.hbchannel.service/bin/dropbear';
const HOST_KEY = '/var/lib/webosbrew/sshd/dropbear_ed25519_host_key';

function banner(host) {
  return new Promise(resolve => {
    const socket = net.createConnection({ host, port: 22 });
    let text = '', settled = false;
    const done = ok => { if (settled) return; settled = true; socket.destroy(); resolve(ok); };
    socket.setTimeout(1800, () => done(false));
    socket.on('error', () => done(false));
    socket.on('close', () => done(false));
    socket.on('data', chunk => {
      text += chunk.toString('ascii');
      if (/(?:^|\n)SSH-2\.0-/.test(text)) done(true);
      else if (text.length > 2048) done(false);
    });
  });
}

module.exports = function sshRecovery({ fs, run, log, probe = async () => await banner('127.0.0.1') || await banner('::1'),
  kill = (pid, signal) => process.kill(pid, signal) }) {
  let checking = false, failures = 0;
  return async function ensureSsh() {
    if (checking || !fs.existsSync(MARKER) || !fs.existsSync(DROPBEAR) || !fs.existsSync(HOST_KEY)) return;
    const tables = ['/proc/net/tcp', '/proc/net/tcp6'].flatMap(file => {
      try { return [fs.readFileSync(file, 'utf8')]; } catch (_) { return []; }
    });
    if (!tables.length) return;
    const listeners = tables.flatMap(table => table.split('\n').filter(line => {
      const [, local, , state] = line.trim().split(/\s+/);
      return state === '0A' && local?.endsWith(':0016');
    }).map(line => line.trim().split(/\s+/)[9]));
    checking = true;
    try {
      if (listeners.length) {
        if (await probe()) { failures = 0; return; }
        if (++failures < 3) return;
        // A listening socket can outlive a responsive SSH service. Restart only the
        // configured Homebrew parent that owns it, retaining active session children.
        const owners = fs.readdirSync('/proc').filter(pid => /^\d+$/.test(pid)).filter(pid => {
          try {
            if (fs.readlinkSync('/proc/' + pid + '/exe').replace(/ \(deleted\)$/, '') !== DROPBEAR) return false;
            return fs.readdirSync('/proc/' + pid + '/fd').some(fd => {
              try { return listeners.some(inode => fs.readlinkSync('/proc/' + pid + '/fd/' + fd) === 'socket:[' + inode + ']'); }
              catch (_) { return false; }
            });
          } catch (_) { return false; }
        });
        if (owners.length !== 1) { log('SSH listener did not answer; owner is not the configured Homebrew parent'); return; }
        if (!fs.existsSync(MARKER)) return;
        kill(Number(owners[0]), 'SIGTERM');
        log('Restarting unresponsive Homebrew SSH listener after three failed banner checks');
      }
      if (!fs.existsSync(MARKER)) return;
      await run(DROPBEAR, ['-r', HOST_KEY]);
      failures = 0;
      log('Restored the configured Homebrew SSH listener');
    } catch (error) {
      log('Homebrew SSH recovery:', error.message);
    } finally {
      checking = false;
    }
  };
};
module.exports.banner = banner;
