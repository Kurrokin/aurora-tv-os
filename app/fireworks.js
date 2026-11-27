/* Aurora fireworks screensaver. Speeds: calm | slow (default: one at a time) | normal | lively. */
(function () {
  'use strict';
  var W = 1920, H = 1080;
  var canvas, ctx, raf = 0, running = false, last = 0, nextLaunch = 0, quiet = true;
  var rockets = [], sparks = [];
  var HUES = [0, 30, 50, 120, 190, 220, 280, 320];
  /* time: how fast everything moves; gap: ms between launches. solo: one firework at a time (the next rocket goes up only
     after the last sparks of the previous one have gone out, then waits `gap`); pair: chance of a second rocket */
  var SPEEDS = {
    calm:   { time: 0.45, gap: [1300, 2400], solo: true, label: 'Calm, one at a time' },
    slow:   { time: 0.62, gap: [600, 1400],  solo: true, label: 'One at a time' },
    normal: { time: 1.00, gap: [500, 1300],  pair: 0.20, label: 'Normal' },
    lively: { time: 1.15, gap: [280, 850],   pair: 0.40, label: 'Lively' }
  };
  var speed = SPEEDS.slow;
  var sprites = {};             // a soft glowing dot per colour, drawn once: far cheaper than a path + colour string per spark

  function rnd(a, b) { return a + Math.random() * (b - a); }
  function sprite(hue) {
    if (sprites[hue]) return sprites[hue];
    var c = document.createElement('canvas'); c.width = c.height = 32;
    var g = c.getContext('2d'), grd = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    grd.addColorStop(0, 'hsla(' + hue + ',100%,92%,1)');
    grd.addColorStop(0.25, 'hsla(' + hue + ',100%,70%,0.9)');
    grd.addColorStop(1, 'hsla(' + hue + ',100%,50%,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 32, 32);
    return (sprites[hue] = c);
  }

  // Bursts between about a quarter and 60 % of the way up the screen (the rocket bursts at the top of its climb)
  function launch() {
    rockets.push({ x: rnd(W * 0.2, W * 0.8), y: H + 10, vx: rnd(-30, 30), vy: rnd(-830, -640),
      hue: HUES[(Math.random() * HUES.length) | 0], t: 0 });
  }
  // Smaller bursts than before: fewer, slower, smaller sparks (about a third of the old size on screen)
  function burst(r) {
    var n = 56 + ((Math.random() * 34) | 0), ring = Math.random() < 0.3, h2 = HUES[(Math.random() * HUES.length) | 0];
    for (var i = 0; i < n; i++) {
      var a = (i / n) * Math.PI * 2 + rnd(-0.05, 0.05);
      var sp = ring ? 190 : rnd(40, 225);
      sparks.push({ x: r.x, y: r.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rnd(1.1, 1.8), age: 0,
        hue: Math.random() < 0.25 ? h2 : r.hue, size: rnd(3, 5), twinkle: Math.random() < 0.3 });
    }
  }

  function frame(ts) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    var real = Math.min(0.05, (ts - last) / 1000 || 0.016); last = ts;
    var dt = real * speed.time, drag = Math.pow(0.985, speed.time);

    // trails: fade the previous frame; slower motion fades slower so trails keep their length
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(0,0,0,' + (0.18 * Math.pow(speed.time, 0.8)).toFixed(3) + ')';
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';

    if (speed.solo) {
      // one at a time: when the sky is empty, wait the gap, then send up the next rocket
      var empty = !rockets.length && !sparks.length;
      if (empty && !quiet) { quiet = true; nextLaunch = ts + rnd(speed.gap[0], speed.gap[1]); }
      if (empty && ts > nextLaunch) { launch(); quiet = false; }
    } else if (ts > nextLaunch) {
      launch(); if (Math.random() < speed.pair) launch();
      nextLaunch = ts + rnd(speed.gap[0], speed.gap[1]);
    }

    for (var i = rockets.length - 1; i >= 0; i--) {
      var r = rockets[i];
      r.t += dt; r.vy += 420 * dt; r.x += r.vx * dt; r.y += r.vy * dt;
      ctx.globalAlpha = 0.9;
      ctx.drawImage(sprite(r.hue), r.x - 4, r.y - 7, 8, 14);
      if (r.vy > -60 || r.t > 2.2) { burst(r); rockets.splice(i, 1); }
    }
    for (var j = sparks.length - 1; j >= 0; j--) {
      var s = sparks[j];
      s.age += dt;
      if (s.age > s.life) { sparks.splice(j, 1); continue; }
      s.vx *= drag; s.vy = s.vy * drag + 95 * dt;
      s.x += s.vx * dt; s.y += s.vy * dt;
      if (s.twinkle && Math.random() < 0.3) continue;
      var k = 1 - s.age / s.life, d = s.size * (0.6 + k * 0.6);
      ctx.globalAlpha = k;
      ctx.drawImage(sprite(s.hue), s.x - d, s.y - d, d * 2, d * 2);
    }
    ctx.globalAlpha = 1;
  }

  window.Fireworks = {
    SPEEDS: SPEEDS,
    setSpeed: function (name) { speed = SPEEDS[name] || SPEEDS.slow; },
    start: function (name) {
      if (name) this.setSpeed(name);
      canvas = canvas || document.getElementById('fw');
      ctx = ctx || canvas.getContext('2d');
      canvas.width = W; canvas.height = H;
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
      rockets = []; sparks = []; nextLaunch = 0; quiet = true;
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
