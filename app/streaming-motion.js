/* Scroll the streaming surfaces without showing webOS's native scroll indicators. */
(function () {
  'use strict';
  var A = window.Aurora;

  A.streamMotion = function (viewport) {
    var tracks = new Map(), moving = new Set(), frame = 0, last = 0, lastWheel = null, pendingFocus = null;
    var reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

    function track(surface) {
      if (!tracks.has(surface)) {
        var horizontal = surface !== viewport;
        var key = horizontal ? 'scrollLeft' : 'scrollTop';
        tracks.set(surface, { surface: surface, horizontal: horizontal, key: key, position: surface[key],
          target: surface[key], delta: 0, speed: 48 });
      }
      return tracks.get(surface);
    }
    function extent(t) {
      var surface = t.surface;
      return t.horizontal ? surface.scrollWidth - surface.clientWidth : surface.scrollHeight - surface.clientHeight;
    }
    function clamp(value, max) { return Math.max(0, Math.min(value, max)); }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(animate);
    }
    function start(t) { moving.add(t); schedule(); }
    function stop() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0; last = 0; pendingFocus = null;
      moving.forEach(function (t) {
        t.position = t.target = t.surface[t.key]; t.delta = 0;
      });
      moving.clear();
    }
    function animate(now) {
      if (!viewport.isConnected || !A.topLayer() || !A.topLayer().el.contains(viewport)) { stop(); return; }
      var focus = pendingFocus;
      pendingFocus = null;
      if (focus && viewport.contains(focus)) {
        var box = focus.getBoundingClientRect(), rail = focus.closest('.watchedRail');
        if (rail) reveal(rail, box, 18);
        reveal(viewport, focus.closest('.watchedFeature') ? null : box, 28);
      }
      var elapsed = last ? Math.min(40, now - last) : 16;
      last = now;
      moving.forEach(function (t) {
        if (t.delta) {
          t.target = clamp(t.target + t.delta, extent(t));
          t.delta = 0;
        }
      });
      moving.forEach(function (t) {
        var step = 1 - Math.exp(-elapsed / t.speed);
        var finish = reduced.matches || Math.abs(t.target - t.position) < 1.5;
        t.position = finish ? t.target : t.position + (t.target - t.position) * step;
        t.surface[t.key] = Math.round(t.position);
        if (finish) moving.delete(t);
      });
      frame = 0;
      if (moving.size) schedule();
      else last = 0;
    }

    viewport.addEventListener('wheel', function (event) {
      var rail = event.target.closest('.watchedRail');
      var sideways = rail && (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY));
      var surface = sideways ? rail : viewport;
      var delta = sideways ? event.deltaX || event.deltaY : event.deltaY;
      if (!delta) return;
      event.preventDefault();
      var t = track(surface);
      if (lastWheel !== surface || (moving.has(t) && t.speed !== 66)) stop();
      pendingFocus = null;
      if (!moving.has(t)) t.target = t.position = surface[t.key];
      var scale = event.deltaMode === 1 ? 34 : event.deltaMode === 2 ?
        (sideways ? surface.clientWidth : surface.clientHeight) : 1;
      t.delta += delta * scale;
      t.speed = 66;
      lastWheel = surface;
      start(t);
    }, { passive: false });

    function reveal(surface, box, padding) {
      var t = track(surface);
      var offset = surface[t.key], active = moving.has(t), at = active ? t.target : offset;
      var target = 0;
      if (box) {
        var edges = surface.getBoundingClientRect();
        var startPos = offset + (t.horizontal ? box.left - edges.left : box.top - edges.top);
        var endPos = offset + (t.horizontal ? box.right - edges.left : box.bottom - edges.top);
        var size = t.horizontal ? surface.clientWidth : surface.clientHeight;
        target = at;
        if (endPos - startPos > size - padding * 2 || startPos < at + padding) target = startPos - padding;
        else if (endPos > at + size - padding) target = endPos - size + padding;
      }
      target = clamp(target, extent(t));
      if ((active && Math.abs(target - t.target) < 1 && !t.delta) || (!active && Math.abs(target - offset) < 1)) return;
      if (!active) t.position = offset;
      t.target = target; t.delta = 0; t.speed = 48;
      start(t);
    }

    return {
      focus: function (node) {
        if (!viewport.contains(node)) return;
        pendingFocus = node;
        schedule();
      },
      wheelSurface: function () {
        if (!lastWheel) return null;
        var surface = lastWheel;
        lastWheel = null;
        stop();
        return surface;
      },
      stop: stop
    };
  };
})();
