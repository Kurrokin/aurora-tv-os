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
