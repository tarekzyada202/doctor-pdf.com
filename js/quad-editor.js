/* Doctor PDF — border editor for a picture (2026-12-12, A-055).
   Full-screen: four corner dots + a handle in the middle of each side, a magnifier, rotate, "whole image".
   Same behaviour as the editor inside scan-to-pdf.html (A-045 / A-054). Needs /js/doc-scan.js.

   DpdfQuad.open({ canvas, quad, rot }) -> Promise
     null                                  cancelled
     { whole: true }                       the whole picture, not turned: use the original as it is
     { canvas, quad, rot, whole: false }   the cut (and straightened) picture; quad + rot reopen the editor where it was left */
(function () {
  'use strict';
  if (!window.DpdfScan || window.DpdfQuad) return;
  var S = window.DpdfScan, CAP_AREA = 16e6, CAP_SIDE = 6000;   /* phone browsers refuse bigger canvases */

  var TXT = {
    en: { title: 'Adjust the image borders', whole: 'Whole image', cancel: 'Cancel', rotate: 'Rotate', apply: 'Apply',
      found: 'The borders were found — move any dot or side that is off.', drag: 'Drag a corner dot, or the middle of a side, to the part you want to keep.',
      bad: 'The shape is crossed or bent inward — put each dot on its own corner.', small: 'The selected part is too small.',
      work: 'Cropping the image…', err: 'Could not crop this image. Try moving the dots.',
      dots: ['Top-left corner', 'Top-right corner', 'Bottom-right corner', 'Bottom-left corner'], sides: ['Top side', 'Right side', 'Bottom side', 'Left side'] },
    ar: { title: 'اضبط حدود الصورة', whole: 'الصورة كاملة', cancel: 'إلغاء', rotate: 'تدوير', apply: 'تطبيق',
      found: 'تم تحديد الحدود — حرّك أي نقطة أو ضلع في غير مكانه.', drag: 'اسحب نقطة من الأركان، أو العلامة في منتصف أي ضلع، لتحديد الجزء الذي تريده.',
      bad: 'الشكل متقاطع أو منحنٍ للداخل — ضع كل نقطة على ركنها.', small: 'الجزء المحدد صغير جداً.',
      work: 'جارٍ قص الصورة…', err: 'تعذّر قص هذه الصورة. جرّب تحريك النقاط.',
      dots: ['الركن العلوي الأيسر', 'الركن العلوي الأيمن', 'الركن السفلي الأيمن', 'الركن السفلي الأيسر'], sides: ['الضلع العلوي', 'الضلع الأيمن', 'الضلع السفلي', 'الضلع الأيسر'] }
  };
  function T() { return document.documentElement.lang === 'ar' ? TXT.ar : TXT.en; }

  var CSS = '.qe{position:fixed;top:0;right:0;bottom:0;left:0;z-index:1500;background:#0f0f12;color:#fff;display:none;flex-direction:column}.qe.open{display:flex}body.qe-open{overflow:hidden}' +
    '.qe-top{display:flex;align-items:center;gap:10px;padding:10px 16px 4px;min-height:48px}.qe-title{flex:1;font-size:15px;font-weight:700;line-height:1.4;color:#fff;margin:0}' +
    '.qe-whole{flex:none;min-height:36px;padding:0 14px;border-radius:18px;border:1px solid rgba(255,255,255,.3);background:transparent;color:#fff;font-size:13px;font-weight:600;cursor:pointer}' +
    '.qe-msg{padding:0 16px 8px;font-size:13px;line-height:1.5;color:#c7d2fe;min-height:28px}.qe-msg.bad{color:#fca5a5;font-weight:600}' +
    '.qe-stage{position:relative;flex:1;min-height:0;overflow:hidden;direction:ltr;touch-action:none;-webkit-user-select:none;user-select:none}' +
    '.qe-canvas{position:absolute;display:block;left:0;top:0}.qe-svg{position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;overflow:visible}' +
    '.qe-h{position:absolute;left:0;top:0;padding:0;border:0;background:transparent;touch-action:none;-webkit-tap-highlight-color:transparent}' +
    '.qe-h::after{content:"";position:absolute;box-sizing:border-box;border:3px solid #fff;background:rgba(99,102,241,.6);box-shadow:0 0 0 1px rgba(0,0,0,.4),0 2px 6px rgba(0,0,0,.45)}' +
    '.qe-h:focus{outline:none}.qe-h:focus-visible::after{box-shadow:0 0 0 4px #a5b4fc}.qe-h.active::after{background:#6366f1}' +
    '.qe-dot{width:48px;height:48px;margin:-24px 0 0 -24px;border-radius:50%;cursor:grab}.qe-dot.active{cursor:grabbing}.qe-dot::after{left:13px;top:13px;width:22px;height:22px;border-radius:50%}' +
    '.qe-side{width:44px;height:44px;margin:-22px 0 0 -22px;cursor:move}.qe-side::after{left:7px;top:16px;width:30px;height:12px;border-radius:6px}.qe-side.short{visibility:hidden}' +
    '.qe-loupe{position:absolute;top:12px;width:110px;height:110px;border-radius:50%;border:3px solid #fff;box-shadow:0 4px 18px rgba(0,0,0,.55);background:#000;display:none;pointer-events:none}' +
    '.qe-bar{display:flex;gap:10px;padding:12px 16px calc(12px + env(safe-area-inset-bottom,0px));background:#18181b}' +
    '.qe-btn{flex:1;min-height:50px;border-radius:10px;border:1px solid rgba(255,255,255,.25);background:transparent;color:#fff;font-size:15px;font-weight:600;cursor:pointer;padding:0 10px}' +
    '.qe-btn:hover:not(:disabled),.qe-whole:hover:not(:disabled){background:rgba(255,255,255,.1)}.qe-btn.primary{background:#4f46e5;border-color:#4f46e5;flex:1.4}.qe-btn.primary:hover:not(:disabled){background:#4338ca}' +
    '.qe-btn:disabled,.qe-whole:disabled{opacity:.45;cursor:default}.qe-btn:focus-visible,.qe-whole:focus-visible{outline:3px solid #a5b4fc;outline-offset:2px}';

  var ui = null, ed = null;

  function mk(tag, cls, parent) { var e = document.createElement(tag); if (cls) e.className = cls; if (tag === 'button') e.type = 'button'; if (parent) parent.appendChild(e); return e; }
  function svg(tag, attrs, parent) { var e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (var k in attrs) e.setAttribute(k, attrs[k]); parent.appendChild(e); return e; }
  function cp(q) { return q.map(function (p) { return { x: p.x, y: p.y }; }); }
  function wholeQuad(w, h) { return [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }]; }
  function isWhole() {
    var f = wholeQuad(ed.W, ed.H), e = 0.5 / ed.s;   /* half a screen pixel */
    return ed.quad.every(function (p, i) { return Math.abs(p.x - f[i].x) <= e && Math.abs(p.y - f[i].y) <= e; });
  }
  function free(c) { if (c) { c.width = 1; c.height = 1; } }

  function build() {
    mk('style', '', document.head).textContent = CSS;
    var u = ui = {};
    u.root = mk('div', 'qe', document.body); u.root.id = 'dpdfQuad';
    u.root.setAttribute('role', 'dialog'); u.root.setAttribute('aria-modal', 'true'); u.root.setAttribute('aria-labelledby', 'dpdfQuadTitle');
    var top = mk('div', 'qe-top', u.root);
    u.title = mk('div', 'qe-title', top); u.title.id = 'dpdfQuadTitle';
    u.whole = mk('button', 'qe-whole', top);
    u.msg = mk('div', 'qe-msg', u.root); u.msg.setAttribute('aria-live', 'polite');
    u.stage = mk('div', 'qe-stage', u.root);
    u.canvas = mk('canvas', 'qe-canvas', u.stage);
    var v = svg('svg', { 'class': 'qe-svg' }, u.stage);
    u.shade = svg('path', { fill: 'rgba(0,0,0,.5)', 'fill-rule': 'evenodd', d: '' }, v);
    u.poly = svg('polygon', { fill: 'none', stroke: '#818cf8', 'stroke-width': '2.5', 'stroke-linejoin': 'round', points: '' }, v);
    u.sides = []; u.dots = [];
    var i;
    for (i = 0; i < 4; i++) u.sides.push(handle('qe-side', 'side', i));
    for (i = 0; i < 4; i++) u.dots.push(handle('qe-dot', 'dot', i));
    u.loupe = mk('canvas', 'qe-loupe', u.stage); u.loupe.setAttribute('aria-hidden', 'true');
    var bar = mk('div', 'qe-bar', u.root);
    u.cancel = mk('button', 'qe-btn', bar); u.rotate = mk('button', 'qe-btn', bar); u.apply = mk('button', 'qe-btn primary', bar);
    u.cancel.onclick = function () { finish(null); };
    u.rotate.onclick = rotate; u.apply.onclick = apply;
    u.whole.onclick = function () { if (!ed || ed.busy) return; ed.quad = wholeQuad(ed.W, ed.H); say('drag'); render(); };
    u.root.addEventListener('keydown', keys);
    window.addEventListener('resize', function () { if (ed) layout(); });
  }

  function handle(cls, kind, i) {
    var h = mk('button', 'qe-h ' + cls, ui.stage);
    h.setAttribute(kind === 'dot' ? 'data-i' : 'data-e', i);
    h.addEventListener('pointerdown', function (e) {
      if (!ed || ed.busy || ed.drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
      e.preventDefault();
      ed.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, q: cp(ed.quad), h: h };
      try { h.setPointerCapture(e.pointerId); } catch (_) {}
      h.focus({ preventScroll: true });
      h.classList.add('active');
      loupe(kind, i);
    });
    h.addEventListener('pointermove', function (e) {
      if (!ed || !ed.drag || ed.drag.id !== e.pointerId || ed.drag.h !== h) return;
      e.preventDefault();
      move(kind, i, ed.drag.q, (e.clientX - ed.drag.x) / ed.s, (e.clientY - ed.drag.y) / ed.s);
      render(); loupe(kind, i);
    });
    var up = function (e) {
      if (!ed || !ed.drag || ed.drag.id !== e.pointerId || ed.drag.h !== h) return;
      ed.drag = null; h.classList.remove('active'); ui.loupe.style.display = 'none'; render();
    };
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (n) { h.addEventListener(n, up); });
    h.addEventListener('keydown', function (e) {
      var m = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!m || !ed || ed.busy) return;
      e.preventDefault();
      var st = Math.max(ed.W, ed.H) * (e.shiftKey ? 0.02 : 0.005);
      move(kind, i, cp(ed.quad), m[0] * st, m[1] * st); render();
    });
    return h;
  }

  /* dot: its own corner. side: both its corners together, straight across the side, stopping at the picture's edge. q = where the move started */
  function move(kind, i, q, dx, dy) {
    if (kind === 'dot') {
      ed.quad[i] = { x: Math.min(ed.W, Math.max(0, q[i].x + dx)), y: Math.min(ed.H, Math.max(0, q[i].y + dy)) };
      return;
    }
    var j = (i + 1) % 4, a = q[i], b = q[j], len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    var nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len, t = dx * nx + dy * ny, lo = -Infinity, hi = Infinity;
    [a, b].forEach(function (p) {
      [[p.x, nx, ed.W], [p.y, ny, ed.H]].forEach(function (c) {
        if (Math.abs(c[1]) < 1e-9) return;
        var t1 = -c[0] / c[1], t2 = (c[2] - c[0]) / c[1];
        lo = Math.max(lo, Math.min(t1, t2)); hi = Math.min(hi, Math.max(t1, t2));
      });
    });
    t = lo > hi ? 0 : Math.min(hi, Math.max(lo, t));
    ed.quad[i] = { x: a.x + nx * t, y: a.y + ny * t };
    ed.quad[j] = { x: b.x + nx * t, y: b.y + ny * t };
  }

  function say(key, bad) { ui.msg.textContent = key ? T()[key] : ''; ui.msg.classList.toggle('bad', !!bad); }
  function busy(on) { ed.busy = on; [ui.whole, ui.cancel, ui.rotate, ui.apply].forEach(function (b) { b.disabled = on; }); }
  function scr(p) { return { x: ed.ox + p.x * ed.s, y: ed.oy + p.y * ed.s }; }

  function layout() {
    var pad = 28, sw = ui.stage.clientWidth, sh = ui.stage.clientHeight, c = ui.canvas;
    ed.s = Math.max(0.01, Math.min((sw - 2 * pad) / ed.W, (sh - 2 * pad) / ed.H));
    ed.dw = ed.W * ed.s; ed.dh = ed.H * ed.s; ed.ox = (sw - ed.dw) / 2; ed.oy = (sh - ed.dh) / 2;
    var dpr = Math.min(2, window.devicePixelRatio || 1), k = Math.min(1, 2048 / Math.max(ed.dw * dpr, ed.dh * dpr));
    c.width = Math.max(1, Math.round(ed.dw * dpr * k)); c.height = Math.max(1, Math.round(ed.dh * dpr * k));
    var g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(ed.canvas, 0, 0, c.width, c.height);
    c.style.width = ed.dw + 'px'; c.style.height = ed.dh + 'px'; c.style.left = ed.ox + 'px'; c.style.top = ed.oy + 'px';
    render();
  }

  function render() {
    var pts = ed.quad.map(scr), ok = S.isConvex(ed.quad), f = function (p) { return p.x.toFixed(1) + ',' + p.y.toFixed(1); };
    ui.poly.setAttribute('points', pts.map(f).join(' '));
    ui.poly.setAttribute('stroke', ok ? '#818cf8' : '#ef4444');
    ui.poly.setAttribute('stroke-dasharray', ok ? '' : '7 5');
    ui.shade.setAttribute('d', 'M' + ed.ox + ',' + ed.oy + 'h' + ed.dw + 'v' + ed.dh + 'h' + (-ed.dw) + 'ZM' + pts.map(f).join('L') + 'Z');
    ui.dots.forEach(function (d, i) { d.style.transform = 'translate(' + pts[i].x.toFixed(1) + 'px,' + pts[i].y.toFixed(1) + 'px)'; });
    ui.sides.forEach(function (d, i) {
      var a = pts[i], b = pts[(i + 1) % 4], ang = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
      d.style.transform = 'translate(' + ((a.x + b.x) / 2).toFixed(1) + 'px,' + ((a.y + b.y) / 2).toFixed(1) + 'px) rotate(' + ang.toFixed(1) + 'deg)';
      d.classList.toggle('short', Math.hypot(b.x - a.x, b.y - a.y) < 96 && !(ed.drag && ed.drag.h === d));   /* no room between its dots */
    });
    if (ok && ui.msg.classList.contains('bad')) say('drag');
  }

  /* the magnifier: x2.5 of the screen view, in the top corner away from the finger */
  function loupe(kind, i) {
    var a = ed.quad[i], b = ed.quad[(i + 1) % 4], L = ui.loupe;
    var p = kind === 'dot' ? a : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, line = kind === 'dot' ? [ed.quad[(i + 3) % 4], a, b] : [a, b];
    var left = scr(p).x < ui.stage.clientWidth / 2;
    L.style.left = left ? 'auto' : '12px'; L.style.right = left ? '12px' : 'auto'; L.style.display = 'block';
    var dpr = Math.min(2, window.devicePixelRatio || 1), size = Math.round(110 * dpr);
    if (L.width !== size) { L.width = size; L.height = size; }
    var g = L.getContext('2d'), span = 110 / (2.5 * ed.s), sx = p.x - span / 2, sy = p.y - span / 2, k = size / span, c = size / 2;
    g.fillStyle = '#000'; g.fillRect(0, 0, size, size); g.imageSmoothingQuality = 'high';
    g.drawImage(ed.canvas, sx, sy, span, span, 0, 0, size, size);
    g.strokeStyle = S.isConvex(ed.quad) ? '#818cf8' : '#ef4444'; g.lineWidth = 2 * dpr; g.beginPath();
    line.forEach(function (q, n) { g[n ? 'lineTo' : 'moveTo']((q.x - sx) * k, (q.y - sy) * k); }); g.stroke();
    g.strokeStyle = '#fff'; g.lineWidth = 1.5 * dpr; g.beginPath();
    g.moveTo(c - 10 * dpr, c); g.lineTo(c + 10 * dpr, c); g.moveTo(c, c - 10 * dpr); g.lineTo(c, c + 10 * dpr); g.stroke();
  }

  function keys(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (ed && !ed.busy) finish(null); return; }
    if (e.key !== 'Tab') return;
    var list = Array.prototype.filter.call(ui.root.querySelectorAll('button'), function (b) { return !b.disabled && !b.classList.contains('short'); });
    if (!list.length) return;
    var at = list.indexOf(document.activeElement);
    if (e.shiftKey && at <= 0) { e.preventDefault(); list[list.length - 1].focus(); }
    else if (!e.shiftKey && at === list.length - 1) { e.preventDefault(); list[0].focus(); }
  }

  function turn() {
    var t = S.rotate90(ed.canvas); free(ed.canvas);
    ed.canvas = t; ed.W = t.width; ed.H = t.height;
  }
  function rotate() {
    if (!ed || ed.busy || ed.drag) return;
    ed.quad = S.rotateQuad(ed.quad, ed.W, ed.H);
    turn(); ed.rot = (ed.rot + 1) % 4; layout();
  }

  async function apply() {
    if (!ed || ed.busy || ed.drag) return;
    if (!S.isConvex(ed.quad)) { say('bad', true); return; }
    var whole = isWhole();
    if (whole && !ed.rot) { finish({ whole: true }); return; }
    var quad = S.orderQuad(ed.quad), size = S.outSize(quad, 1e9);
    if (Math.min(size.w, size.h) < 8) { say('small', true); return; }
    busy(true); say('work');
    try {
      var out;
      if (whole) { out = ed.canvas; ed.canvas = null; }
      else out = await S.warp(ed.canvas, quad, { maxSide: CAP_SIDE });
      finish({ canvas: out, quad: quad, rot: ed.rot, whole: false });
    } catch (e) { console.error(e); busy(false); say('err', true); }
  }

  function finish(result) {
    var d = ed; if (!d) return;
    ed = null;
    free(d.canvas); free(ui.canvas);
    ui.root.classList.remove('open'); document.body.classList.remove('qe-open'); ui.loupe.style.display = 'none';
    d.done(result);
  }

  function open(o) {
    if (ed) return Promise.resolve(null);
    if (!ui) build();
    var t = T(), src = o.canvas, k = Math.min(1, CAP_SIDE / Math.max(src.width, src.height), Math.sqrt(CAP_AREA / (src.width * src.height)));
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(src.width * k)); c.height = Math.max(1, Math.round(src.height * k));
    var g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);   /* see-through pictures: white, as on the PDF page */
    g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, c.width, c.height);
    ui.title.textContent = t.title; ui.whole.textContent = t.whole; ui.cancel.textContent = t.cancel; ui.rotate.textContent = t.rotate; ui.apply.textContent = t.apply;
    ui.dots.forEach(function (d, i) { d.setAttribute('aria-label', t.dots[i]); });
    ui.sides.forEach(function (d, i) { d.setAttribute('aria-label', t.sides[i]); });
    return new Promise(function (done) {
      ed = { canvas: c, W: c.width, H: c.height, rot: 0, quad: null, drag: null, busy: false, done: done };
      var found = false, det = null;
      if (o.quad) {
        for (; ed.rot < (o.rot || 0); ed.rot++) turn();
        ed.quad = cp(o.quad);
      } else {
        try { det = S.detect(c); } catch (e) { console.error(e); }
        found = !!(det && det.found);
        ed.quad = found ? cp(det.quad) : wholeQuad(ed.W, ed.H);
      }
      busy(false);
      ui.root.classList.add('open'); document.body.classList.add('qe-open');
      say(found ? 'found' : 'drag');
      layout();
      ui.dots[0].focus({ preventScroll: true });
    });
  }

  window.DpdfQuad = { open: open, state: function () { return ed && { quad: cp(ed.quad), W: ed.W, H: ed.H, rot: ed.rot, s: ed.s, ox: ed.ox, oy: ed.oy }; } };
})();
