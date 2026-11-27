'use strict';

// Empty foreground media replies occur during YouTube playback on the C4.
// Require both media queries to succeed before allowing Aurora's idle screen.
module.exports = function mediaIdle(media, pipelines) {
  if (!media || media.returnValue !== true || !Array.isArray(media.foregroundAppInfo)) return false;
  if (media.foregroundAppInfo.some(function (item) {
    return item.playing || /^(playing|buffering|loading|paused)$/i.test(item.playState || '');
  })) return false;
  if (!Array.isArray(pipelines)) return false;
  return pipelines.every(function (item) {
    return item && Array.isArray(item.resource) && item.resource.length === 0;
  });
};
