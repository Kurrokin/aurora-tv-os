'use strict';
const Service = require('webos-service');
const handle = require('./watched')(__dirname);
const service = new Service('com.aurora.watched.service');
service.register('request', async function (message) {
  const input = message.payload || {};
  try {
    const [status, data] = await handle(input.action, input.params || {});
    message.respond({ returnValue: true, status, data });
  } catch (_) {
    message.respond({ returnValue: false, errorText: 'Watched request failed' });
  }
});
