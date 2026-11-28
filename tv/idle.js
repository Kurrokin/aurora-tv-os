'use strict';

// Empty foreground media replies occur during YouTube playback on the C4.
// Require both media queries to succeed before allowing Aurora's idle screen.
module.exports = function mediaIdle(media, pipelines) {
  if (!media || media.returnValue !== true || !Array.isArray(media.foregroundAppInfo)) return false;
  const idleMedia = new Set();
  if (media.foregroundAppInfo.some(function (item) {
    if (!item || item.playing) return true;
    const state = item.playState || '';
    if (/^(paused?|stop(?:ped)?|idle|ended|endOfStream)$/i.test(state)) {
      if (item.mediaId) idleMedia.add(item.mediaId);
      return false;
    }
    return !!(state || item.mediaId);
  })) return false;
  if (!Array.isArray(pipelines)) return false;
  return pipelines.every(function (item) {
    if (!item || !Array.isArray(item.resource)) return false;
    if (!item.resource.length) return true;
    if (item.type === 'media' && idleMedia.has(item.id)) return true;
    // An HDMI receiver can keep its resources behind the foreground app.
    return item.type === 'tv' && item.is_foreground === false && item.is_focus === false &&
      /^com\.webos\.app\.hdmi[1-4]$/.test(item.currentAppId) && item.resource.some(function (r) {
        return r && r.resource === 'HDMI_INPUT';
      });
  });
};
