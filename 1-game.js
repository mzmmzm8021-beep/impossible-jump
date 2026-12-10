(function () {
  'use strict';

  var canvas = document.getElementById('ij-canvas');
  var ctx = canvas.getContext('2d');
  var overlay = document.getElementById('ij-overlay');
  var elStageLabel = document.getElementById('ij-stage-label');
  var elScore = document.getElementById('ij-score');
  var elFocusWrap = document.getElementById('ij-focus');
  var elFocusFill = document.getElementById('ij-focus-fill');
  var elShield = document.getElementById('ij-shield');
  var elMute = document.getElementById('ij-mute');

  var W = 390, H = 600, DPR = 1;
  var G = { x0: 18, x1: 372, top: 70, bot: 430 };
  var RX = 34, RY = 46;
  var KB = { x0: 0, x1: 0, y0: 0, y1: 0 };
  var KEEPER_SPEED = 620;

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

  /* ---------------- audio ---------------- */
  var actx = null, noiseBuf = null, muted = false;
  try { muted = localStorage.getItem('ij-mute-v1') === '1'; } catch (e) {}
  function ac() {
    if (!actx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      actx = new AC();
      var n = Math.floor(actx.sampleRate * 0.4);
      noiseBuf = actx.createBuffer(1, n, actx.sampleRate);
      var d = noiseBuf.getChannelData(0);
      for (var i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    }
    if (actx.state === 'suspended') { actx.resume(); }
    return actx;
  }
  function tone(f1, f2, dur, type, vol, delay) {
    var c = ac(); if (!c) return;
    var t0 = c.currentTime + (delay || 0);
    var o = c.createOscillator(), g = c.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(f1, t0);
    if (f2 && f2 !== f1) o.frequency.exponentialRampToValueAtTime(Math.max(20, f2), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(c.destination);
    o.start(t0); o.stop(t0 + dur + 0.02);
  }
  function hit(dur, vol, freq) {
    var c = ac(); if (!c || !noiseBuf) return;
    var s = c.createBufferSource(); s.buffer = noiseBuf;
    var f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq || 900; f.Q.value = 0.8;
    var g = c.createGain(); var t0 = c.currentTime;
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    s.connect(f); f.connect(g); g.connect(c.destination);
    s.start(t0); s.stop(t0 + dur + 0.02);
  }
  function sfx(name) {
    if (muted) return;
    if (name === 'kick') { hit(0.08, 0.10, 1400); tone(180, 90, 0.09, 'sine', 0.06); }
    else if (name === 'save') { hit(0.13, 0.16, 700); tone(150, 70, 0.16, 'sine', 0.16); }
    else if (name === 'goal') { tone(120, 48, 0.45, 'sawtooth', 0.10); hit(0.3, 0.06, 300); }
    else if (name === 'shield') { tone(520, 1180, 0.3, 'sine', 0.10); tone(780, 1560, 0.35, 'sine', 0.05, 0.05); }
    else if (name === 'stage') { tone(440, 660, 0.18, 'sine', 0.09); tone(660, 880, 0.22, 'sine', 0.07, 0.12); }
    else if (name === 'fail') { tone(300, 140, 0.4, 'triangle', 0.09); }
  }

  /* ---------------- stages ---------------- */
  var ORD = ['الأولى', 'التانية', 'التالتة'];
  var STAGES = [
    { name: 'أكاديمية الأساطير', shots: 6, need: 4, dur: [1.70, 1.25], mult: 1,
      types: ['normal', 'normal', 'normal', 'normal', 'normal', 'normal'] },
    { name: 'معركة الكرات السحرية', shots: 7, need: 5, dur: [1.30, 0.95], mult: 2,
      types: ['normal', 'curve', 'normal', 'split', 'boost', 'curve', 'split'] },
    { name: 'نهائي أبطال الزمن', shots: 8, need: 6, dur: [1.00, 0.75], mult: 3,
      types: ['curve', 'boost', 'split', 'phantom', 'gravity', 'curve', 'boost', 'split'] }
  ];

  /* ---------------- state ---------------- */
  var S = {
    mode: 'menu',
    stage: 0,
    shotIdx: 0,
    saves: 0,
    score: 0,
    best: 0,
    focus: 0,
    shield: 0,
    t: 0,
    keeper: { x: 0, y: 0, tx: 0, ty: 0 },
    ball: null,
    gap: 0,
    particles: [],
    msg: null,
    netShake: 0,
    flash: 0,
    flashColor: '#ff5a5a',
    hint: 0,
    pointer: null
  };
  try { S.best = parseInt(localStorage.getItem('ij-best-v1') || '0', 10) || 0; } catch (e) {}

  /* ---------------- layout ---------------- */
  function layout() {
    var r = canvas.parentElement.getBoundingClientRect();
    W = Math.max(240, Math.round(r.width));
    H = Math.max(320, Math.round(r.height));
    DPR = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

    var pad = Math.round(W * 0.05);
    G.x0 = pad; G.x1 = W - pad;
    G.top = Math.round(H * 0.20);
    G.bot = Math.round(H * 0.70);
    RX = Math.round(Math.min(36, (G.x1 - G.x0) * 0.105));
    RY = Math.round(RX * 1.38);
    KB.x0 = G.x0 + RX * 0.55; KB.x1 = G.x1 - RX * 0.55;
    KB.y0 = G.top + RY * 0.72; KB.y1 = G.bot - RY * 0.35;
    S.keeper.x = clamp(S.keeper.x || W / 2, KB.x0, KB.x1);
    S.keeper.y = clamp(S.keeper.y || KB.y1, KB.y0, KB.y1);
    S.keeper.tx = S.keeper.x; S.keeper.ty = S.keeper.y;
  }

  /* ---------------- input ---------------- */
  function pointToTarget(px, py) {
    var top = H * 0.44, bottom = H * 0.97;
    var k = clamp((py - top) / (bottom - top), 0, 1);
    return {
      x: clamp(px, KB.x0, KB.x1),
      y: lerp(KB.y1, KB.y0, k)
    };
  }
  function onPointer(e) {
    if (e.pointerType === 'mouse' && e.buttons === 0 && e.type === 'pointermove') return;
    var r = canvas.getBoundingClientRect();
    var t = pointToTarget(e.clientX - r.left, e.clientY - r.top);
    S.keeper.tx = t.x; S.keeper.ty = t.y;
    S.pointer = true;
    if (e.cancelable) e.preventDefault();
  }
  canvas.addEventListener('pointerdown', function (e) {
    if (canvas.setPointerCapture) { try { canvas.setPointerCapture(e.pointerId); } catch (err) {} }
    onPointer(e);
  });
  canvas.addEventListener('pointermove', onPointer);
  canvas.addEventListener('pointerup', function () { S.pointer = false; });
  canvas.addEventListener('pointercancel', function () { S.pointer = false; });
  window.addEventListener('keydown', function (e) {
    var k = S.keeper;
    if (e.key === 'ArrowLeft') k.tx = clamp(k.tx - 24, KB.x0, KB.x1);
    else if (e.key === 'ArrowRight') k.tx = clamp(k.tx + 24, KB.x0, KB.x1);
    else if (e.key === 'ArrowUp') k.ty = clamp(k.ty - 20, KB.y0, KB.y1);
    else if (e.key === 'ArrowDown') k.ty = clamp(k.ty + 20, KB.y0, KB.y1);
  });

  /* ---------------- shots ---------------- */
  function spawnShot() {
    var st = STAGES[S.stage];
    var type = st.types[S.shotIdx % st.types.length];
    var target = {
      x: rand(KB.x0 + 4, KB.x1 - 4),
      y: rand(KB.y0 + 2, KB.y1 - 2)
    };
    var p0 = { x: W * 0.5 + rand(-W * 0.1, W * 0.1), y: H * 1.06 };
    var c = { x: (p0.x + target.x) / 2, y: (p0.y + target.y) / 2 - H * 0.16 };
    if (type === 'curve') c.x += (target.x < p0.x ? -1 : 1) * W * 0.34;
    if (type === 'gravity') c.y = target.y - H * 0.26;
    if (type === 'phantom') c.x += rand(-1, 1) * W * 0.16;
    var dur = lerp(st.dur[0], st.dur[1], S.shotIdx / Math.max(1, st.shots - 1));
    S.ball = {
      type: type, dur: dur, t: 0, done: false, splitAt: 0,
      balls: [{ p0: p0, c: c, p1: target, real: true, saved: false }],
      target: target
    };
    if (type === 'split') { S.ball.splitAt = 0.42; S.ball.pending = { x: rand(KB.x0 + 4, KB.x1 - 4), y: rand(KB.y0 + 2, KB.y1 - 2) }; }
    S.hint = (S.stage === 0 && S.shotIdx === 0) ? 1 : 0;
    if (BOT) { BOT.t = 0; var e = (1 - BOT.skill) * RX * 1.15; BOT.errX = rand(-e, e); BOT.errY = rand(-e, e); }
    sfx('kick');
    syncHud();
  }
  function projAt(b, p, tt) {
    var mt = 1 - tt;
    return {
      x: mt * mt * p.p0.x + 2 * mt * tt * p.c.x + tt * tt * p.p1.x,
      y: mt * mt * p.p0.y + 2 * mt * tt * p.c.y + tt * tt * p.p1.y
    };
  }
  function easeT(type, t) {
    if (type === 'boost') return t < 0.5 ? t * 0.62 : 0.31 + (t - 0.5) * 1.38;
    return t;
  }
  function ballRadius(tt) {
    return lerp(W * 0.082, W * 0.040, clamp(tt, 0, 1));
  }
  function resolveShot(saved) {
    var b = S.ball;
    if (!b || b.done) return;
    b.done = true;
    b.saved = saved;
    var st = STAGES[S.stage];
    if (saved) {
      S.saves++;
      var gain = 100 * st.mult;
      S.score += gain;
      S.focus = clamp(S.focus + 20, 0, 100);
      burst(b.target.x, b.target.y, '#8ef0d2', 16);
      S.msg = { text: 'تصدي!', color: '#8ef0d2', t: 0 };
      S.flash = 0.35; S.flashColor = '#73d3b6';
      sfx('save');
    } else {
      S.focus = clamp(S.focus - 8, 0, 100);
      burst(b.target.x, b.target.y, '#ff8a8a', 14);
      S.msg = { text: 'هدف', color: '#ff8a8a', t: 0 };
      S.netShake = 1; S.flash = 0.5; S.flashColor = '#ff5a5a';
      sfx('goal');
    }
    S.gap = 1.0;
    syncHud();
  }
  function nextShot() {
    var st = STAGES[S.stage];
    S.shotIdx++;
    if (S.shotIdx >= st.shots) {
      finishStage();
      return;
    }
    spawnShot();
  }
  function finishStage() {
    var st = STAGES[S.stage];
    var passed = S.saves >= st.need;
    S.mode = passed ? 'stageclear' : 'stagefail';
    S.ball = null;
    if (passed) { S.score += 150 * st.mult; sfx('stage'); } else { sfx('fail'); }
    if (S.score > S.best) {
      S.best = S.score;
      try { localStorage.setItem('ij-best-v1', String(S.best)); } catch (e) {}
    }
    syncHud();
    if (passed && S.stage === STAGES.length - 1) showChampion();
    else if (passed) showClear();
    else showFail();
  }

  /* ---------------- particles ---------------- */
  function burst(x, y, color, n) {
    for (var i = 0; i < n; i++) {
      var a = rand(0, Math.PI * 2), sp = rand(40, 190);
      S.particles.push({ x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40, life: rand(0.35, 0.8), max: 0.8, color: color, r: rand(1.5, 3.4) });
    }
  }

  /* ---------------- update ---------------- */
  function update(dt) {
    S.t += dt;
    if (S.shield > 0) S.shield = Math.max(0, S.shield - dt);
    if (S.netShake > 0) S.netShake = Math.max(0, S.netShake - dt * 1.8);
    if (S.flash > 0) S.flash = Math.max(0, S.flash - dt * 2.2);
    if (S.msg) { S.msg.t += dt; if (S.msg.t > 1.1) S.msg = null; }
    for (var i = S.particles.length - 1; i >= 0; i--) {
      var p = S.particles[i];
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 420 * dt; p.life -= dt;
      if (p.life <= 0) S.particles.splice(i, 1);
    }
    var k = S.keeper;
    var dx = k.tx - k.x, dy = k.ty - k.y, d = Math.sqrt(dx * dx + dy * dy);
    var step = KEEPER_SPEED * dt;
    if (d > step) { k.x += dx / d * step; k.y += dy / d * step; } else { k.x = k.tx; k.y = k.ty; }

    if (S.mode !== 'play' || !S.ball) return;
    var b = S.ball;
    if (b.done) { S.gap -= dt; if (S.gap <= 0) nextShot(); return; }

    var slow = S.shield > 0 ? 0.5 : 1;
    b.t += (dt / b.dur) * slow;
    if (b.splitAt && b.t >= b.splitAt && !b.splitDone) {
      b.splitDone = true;
      var cur = projAt(b, b.balls[0], easeT(b.type, b.splitAt));
      var durLeft = Math.max(0.2, (1 - b.splitAt));
      b.balls.push({
        p0: { x: cur.x, y: cur.y },
        c: { x: (cur.x + b.pending.x) / 2, y: (cur.y + b.pending.y) / 2 - H * 0.05 },
        p1: b.pending, real: false, saved: false, from: b.splitAt, span: durLeft
      });
      burst(cur.x, cur.y, '#ffe9a8', 10);
    }
    var reach = S.shield > 0 ? 1.42 : 1;
    for (var j = 0; j < b.balls.length; j++) {
      var pj = b.balls[j];
      var tt = easeT(b.type, b.t);
      if (pj.from) tt = clamp((b.t - pj.from) / pj.span, 0, 1);
      if (pj.saved || tt < 0.55) continue;
      var pos = projAt(b, pj, tt);
      var br = ballRadius(tt) * 0.75;
      var nx = (pos.x - k.x) / (RX * reach + br), ny = (pos.y - k.y) / (RY * reach + br);
      if (nx * nx + ny * ny <= 1.0) {
        pj.saved = true;
        burst(pos.x, pos.y, pj.real ? '#8ef0d2' : '#c9b98a', 12);
        if (pj.real) { resolveShot(true); return; }
      }
    }
    if (b.t >= 1) resolveShot(false);
  }

  /* ---------------- draw ---------------- */
  var crowd = null;
  function buildCrowd() {
    crowd = [];
    for (var i = 0; i < 170; i++) {
      crowd.push({ x: Math.random(), y: Math.random(), r: rand(1, 2.6), a: rand(0.06, 0.28) });
    }
  }
  function drawSky() {
    var g = ctx.createLinearGradient(0, 0, 0, H * 0.78);
    g.addColorStop(0, '#02090a');
    g.addColorStop(0.6, '#071b1a');
    g.addColorStop(1, '#0a2620');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    var sTop = H * 0.02, sBot = G.top * 0.66;
    var sg = ctx.createLinearGradient(0, sTop, 0, sBot);
    sg.addColorStop(0, '#061413');
    sg.addColorStop(1, '#0b2220');
    ctx.fillStyle = sg;
    ctx.fillRect(0, sTop, W, sBot - sTop);
    if (!crowd) buildCrowd();
    for (var c = 0; c < crowd.length; c++) {
      var q = crowd[c];
      ctx.fillStyle = 'rgba(168,220,206,' + q.a + ')';
      ctx.beginPath();
      ctx.arc(q.x * W, sTop + q.y * (sBot - sTop), q.r, 0, 6.284);
      ctx.fill();
    }
    for (var i = 0; i < 3; i++) {
      var x = W * (0.17 + i * 0.33), y = H * 0.026;
      var cone = ctx.createLinearGradient(x, y, x, G.bot);
      cone.addColorStop(0, 'rgba(196,255,238,0.10)');
      cone.addColorStop(1, 'rgba(196,255,238,0)');
      ctx.fillStyle = cone;
      ctx.beginPath();
      ctx.moveTo(x - 10, y);
      ctx.lineTo(x + 10, y);
      ctx.lineTo(x + W * 0.30, G.bot);
      ctx.lineTo(x - W * 0.30, G.bot);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(226,255,246,0.9)';
      ctx.fillRect(x - 13, y - 3, 26, 4);
    }
    ctx.fillStyle = '#04100f';
    ctx.fillRect(0, sBot - 2, W, Math.max(3, G.top * 0.10));
  }

  function drawPitch() {
    var top = G.bot, h = H - top;
    var g = ctx.createLinearGradient(0, top, 0, H);
    g.addColorStop(0, '#1b5c35');
    g.addColorStop(0.5, '#144f2c');
    g.addColorStop(1, '#0a2b1b');
    ctx.fillStyle = g;
    ctx.fillRect(0, top, W, h);
    var n = 6;
    for (var i = 0; i < n; i++) {
      if (i % 2) continue;
      var y0 = top + h * (i / n), y1 = top + h * ((i + 1) / n);
      ctx.fillStyle = 'rgba(255,255,255,0.035)';
      ctx.fillRect(0, y0, W, y1 - y0);
    }
    ctx.strokeStyle = 'rgba(246,255,250,0.7)';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(0, top); ctx.lineTo(W, top); ctx.stroke();
    ctx.strokeStyle = 'rgba(246,255,250,0.16)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(W / 2, H * 1.06, W * 0.66, h * 0.78, 0, Math.PI * 1.04, Math.PI * 1.96);
    ctx.stroke();
  }

  function drawGoal() {
    var shake = S.netShake > 0 ? Math.sin(S.t * 52) * 6 * S.netShake : 0;
    var ix = (G.x1 - G.x0) * 0.055, iy = (G.bot - G.top) * 0.11;
    var bx0 = G.x0 + ix, bx1 = G.x1 - ix, bTop = G.top + iy, bBot = G.bot - iy * 0.3;

    var bg = ctx.createLinearGradient(0, bTop, 0, bBot);
    bg.addColorStop(0, '#04120f');
    bg.addColorStop(1, '#071d18');
    ctx.fillStyle = bg;
    ctx.fillRect(bx0, bTop, bx1 - bx0, bBot - bTop);

    ctx.save();
    ctx.beginPath(); ctx.rect(bx0, bTop, bx1 - bx0, bBot - bTop); ctx.clip();
    ctx.strokeStyle = 'rgba(220,255,246,0.11)';
    ctx.lineWidth = 1;
    var step = Math.max(9, (bx1 - bx0) / 24);
    ctx.beginPath();
    for (var x = bx0; x <= bx1; x += step) { ctx.moveTo(x, bTop); ctx.lineTo(x, bBot); }
    for (var y = bTop; y <= bBot; y += step * 0.95) { ctx.moveTo(bx0, y); ctx.lineTo(bx1, y); }
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = 'rgba(220,255,246,0.085)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var i = 1; i < 6; i++) {
      var t = i / 6;
      var lx = lerp(G.x0, bx0, t), rx2 = lerp(G.x1, bx1, t);
      ctx.moveTo(lx, lerp(G.top, bTop, t)); ctx.lineTo(lx, lerp(G.bot, bBot, t));
      ctx.moveTo(rx2, lerp(G.top, bTop, t)); ctx.lineTo(rx2, lerp(G.bot, bBot, t));
    }
    for (var j = 1; j < 7; j++) {
      var u = j / 7;
      ctx.moveTo(lerp(G.x0, bx0, u), G.top);
      ctx.lineTo(lerp(G.x1, bx1, u), G.top);
    }
    ctx.stroke();

    ctx.strokeStyle = 'rgba(220,255,246,0.20)';
    ctx.beginPath();
    ctx.moveTo(bx0, bTop); ctx.lineTo(bx1, bTop);
    ctx.moveTo(bx0, bTop); ctx.lineTo(bx0, bBot);
    ctx.moveTo(bx1, bTop); ctx.lineTo(bx1, bBot);
    ctx.moveTo(bx0, bBot); ctx.lineTo(bx1, bBot);
    ctx.moveTo(G.x0, G.top); ctx.lineTo(bx0, bTop);
    ctx.moveTo(G.x1, G.top); ctx.lineTo(bx1, bTop);
    ctx.moveTo(G.x0, G.bot); ctx.lineTo(bx0, bBot);
    ctx.moveTo(G.x1, G.bot); ctx.lineTo(bx1, bBot);
    ctx.stroke();

    ctx.lineCap = 'round';
    ctx.strokeStyle = '#eefaf5';
    ctx.shadowColor = 'rgba(160,255,230,0.45)';
    ctx.shadowBlur = 14;
    ctx.lineWidth = Math.max(5, W * 0.019);
    ctx.beginPath();
    ctx.moveTo(G.x0, G.bot);
    ctx.lineTo(G.x0, G.top);
    ctx.lineTo(G.x1, G.top);
    ctx.lineTo(G.x1, G.bot);
    ctx.stroke();
    ctx.shadowBlur = 0;
    if (shake) {
      ctx.strokeStyle = 'rgba(255,120,120,' + (0.5 * S.netShake) + ')';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(bx0 + shake, bTop); ctx.lineTo(bx1 + shake, bBot);
      ctx.stroke();
    }
  }

  function drawKeeper() {
    var k = S.keeper;
    var shielded = S.shield > 0;
    ctx.fillStyle = 'rgba(0,0,0,0.30)';
    ctx.beginPath();
    ctx.ellipse(k.x, Math.min(G.bot - 1, k.y + RY * 0.95), RX * 0.8, RX * 0.18, 0, 0, 6.284);
    ctx.fill();
    if (shielded) {
      var rg = ctx.createRadialGradient(k.x, k.y, 4, k.x, k.y, RX * 2.2);
      rg.addColorStop(0, 'rgba(255,201,60,0.30)');
      rg.addColorStop(1, 'rgba(255,201,60,0)');
      ctx.fillStyle = rg;
      ctx.beginPath(); ctx.arc(k.x, k.y, RX * 2.2, 0, 6.284); ctx.fill();
    }
    var shoulderY = k.y - RY * 0.34;
    var hipY = k.y + RY * 0.30;
    var footY = Math.min(G.bot - 2, k.y + RY * 0.95);
    // legs
    ctx.strokeStyle = '#e9b98d';
    ctx.lineWidth = Math.max(6, RX * 0.26);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(k.x - RX * 0.24, hipY); ctx.lineTo(k.x - RX * 0.30, footY);
    ctx.moveTo(k.x + RX * 0.24, hipY); ctx.lineTo(k.x + RX * 0.30, footY);
    ctx.stroke();
    ctx.strokeStyle = '#0f1b28';
    ctx.lineWidth = Math.max(5, RX * 0.2);
    ctx.beginPath();
    ctx.moveTo(k.x - RX * 0.30, footY - RY * 0.28); ctx.lineTo(k.x - RX * 0.30, footY);
    ctx.moveTo(k.x + RX * 0.30, footY - RY * 0.28); ctx.lineTo(k.x + RX * 0.30, footY);
    ctx.stroke();
    // arms
    ctx.strokeStyle = '#f0c66a';
    ctx.lineWidth = Math.max(5, RX * 0.20);
    ctx.beginPath();
    ctx.moveTo(k.x - RX * 0.34, shoulderY);
    ctx.lineTo(k.x - RX * 0.72, k.y - RY * 0.16);
    ctx.moveTo(k.x + RX * 0.34, shoulderY);
    ctx.lineTo(k.x + RX * 0.72, k.y - RY * 0.16);
    ctx.stroke();
    // gloves
    var gr = RX * 0.27;
    ctx.fillStyle = '#ff9f43';
    ctx.beginPath(); ctx.arc(k.x - RX * 0.80, k.y - RY * 0.14, gr, 0, 6.284); ctx.fill();
    ctx.beginPath(); ctx.arc(k.x + RX * 0.80, k.y - RY * 0.14, gr, 0, 6.284); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.beginPath(); ctx.arc(k.x - RX * 0.80, k.y - RY * 0.14, gr * 0.42, 0, 6.284); ctx.fill();
    ctx.beginPath(); ctx.arc(k.x + RX * 0.80, k.y - RY * 0.14, gr * 0.42, 0, 6.284); ctx.fill();
    // torso
    var tg = ctx.createLinearGradient(0, shoulderY, 0, hipY);
    tg.addColorStop(0, '#ffe08a');
    tg.addColorStop(1, '#e8a52c');
    ctx.fillStyle = tg;
    ctx.beginPath();
    var tw = RX * 0.98, th = hipY - shoulderY + RY * 0.18;
    if (ctx.roundRect) ctx.roundRect(k.x - tw / 2, shoulderY, tw, th, RX * 0.26);
    else ctx.rect(k.x - tw / 2, shoulderY, tw, th);
    ctx.fill();
    // shorts
    ctx.fillStyle = '#0f1b28';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(k.x - tw / 2, hipY - RY * 0.06, tw, RY * 0.24, RX * 0.16);
    else ctx.rect(k.x - tw / 2, hipY - RY * 0.06, tw, RY * 0.24);
    ctx.fill();
    // head
    ctx.fillStyle = '#e9b98d';
    ctx.beginPath(); ctx.arc(k.x, k.y - RY * 0.62, RX * 0.30, 0, 6.284); ctx.fill();
    ctx.fillStyle = '#221a16';
    ctx.beginPath(); ctx.arc(k.x, k.y - RY * 0.68, RX * 0.30, Math.PI * 1.02, Math.PI * 1.98); ctx.fill();
  }

  function drawBall() {
    var b = S.ball;
    if (!b || b.done) return;
    for (var j = 0; j < b.balls.length; j++) {
      var p = b.balls[j];
      var tt = easeT(b.type, b.t);
      if (p.from) tt = clamp((b.t - p.from) / p.span, 0, 1);
      if (tt < 0.02) continue;
      var pos = projAt(b, p, tt);
      var r = ballRadius(tt);
      var alpha = 1;
      if (b.type === 'phantom' && tt > 0.35) alpha = 0.82 + Math.sin(S.t * 34) * 0.18;
      // shadow on the grass
      var sh = clamp(1 - tt, 0, 1);
      ctx.fillStyle = 'rgba(0,0,0,' + (0.22 * (1 - sh * 0.5)) + ')';
      ctx.beginPath();
      ctx.ellipse(pos.x, Math.min(G.bot + (1 - tt) * H * 0.22, H - 6), r * 1.15, r * 0.4, 0, 0, 6.284);
      ctx.fill();
      // trail
      if (tt > 0.3) {
        for (var g = 3; g >= 1; g--) {
          var ptt = Math.max(0, tt - g * 0.035);
          var pp = projAt(b, p, ptt);
          ctx.fillStyle = 'rgba(255,255,255,' + (0.10 / g) + ')';
          ctx.beginPath(); ctx.arc(pp.x, pp.y, ballRadius(ptt) * (1 - g * 0.06), 0, 6.284); ctx.fill();
        }
      }
      ctx.globalAlpha = alpha;
      var bg = ctx.createRadialGradient(pos.x - r * 0.35, pos.y - r * 0.4, r * 0.15, pos.x, pos.y, r);
      bg.addColorStop(0, '#ffffff');
      bg.addColorStop(0.75, '#f2f4f2');
      bg.addColorStop(1, '#c9d2cc');
      ctx.fillStyle = bg;
      ctx.beginPath(); ctx.arc(pos.x, pos.y, r, 0, 6.284); ctx.fill();
      ctx.fillStyle = '#1d2b26';
      ctx.beginPath(); ctx.arc(pos.x + r * 0.1, pos.y - r * 0.05, r * 0.3, 0, 6.284); ctx.fill();
      ctx.beginPath(); ctx.arc(pos.x - r * 0.45, pos.y + r * 0.4, r * 0.17, 0, 6.284); ctx.fill();
      ctx.beginPath(); ctx.arc(pos.x + r * 0.5, pos.y + r * 0.35, r * 0.14, 0, 6.284); ctx.fill();
      if (!p.real) { ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 1; ctx.stroke(); }
      ctx.globalAlpha = 1;
      if (S.hint && p.real && tt < 0.9) {
        ctx.setLineDash([4, 6]);
        ctx.strokeStyle = 'rgba(140,240,210,0.5)';
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(pos.x, pos.y); ctx.lineTo(p.p1.x, p.p1.y); ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = 'rgba(140,240,210,0.6)';
        ctx.beginPath(); ctx.arc(p.p1.x, p.p1.y, r * 1.4, 0, 6.284); ctx.stroke();
      }
    }
  }
  function drawFx() {
    for (var i = 0; i < S.particles.length; i++) {
      var p = S.particles[i];
      ctx.globalAlpha = Math.max(0, p.life / p.max);
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.284); ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (S.flash > 0) {
      var vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.2, W / 2, H / 2, Math.max(W, H) * 0.75);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(1, S.flashColor + Math.round(S.flash * 90).toString(16).padStart(2, '0'));
      ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
    }
    if (S.msg) {
      var a = 1 - Math.max(0, (S.msg.t - 0.55) / 0.55);
      ctx.globalAlpha = clamp(a, 0, 1);
      ctx.fillStyle = S.msg.color;
      ctx.font = '700 ' + Math.round(W * 0.085) + 'px system-ui, "Noto Kufi Arabic", Tahoma, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.direction = 'rtl';
      ctx.fillText(S.msg.text, W / 2, G.top * 0.62 - S.msg.t * 14);
      ctx.globalAlpha = 1;
    }
    if (S.shield > 0) {
      ctx.strokeStyle = 'rgba(255,201,60,' + (0.35 + 0.2 * Math.sin(S.t * 8)) + ')';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(W / 2, G.bot, W * 0.52, G.bot - G.top * 0.9, 0, Math.PI, Math.PI * 2);
      ctx.stroke();
    }
  }
  function draw() {
    ctx.clearRect(0, 0, W, H);
    drawSky();
    drawPitch();
    drawGoal();
    drawKeeper();
    drawBall();
    drawFx();
  }

  /* ---------------- hud ---------------- */
  function syncHud() {
    var st = STAGES[S.stage];
    if (S.mode === 'play' || S.mode === 'stageclear' || S.mode === 'stagefail') {
      elStageLabel.innerHTML = 'المرحلة ' + ORD[S.stage] + ' · <b>' + st.name + '</b><br>كورة ' +
        Math.min(S.shotIdx + 1, st.shots) + ' من ' + st.shots + ' · محتاج تنقذ ' + st.need;
    } else {
      elStageLabel.innerHTML = 'حارس أساطير المستطيل الأخضر';
    }
    elScore.textContent = String(S.score);
    var pct = Math.round(S.focus);
    elFocusFill.style.width = pct + '%';
    elFocusWrap.classList.toggle('ij-focus-full', pct >= 100);
    elShield.dataset.ready = pct >= 100 && S.mode === 'play' ? '1' : '0';
  }

  /* ---------------- overlays ---------------- */
  function setOverlay(html) {
    if (!html) { overlay.hidden = true; overlay.innerHTML = ''; return; }
    overlay.innerHTML = '<div class="ij-card">' + html + '</div>';
    overlay.hidden = false;
  }
  function showMenu() {
    S.mode = 'menu';
    setOverlay(
      '<div class="ij-kicker">حارس أساطير المستطيل الأخضر</div>' +
      '<h1>القفزة المستحيلة</h1>' +
      '<p>إيد واحدة بس. حرّك صباعك على الشاشة والحارس يمشي معاه، واسحب لفوق عشان يطير.</p>' +
      '<ul class="ij-list">' +
      '<li><b>الزاوية</b> هي مكان ما الكورة هتعدي. <b>التوقيت</b> هو اللي يخليك توصلها.</li>' +
      '<li>كل تصدي بيملا شريط التركيز. لما يكمل، دوس <b>الدرع الأسطوري</b> والمرمى يقفل شوية.</li>' +
      '<li>تلات مراحل: الأكاديمية، الكرات السحرية، ونهائي أبطال الزمن.</li>' +
      '</ul>' +
      '<button class="ij-go" data-act="start" type="button">ابدأ المباراة</button>' +
      (S.best > 0 ? '<div class="ij-note">أفضل نتيجة: ' + S.best + '</div>' : '')
    );
    syncHud();
  }
  function showIntro() {
    var st = STAGES[S.stage];
    S.mode = 'intro';
    setOverlay(
      '<div class="ij-kicker">المرحلة ' + ORD[S.stage] + '</div>' +
      '<h2>' + st.name + '</h2>' +
      '<p>' + st.shots + ' كور. محتاج تنقذ <b>' + st.need + '</b> عشان تعدي.</p>' +
      '<div class="ij-stat"><div><span>الكور</span><b>' + st.shots + '</b></div>' +
      '<div><span>المطلوب</span><b>' + st.need + '</b></div>' +
      '<div><span>نقاطك</span><b>' + S.score + '</b></div></div>' +
      '<button class="ij-go" data-act="play" type="button">يلا بينا</button>'
    );
    syncHud();
  }
  function showClear() {
    var st = STAGES[S.stage];
    setOverlay(
      '<div class="ij-kicker">عديت المرحلة ' + ORD[S.stage] + '</div>' +
      '<h2>' + st.name + '</h2>' +
      '<div class="ij-stat"><div><span>أنقذت</span><b>' + S.saves + ' من ' + st.shots + '</b></div>' +
      '<div><span>نقاطك</span><b>' + S.score + '</b></div></div>' +
      '<p>المرحلة الجاية: <b>' + STAGES[S.stage + 1].name + '</b></p>' +
      '<button class="ij-go" data-act="next" type="button">المرحلة الجاية</button>'
    );
    syncHud();
  }
  function showFail() {
    var st = STAGES[S.stage];
    setOverlay(
      '<div class="ij-kicker">المرحلة ' + ORD[S.stage] + '</div>' +
      '<h2>محتاجة تاني</h2>' +
      '<p>أنقذت <b>' + S.saves + '</b> من ' + st.shots + '، ومحتاج <b>' + st.need + '</b>.</p>' +
      '<div class="ij-stat"><div><span>نقاطك</span><b>' + S.score + '</b></div>' +
      '<div><span>أفضل نتيجة</span><b>' + S.best + '</b></div></div>' +
      '<button class="ij-go" data-act="retry" type="button">أعد المرحلة</button>' +
      '<button class="ij-go secondary" data-act="menu" type="button">من الأول</button>'
    );
    syncHud();
  }
  function showChampion() {
    setOverlay(
      '<div class="ij-kicker">خلصت التلات مراحل</div>' +
      '<h2>بقيت حارس أساطير المستطيل الأخضر</h2>' +
      '<div class="ij-stat"><div><span>نقاطك</span><b>' + S.score + '</b></div>' +
      '<div><span>أفضل نتيجة</span><b>' + S.best + '</b></div></div>' +
      '<p>جرّب تكسر رقمك، أو ارجع للمرحلة اللي وقعت فيها.</p>' +
      '<button class="ij-go" data-act="restart" type="button">العب تاني</button>'
    );
    syncHud();
  }
  function beginStage(i) {
    S.stage = i;
    S.shotIdx = 0;
    S.saves = 0;
    S.ball = null;
    S.gap = 0;
    S.focus = Math.min(S.focus, 100);
    if (i === 0) S.score = 0;
    showIntro();
  }
  function startPlay() {
    setOverlay(null);
    S.mode = 'play';
    S.keeper.x = W / 2; S.keeper.y = KB.y1;
    S.keeper.tx = S.keeper.x; S.keeper.ty = S.keeper.y;
    S.focus = 0;
    S.shotIdx = 0;
    S.saves = 0;
    S.ball = null;
    S.gap = 0.5;
    spawnShot();
    ac();
    syncHud();
  }
  overlay.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.getAttribute) return;
    var act = t.getAttribute('data-act');
    if (!act) return;
    ac();
    if (act === 'start') { S.score = 0; S.focus = 0; S.stage = 0; beginStage(0); }
    else if (act === 'play') startPlay();
    else if (act === 'next') beginStage(S.stage + 1);
    else if (act === 'retry') { S.score = Math.max(0, S.score); beginStage(S.stage); }
    else if (act === 'restart') { S.score = 0; S.focus = 0; beginStage(0); }
    else if (act === 'menu') showMenu();
  });
  elShield.addEventListener('click', function () {
    if (S.focus < 100 || S.mode !== 'play') return;
    S.focus = 0;
    S.shield = 4;
    S.flash = 0.4; S.flashColor = '#ffc93c';
    S.msg = { text: 'الدرع الأسطوري', color: '#ffc93c', t: 0 };
    sfx('shield');
    syncHud();
  });
  elMute.addEventListener('click', function () {
    muted = !muted;
    elMute.setAttribute('aria-pressed', muted ? 'true' : 'false');
    elMute.textContent = muted ? '🔇' : '🔊';
    try { localStorage.setItem('ij-mute-v1', muted ? '1' : '0'); } catch (e) {}
    if (!muted) sfx('stage');
  });


  /* ---------------- bot harness (testing only) ---------------- */
  var BOT = null;
  var BOTLOG = { stage: [0, 0, 0], retries: 0, done: false };
  function botReport() {
    var el = document.getElementById('ij-bot');
    if (!el) { el = document.createElement('div'); el.id = 'ij-bot'; el.style.display = 'none'; document.body.appendChild(el); }
    el.textContent = 'BOTRESULT s1=' + BOTLOG.stage[0] + ' s2=' + BOTLOG.stage[1] + ' s3=' + BOTLOG.stage[2] +
      ' retries=' + BOTLOG.retries + ' score=' + S.score + ' focus=' + Math.round(S.focus) +
      ' mode=' + S.mode + ' stage=' + S.stage;
    document.title = el.textContent;
  }
  function botTick(dt) {
    if (!BOT || BOT.wait) return;
    if (S.mode === 'intro') {
      BOT.wait = true;
      setTimeout(function () { BOT.wait = false; startPlay(); }, 40);
      return;
    }
    if (S.mode === 'stageclear') {
      BOTLOG.stage[S.stage] = S.saves;
      if (S.stage >= 2) { if (!BOTLOG.done) { BOTLOG.done = true; botReport(); } return; }
      BOT.wait = true;
      setTimeout(function () { BOT.wait = false; beginStage(S.stage + 1); }, 40);
      return;
    }
    if (S.mode === 'stagefail') {
      BOTLOG.retries++;
      if (BOTLOG.retries > 3) { BOTLOG.stage[S.stage] = S.saves; botReport(); BOT = null; return; }
      BOT.wait = true;
      setTimeout(function () { BOT.wait = false; beginStage(S.stage); }, 40);
      return;
    }
    if (S.mode !== 'play' || !S.ball || S.ball.done) return;
    var real = S.ball.balls[0];
    BOT.t += dt;
    var react = 0.08 + (1 - BOT.skill) * 0.55;
    if (BOT.t < react || S.ball.t < 0.42) return;
    S.keeper.tx = clamp(real.p1.x + BOT.errX, KB.x0, KB.x1);
    S.keeper.ty = clamp(real.p1.y + BOT.errY, KB.y0, KB.y1);
  }
  /* ---------------- loop ---------------- */
  var last = 0;
  function frame(ts) {
    if (!last) last = ts;
    var dt = Math.min(0.05, (ts - last) / 1000);
    last = ts;
    var active = !overlay.hidden;
    if (BOT) botTick(dt);
    if (!active && !document.hidden) update(dt);
    else S.t += dt * 0.4;
    draw();
    if (S.mode === 'play') {
      var pct = Math.round(S.focus);
      if (elFocusFill.dataset.pct !== String(pct)) {
        elFocusFill.dataset.pct = String(pct);
        syncHud();
      }
    }
    requestAnimationFrame(frame);
  }

  function boot() {
    elMute.setAttribute('aria-pressed', muted ? 'true' : 'false');
    elMute.textContent = muted ? '🔇' : '🔊';
    layout();
    showMenu();
    requestAnimationFrame(frame);
    window.addEventListener('resize', function () { layout(); draw(); });
    window.addEventListener('orientationchange', function () { setTimeout(function () { layout(); draw(); }, 120); });
    var q = location.search || '';
    if (q.indexOf('auto=play') >= 0) {
      setTimeout(function () { beginStage(0); startPlay(); }, 60);
    } else if (q.indexOf('auto=stage2') >= 0) {
      setTimeout(function () { S.score = 900; beginStage(1); startPlay(); }, 60);
    } else if (q.indexOf('bot=') >= 0) {
      BOT = { skill: clamp(parseFloat(q.split('bot=')[1]) || 0.8, 0, 1), t: 0, errX: 0, errY: 0, wait: false };
      setTimeout(function () { beginStage(0); startPlay(); }, 40);
    } else if (q.indexOf('auto=shield') >= 0) {
      setTimeout(function () { beginStage(0); startPlay(); S.focus = 100; S.shield = 4; syncHud(); }, 60);
    }
  }
  boot();
})();
