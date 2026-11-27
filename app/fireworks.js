/* Aurora fireworks screensaver (fallback when LG's screensaver app can't be launched). */
(function () {
  'use strict';
  var W = 1920, H = 1080;
  var canvas, ctx, raf = 0, running = false, last = 0, nextLaunch = 0;
  var rockets = [], sparks = [];
  var HUES = [0, 30, 50, 120, 190, 220, 280, 320];

  function rnd(a, b) { return a + Math.random() * (b - a); }

  function launch() {
    var x = rnd(W * 0.15, W * 0.85);
    rockets.push({ x: x, y: H + 10, vx: rnd(-40, 40), vy: rnd(-980, -760), hue: HUES[(Math.random() * HUES.length) | 0], t: 0 });
  }
  function burst(r) {
    var n = 90 + ((Math.random() * 60) | 0), ring = Math.random() < 0.3, h2 = HUES[(Math.random() * HUES.length) | 0];
    for (var i = 0; i < n; i++) {
      var a = (i / n) * Math.PI * 2 + rnd(-0.04, 0.04);
      var sp = ring ? 330 : rnd(60, 380);
      sparks.push({
        x: r.x, y: r.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: rnd(1.3, 2.2), age: 0, hue: Math.random() < 0.25 ? h2 : r.hue, size: rnd(1.6, 2.8),
        twinkle: Math.random() < 0.3
      });
    }
  }

  function frame(ts) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    var dt = Math.min(0.05, (ts - last) / 1000 || 0.016); last = ts;

    // trails: fade previous frame instead of clearing
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';

    if (ts > nextLaunch) { launch(); if (Math.random() < 0.35) launch(); nextLaunch = ts + rnd(450, 1300); }

    for (var i = rockets.length - 1; i >= 0; i--) {
      var r = rockets[i];
      r.t += dt; r.vy += 420 * dt; r.x += r.vx * dt; r.y += r.vy * dt;
      ctx.fillStyle = 'hsla(' + r.hue + ',100%,80%,0.9)';
      ctx.fillRect(r.x - 1.5, r.y - 6, 3, 10);
      if (r.vy > -60 || r.t > 2.2) { burst(r); rockets.splice(i, 1); }
    }
    for (var j = sparks.length - 1; j >= 0; j--) {
      var s = sparks[j];
      s.age += dt;
      if (s.age > s.life) { sparks.splice(j, 1); continue; }
      s.vx *= 0.985; s.vy = s.vy * 0.985 + 110 * dt;
      s.x += s.vx * dt; s.y += s.vy * dt;
      var k = 1 - s.age / s.life;
      if (s.twinkle && Math.random() < 0.3) continue;
      ctx.fillStyle = 'hsla(' + s.hue + ',100%,' + (55 + 30 * k) + '%,' + k + ')';
      ctx.beginPath(); ctx.arc(s.x, s.y, s.size * (0.6 + k * 0.6), 0, 6.283); ctx.fill();
    }
  }

  window.Fireworks = {
    start: function () {
      canvas = canvas || document.getElementById('fw');
      ctx = ctx || canvas.getContext('2d');
      canvas.width = W; canvas.height = H;
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
      rockets = []; sparks = []; nextLaunch = 0;
      canvas.classList.remove('hidden');
      if (!running) { running = true; last = performance.now(); raf = requestAnimationFrame(frame); }
    },
    stop: function () {
      running = false; cancelAnimationFrame(raf);
      if (canvas) canvas.classList.add('hidden');
    },
    get running() { return running; }
  };
})();
