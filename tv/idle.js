'use strict';

// Empty foreground media replies occur during YouTube playback on the C4.
// Require both media queries to succeed before allowing Aurora's idle screen.
const inactive = /^(pause[ds]?|stopp?(?:ed)?|idle|ended|endOfStream|suspended|closed|unloaded|ready)$/i;
const active = /^(play(?:ing)?|buffering|seeking|loading|preroll)$/i;
function playbackState(item) {
  return String(item.playState || item.playbackState || item.mediaState || item.pipelineState || item.state || '')
    .replace(/^playstate_/i, '');
}
function pipelineId(item) { return String(item.mediaId || item.id || ''); }

module.exports = function mediaIdle(media, pipelines, foreground) {
  if (!media || media.returnValue !== true || !Array.isArray(media.foregroundAppInfo) || !Array.isArray(pipelines)) return false;
  const idleMedia = new Set();
  if (media.foregroundAppInfo.some(function (item) {
    if (!item) return true;
    const state = playbackState(item);
    if (item.playing === true || active.test(state)) return true;
    if (item.playing === false || inactive.test(state)) {
      if (pipelineId(item)) idleMedia.add(pipelineId(item));
      return false;
    }
    const id = pipelineId(item);
    // Netflix can keep reporting "starting" after a media attempt stops.
    // A matching pipeline with an explicit idle state resolves that ambiguity.
    if (id && pipelines.some(p => p && pipelineId(p) === id && inactive.test(playbackState(p)))) return false;
    return !!(state || id);
  })) return false;
  return pipelines.every(function (item) {
    if (!item || !Array.isArray(item.resource)) return false;
    if (!item.resource.length) return true;
    const state = playbackState(item);
    if (item.playing === true || active.test(state)) return false;
    if (item.playing === false || inactive.test(state) || idleMedia.has(pipelineId(item))) return true;
    // Applications such as Netflix can keep a prepared pipeline while browsing.
    // Explicitly inactive or unrelated background pipelines do not mean playback.
    if (foreground && item.currentAppId && item.currentAppId !== foreground &&
        item.is_foreground === false && item.is_focus === false) return true;
    // An HDMI receiver can keep its resources behind the foreground app.
    return item.type === 'tv' && item.is_foreground === false && item.is_focus === false &&
      /^com\.webos\.app\.hdmi[1-4]$/.test(item.currentAppId) && item.resource.some(function (r) {
        return r && r.resource === 'HDMI_INPUT';
      });
  });
};
