'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const sshRecovery = require('../tv/ssh');

test('restores the configured SSH listener without restarting an existing listener', async () => {
  let enabled = false, tcp6 = '', calls = 0;
  const recover = sshRecovery({
    fs: {
      existsSync: file => !file.endsWith('webosbrew_sshd_enabled') || enabled,
      readFileSync: file => file.endsWith('tcp6') ? tcp6 : '0: 00000000:0016 00000000:0000 01'
    },
    async run(command, args) {
      assert.match(command, /org\.webosbrew\.hbchannel\.service\/bin\/dropbear$/);
      assert.deepEqual(args, ['-r', '/var/lib/webosbrew/sshd/dropbear_ed25519_host_key']);
      calls++;
    },
    probe: async () => true,
    log() {}
  });
  await recover();
  assert.equal(calls, 0);
  enabled = true;
  tcp6 = '0: 00000000000000000000000000000000:0016 00000000000000000000000000000000:0000 0A';
  await recover();
  assert.equal(calls, 0);
  tcp6 = '';
  await Promise.all([recover(), recover()]);
  assert.equal(calls, 1);
});

test('recovers a hung SSH parent while preserving session children and other SSH servers', async () => {
  let calls = 0;
  const killed = [];
  const recover = sshRecovery({
    fs: {
      existsSync: () => true,
      readFileSync: file => file.endsWith('tcp6') ? '' : '0: 00000000:0016 00000000:0000 0A 0 0 0 0 0 123',
      readdirSync: file => file === '/proc' ? ['25', '26', '27'] : ['3'],
      readlinkSync: file => file.endsWith('/exe') ? file.includes('/27/') ? '/usr/sbin/sshd' :
        '/media/developer/apps/usr/palm/services/org.webosbrew.hbchannel.service/bin/dropbear' :
        file.includes('/25/') ? 'socket:[123]' : 'socket:[456]'
    },
    probe: async () => false,
    kill: (pid, signal) => killed.push([pid, signal]),
    run: async () => { calls++; }, log() {}
  });
  await recover(); await recover();
  assert.equal(calls, 0);
  await recover();
  assert.deepEqual(killed, [[25, 'SIGTERM']]);
  assert.equal(calls, 1);
});
