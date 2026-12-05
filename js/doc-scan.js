/* doc-scan.js — Doctor PDF document scanner engine (A-045, 2026-12-05). Our own code, no library, no network.
   window.DpdfScan:
     detect(canvas)              -> {quad:[{x,y} TL,TR,BR,BL], found, score, ms}   (finds the paper's 4 corners)
     defaultQuad(w, h)           -> the dots 5% inside the photo's corners
     isConvex(quad)              -> true for a proper 4-corner shape (not crossed, not dented)
     outSize(quad, maxSide)      -> {w, h} of the straightened page (longest side <= maxSide, default 3508 = A4 at 300 dpi)
     warp(canvas, quad, {maxSide}) -> Promise<canvas>   the paper, straightened (perspective correction, bilinear)
     rotate90(canvas)            -> canvas turned a quarter clockwise;  rotateQuad(quad, w, h) moves the dots with it
     filter(canvas, mode)        -> 'original' | 'gray' | 'bw' (bw: the light behind the page is evened out first, so shadows go white)
   Detection works on a copy no longer than 400 px. Shapes come two ways: (1) a bright-paper region at a few thresholds
   and the region closed in by edges, each outline fitted with 4 straight sides; (2) straight lines found with a Hough
   transform, every top / bottom / left / right line and the photo's own border tried as a 4-sided shape (the classic
   scanner pipeline: Dropbox 2016, "Fast and Accurate Document Detection for Scanning"; arXiv 2106.09987). Every shape is
   scored by what the photo shows along its sides (a sharp step across the side with paper on one side); a side on the
   photo's border means the page goes on past the photo. A shape needs at least 2 real sides that hold, else the dots go
   5% inside the corners and the person places them. Checked by ملفات اختبار/claude-tools/scan-check.html (night shift). */
(function () {
  'use strict';
  var MAX_SIDE = 3508, DETECT_SIDE = 400, INSET = 0.05, MIN_AREA = 0.15;

  function canvasOf(w, h) { var c = document.createElement('canvas'); c.width = Math.max(1, w); c.height = Math.max(1, h); return c; }
  function P(x, y) { return { x: x, y: y }; }
  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function cross(o, a, b) { return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x); }
  function area(q) { var s = 0; for (var i = 0; i < q.length; i++) { var a = q[i], b = q[(i + 1) % q.length]; s += a.x * b.y - b.x * a.y; } return Math.abs(s) / 2; }

  function defaultQuad(w, h) {
    var dx = Math.round(w * INSET), dy = Math.round(h * INSET);
    return [P(dx, dy), P(w - dx, dy), P(w - dx, h - dy), P(dx, h - dy)];
  }

  function isConvex(q) {
    if (!q || q.length !== 4) return false;
    var sign = 0;
    for (var i = 0; i < 4; i++) {
      var c = cross(q[i], q[(i + 1) % 4], q[(i + 2) % 4]);
      if (Math.abs(c) < 1e-6) return false;
      var s = c > 0 ? 1 : -1;
      if (!sign) sign = s; else if (s !== sign) return false;
    }
    return area(q) > 1;
  }

  /* any 4 points -> TL, TR, BR, BL (clockwise on screen, starting at the top-left one) */
  function orderQuad(pts) {
    var cx = 0, cy = 0; pts.forEach(function (p) { cx += p.x; cy += p.y; }); cx /= 4; cy /= 4;
    var s = pts.slice().sort(function (a, b) { return Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx); });
    var k = 0; for (var i = 1; i < 4; i++) if (s[i].x + s[i].y < s[k].x + s[k].y) k = i;
    return [s[k], s[(k + 1) % 4], s[(k + 2) % 4], s[(k + 3) % 4]].map(function (p) { return P(p.x, p.y); });
  }

  function outSize(q, maxSide) {
    maxSide = maxSide || MAX_SIDE;
    var w = Math.max(dist(q[0], q[1]), dist(q[3], q[2])), h = Math.max(dist(q[0], q[3]), dist(q[1], q[2]));
    var k = Math.min(1, maxSide / Math.max(w, h, 1));
    return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
  }

  /* homography mapping src[i] -> dst[i] (8 unknowns, Gaussian elimination with pivoting) */
  function solveH(src, dst) {
    var A = [], b = [], i, r, c, k;
    for (i = 0; i < 4; i++) {
      var x = src[i].x, y = src[i].y, u = dst[i].x, v = dst[i].y;
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    for (c = 0; c < 8; c++) {
      var p = c; for (r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      var t = A[c]; A[c] = A[p]; A[p] = t; t = b[c]; b[c] = b[p]; b[p] = t;
      if (Math.abs(A[c][c]) < 1e-12) throw new Error('bad corners');
      for (r = c + 1; r < 8; r++) { var f = A[r][c] / A[c][c]; for (k = c; k < 8; k++) A[r][k] -= f * A[c][k]; b[r] -= f * b[c]; }
    }
    var h = new Array(8);
    for (c = 7; c >= 0; c--) { var s = b[c]; for (k = c + 1; k < 8; k++) s -= A[c][k] * h[k]; h[c] = s / A[c][c]; }
    return h;
  }

  /* a pause that background tabs do not stretch to a second (unlike setTimeout) */
  var tick = (function () {
    if (typeof MessageChannel === 'undefined') return function () { return new Promise(function (r) { setTimeout(r, 0); }); };
    var ch = new MessageChannel(), q = [];
    ch.port1.onmessage = function () { var f = q.shift(); if (f) f(); };
    return function () { return new Promise(function (r) { q.push(r); ch.port2.postMessage(0); }); };
  })();

  async function warp(src, quad, opts) {
    var maxSide = (opts && opts.maxSide) || MAX_SIDE;
    var size = outSize(quad, maxSide), W = size.w, H = size.h;
    var natural = outSize(quad, 1e9), k = Math.max(W, H) / Math.max(natural.w, natural.h, 1);
    /* a page that comes out much smaller than it is in the photo: shrink the photo first (smoother, less memory) */
    var s = src, q = quad;
    if (k < 0.9) {
      s = canvasOf(Math.round(src.width * k), Math.round(src.height * k));
      var sg = s.getContext('2d'); sg.imageSmoothingQuality = 'high'; sg.drawImage(src, 0, 0, s.width, s.height);
      var fx = s.width / src.width, fy = s.height / src.height;
      q = quad.map(function (p) { return P(p.x * fx, p.y * fy); });
    }
    var sw = s.width, sh = s.height;
    var xs = q.map(function (p) { return p.x; }), ys = q.map(function (p) { return p.y; });
    var bx = Math.max(0, Math.floor(Math.min.apply(null, xs)) - 2), by = Math.max(0, Math.floor(Math.min.apply(null, ys)) - 2);
    var bx1 = Math.min(sw, Math.ceil(Math.max.apply(null, xs)) + 2), by1 = Math.min(sh, Math.ceil(Math.max.apply(null, ys)) + 2);
    var bw = Math.max(1, bx1 - bx), bh = Math.max(1, by1 - by);
    var sd = s.getContext('2d').getImageData(bx, by, bw, bh).data;
    var h = solveH([P(0, 0), P(W, 0), P(W, H), P(0, H)], q.map(function (p) { return P(p.x - bx, p.y - by); }));
    var out = canvasOf(W, H), og = out.getContext('2d'), od = og.createImageData(W, H), d = od.data;
    var maxX = bw - 1, maxY = bh - 1, last = performance.now();
    for (var v = 0; v < H; v++) {
      var vy = v + 0.5, X = h[1] * vy + h[2] + h[0] * 0.5, Y = h[4] * vy + h[5] + h[3] * 0.5, Z = h[7] * vy + 1 + h[6] * 0.5;
      var o = v * W * 4;
      for (var u = 0; u < W; u++) {
        var x = X / Z - 0.5, y = Y / Z - 0.5;
        if (x < 0) x = 0; else if (x > maxX) x = maxX;
        if (y < 0) y = 0; else if (y > maxY) y = maxY;
        var x0 = x | 0, y0 = y | 0, x1 = x0 < maxX ? x0 + 1 : x0, y1 = y0 < maxY ? y0 + 1 : y0, ax = x - x0, ay = y - y0;
        var i00 = (y0 * bw + x0) * 4, i10 = (y0 * bw + x1) * 4, i01 = (y1 * bw + x0) * 4, i11 = (y1 * bw + x1) * 4;
        var w00 = (1 - ax) * (1 - ay), w10 = ax * (1 - ay), w01 = (1 - ax) * ay, w11 = ax * ay;
        d[o] = sd[i00] * w00 + sd[i10] * w10 + sd[i01] * w01 + sd[i11] * w11;
        d[o + 1] = sd[i00 + 1] * w00 + sd[i10 + 1] * w10 + sd[i01 + 1] * w01 + sd[i11 + 1] * w11;
        d[o + 2] = sd[i00 + 2] * w00 + sd[i10 + 2] * w10 + sd[i01 + 2] * w01 + sd[i11 + 2] * w11;
        d[o + 3] = 255;
        o += 4; X += h[0]; Y += h[3]; Z += h[6];
      }
      if (performance.now() - last > 40) { await tick(); last = performance.now(); }
    }
    og.putImageData(od, 0, 0);
    if (s !== src) { s.width = 1; s.height = 1; }
    return out;
  }

  function rotate90(c) {
    var r = canvasOf(c.height, c.width), g = r.getContext('2d');
    g.translate(c.height, 0); g.rotate(Math.PI / 2); g.drawImage(c, 0, 0);
    return r;
  }
  function rotateQuad(q, w, h) { return orderQuad(q.map(function (p) { return P(h - p.y, p.x); })); }

  /* ---------------- filters ---------------- */
  function grayOf(c) {
    var id = c.getContext('2d').getImageData(0, 0, c.width, c.height), d = id.data, n = c.width * c.height, g = new Uint8ClampedArray(n);
    for (var i = 0, j = 0; i < n; i++, j += 4) g[i] = (d[j] * 299 + d[j + 1] * 587 + d[j + 2] * 114 + 500) / 1000;
    return g;
  }
  function filter(c, mode) {
    if (mode !== 'gray' && mode !== 'bw') return c;
    var W = c.width, H = c.height, g = grayOf(c), out = canvasOf(W, H), og = out.getContext('2d'), od = og.createImageData(W, H), d = od.data, i, j;
    if (mode === 'bw') {
      /* the light behind the page: the brightest value of each block, spread to the blocks around it, smoothed, then read back per pixel */
      var B = Math.max(8, Math.round(Math.min(W, H) / 40)), gw = Math.ceil(W / B), gh = Math.ceil(H / B), mx = new Float32Array(gw * gh), x, y;
      for (y = 0; y < H; y++) for (x = 0; x < W; x++) { var bi = ((y / B) | 0) * gw + ((x / B) | 0), v = g[y * W + x]; if (v > mx[bi]) mx[bi] = v; }
      var dil = new Float32Array(gw * gh), sm = new Float32Array(gw * gh), gx, gy, a, b;
      for (gy = 0; gy < gh; gy++) for (gx = 0; gx < gw; gx++) {
        var m = 0; for (b = -1; b <= 1; b++) for (a = -1; a <= 1; a++) { var yy = gy + b, xx = gx + a; if (yy >= 0 && yy < gh && xx >= 0 && xx < gw && mx[yy * gw + xx] > m) m = mx[yy * gw + xx]; }
        dil[gy * gw + gx] = m;
      }
      for (gy = 0; gy < gh; gy++) for (gx = 0; gx < gw; gx++) {
        var s = 0, cnt = 0; for (b = -1; b <= 1; b++) for (a = -1; a <= 1; a++) { yy = gy + b; xx = gx + a; if (yy >= 0 && yy < gh && xx >= 0 && xx < gw) { s += dil[yy * gw + xx]; cnt++; } }
        sm[gy * gw + gx] = s / cnt;
      }
      for (y = 0, j = 0; y < H; y++) {
        var fy = Math.min(gh - 1, Math.max(0, y / B - 0.5)), y0 = fy | 0, y1 = Math.min(gh - 1, y0 + 1), ty = fy - y0;
        for (x = 0; x < W; x++, j += 4) {
          var fx = Math.min(gw - 1, Math.max(0, x / B - 0.5)), x0 = fx | 0, x1 = Math.min(gw - 1, x0 + 1), tx = fx - x0;
          var bg = (sm[y0 * gw + x0] * (1 - tx) + sm[y0 * gw + x1] * tx) * (1 - ty) + (sm[y1 * gw + x0] * (1 - tx) + sm[y1 * gw + x1] * tx) * ty;
          var n = g[y * W + x] * 255 / Math.max(bg, 24);
          var o = n >= 205 ? 255 : n <= 95 ? 0 : (n - 95) * 255 / 110;
          d[j] = d[j + 1] = d[j + 2] = o; d[j + 3] = 255;
        }
      }
    } else {
      for (i = 0, j = 0; i < g.length; i++, j += 4) { d[j] = d[j + 1] = d[j + 2] = g[i]; d[j + 3] = 255; }
    }
    og.putImageData(od, 0, 0);
    return out;
  }

  /* ---------------- detection ---------------- */
  function boxBlur(src, w, h, r) {
    var tmp = new Float32Array(w * h), out = new Float32Array(w * h), x, y, s, n;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      s = 0; n = 0; for (var a = -r; a <= r; a++) { var xx = x + a; if (xx >= 0 && xx < w) { s += src[y * w + xx]; n++; } }
      tmp[y * w + x] = s / n;
    }
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      s = 0; n = 0; for (var b = -r; b <= r; b++) { var yy = y + b; if (yy >= 0 && yy < h) { s += tmp[yy * w + x]; n++; } }
      out[y * w + x] = s / n;
    }
    return out;
  }

  /* Otsu threshold of the values in arr that lie in [lo, hi] (0..255 scale) */
  function otsu(arr, lo, hi) {
    var hist = new Float64Array(256), tot = 0, i;
    for (i = 0; i < arr.length; i++) { var v = arr[i]; if (v >= lo && v <= hi) { hist[Math.min(255, Math.max(0, v | 0))]++; tot++; } }
    if (tot < 50) return -1;
    var sum = 0; for (i = 0; i < 256; i++) sum += i * hist[i];
    var sB = 0, wB = 0, best = -1, bestT = -1;
    for (i = 0; i < 256; i++) {
      wB += hist[i]; if (!wB) continue;
      var wF = tot - wB; if (!wF) break;
      sB += i * hist[i];
      var mB = sB / wB, mF = (sum - sB) / wF, between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; bestT = i; }
    }
    return bestT;
  }

  /* largest 4-connected component of mask (1 = in); returns {count, label array idx list bounds} */
  function largestComponent(mask, w, h) {
    var lab = new Int32Array(w * h), stack = new Int32Array(w * h), bestId = 0, bestN = 0, id = 0;
    for (var s = 0; s < w * h; s++) {
      if (!mask[s] || lab[s]) continue;
      id++; var sp = 0, n = 0; stack[sp++] = s; lab[s] = id;
      while (sp) {
        var p = stack[--sp], x = p % w, y = (p - x) / w; n++;
        if (x > 0 && mask[p - 1] && !lab[p - 1]) { lab[p - 1] = id; stack[sp++] = p - 1; }
        if (x < w - 1 && mask[p + 1] && !lab[p + 1]) { lab[p + 1] = id; stack[sp++] = p + 1; }
        if (y > 0 && mask[p - w] && !lab[p - w]) { lab[p - w] = id; stack[sp++] = p - w; }
        if (y < h - 1 && mask[p + w] && !lab[p + w]) { lab[p + w] = id; stack[sp++] = p + w; }
      }
      if (n > bestN) { bestN = n; bestId = id; }
    }
    return { lab: lab, id: bestId, count: bestN };
  }

  /* outline points of a component: the first and last pixel of every row and of every column */
  function outline(lab, id, w, h) {
    var pts = [], x, y, a, b;
    for (y = 0; y < h; y++) {
      a = -1; b = -1; for (x = 0; x < w; x++) if (lab[y * w + x] === id) { if (a < 0) a = x; b = x; }
      if (a >= 0) { pts.push(P(a, y + 0.5)); pts.push(P(b + 1, y + 0.5)); }
    }
    for (x = 0; x < w; x++) {
      a = -1; b = -1; for (y = 0; y < h; y++) if (lab[y * w + x] === id) { if (a < 0) a = y; b = y; }
      if (a >= 0) { pts.push(P(x + 0.5, a)); pts.push(P(x + 0.5, b + 1)); }
    }
    return pts;
  }

  function hull(pts) {
    var p = pts.slice().sort(function (a, b) { return a.x - b.x || a.y - b.y; }), lo = [], up = [], i;
    for (i = 0; i < p.length; i++) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p[i]) <= 0) lo.pop(); lo.push(p[i]); }
    for (i = p.length - 1; i >= 0; i--) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p[i]) <= 0) up.pop(); up.push(p[i]); }
    lo.pop(); up.pop();
    return lo.concat(up);
  }

  /* the 4 hull points that enclose the most area (hull thinned to <= 20 points first) */
  function bestQuad(hp) {
    if (hp.length < 4) return null;
    var pts = hp;
    if (pts.length > 20) {   /* keep the sharpest corners */
      var turn = pts.map(function (p, i) {
        var a = pts[(i - 1 + pts.length) % pts.length], b = pts[(i + 1) % pts.length];
        var v1x = p.x - a.x, v1y = p.y - a.y, v2x = b.x - p.x, v2y = b.y - p.y;
        var l = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y) || 1;
        return { i: i, t: Math.acos(Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / l))) * Math.min(Math.hypot(v1x, v1y), Math.hypot(v2x, v2y), 40) };
      });
      turn.sort(function (a, b) { return b.t - a.t; });
      var keep = turn.slice(0, 20).map(function (o) { return o.i; }).sort(function (a, b) { return a - b; });
      pts = keep.map(function (i) { return pts[i]; });
    }
    var n = pts.length, best = null, bestA = -1;
    for (var a = 0; a < n; a++) for (var b = a + 1; b < n; b++) for (var c = b + 1; c < n; c++) for (var d = c + 1; d < n; d++) {
      var q = [pts[a], pts[b], pts[c], pts[d]], ar = area(q);
      if (ar > bestA) { bestA = ar; best = q; }
    }
    return best ? orderQuad(best) : null;
  }

  /* straighten each side: fit a line to the outline points along it, then meet the lines at the corners */
  function refine(q, pts, diag) {
    var lines = [], tol = diag * 0.025;
    for (var s = 0; s < 4; s++) {
      var a = q[s], b = q[(s + 1) % 4], len = dist(a, b), ux = (b.x - a.x) / len, uy = (b.y - a.y) / len, sel = [];
      for (var i = 0; i < pts.length; i++) {
        var px = pts[i].x - a.x, py = pts[i].y - a.y, t = (px * ux + py * uy) / len, off = Math.abs(px * uy - py * ux);
        if (t > 0.12 && t < 0.88 && off < tol) sel.push(pts[i]);
      }
      if (sel.length < 6) return q;
      var mx = 0, my = 0; sel.forEach(function (p) { mx += p.x; my += p.y; }); mx /= sel.length; my /= sel.length;
      var sxx = 0, syy = 0, sxy = 0; sel.forEach(function (p) { var dx = p.x - mx, dy = p.y - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; });
      var ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
      lines.push({ x: mx, y: my, dx: Math.cos(ang), dy: Math.sin(ang) });
    }
    var out = [];
    for (s = 0; s < 4; s++) {
      var L1 = lines[(s + 3) % 4], L2 = lines[s], den = L1.dx * L2.dy - L1.dy * L2.dx;
      if (Math.abs(den) < 1e-6) return q;
      var tt = ((L2.x - L1.x) * L2.dy - (L2.y - L1.y) * L2.dx) / den, p = P(L1.x + L1.dx * tt, L1.y + L1.dy * tt);
      if (dist(p, q[s]) > diag * 0.05) return q;
      out.push(p);
    }
    return isConvex(out) ? out : q;
  }

  function offsetQuad(q, d) {   /* move every side outward by d */
    var c = P((q[0].x + q[1].x + q[2].x + q[3].x) / 4, (q[0].y + q[1].y + q[2].y + q[3].y) / 4);
    return q.map(function (p) { var l = dist(p, c) || 1; return P(p.x + (p.x - c.x) / l * d * 1.41, p.y + (p.y - c.y) / l * d * 1.41); });
  }

  function anglesOk(q) {
    for (var i = 0; i < 4; i++) {
      var a = q[(i + 3) % 4], b = q[i], c = q[(i + 1) % 4];
      var v1x = a.x - b.x, v1y = a.y - b.y, v2x = c.x - b.x, v2y = c.y - b.y;
      var cos = (v1x * v2x + v1y * v2y) / (Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y) || 1), deg = Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI;
      if (deg < 45 || deg > 135) return false;
    }
    return true;
  }

  /* ---- scoring a 4-corner shape by what the photo shows along its sides ----
     A side on the photo's own border (both its corners within 1.5% of the same border) is a "border side": the page
     goes on past the photo there, so it gets a fixed small score. Any other side is sampled along its length: a point
     counts when the photo has a sharp step ACROSS the side (a line crossing the side does not count) and the two sides
     of the step differ in brightness the same way round all along, both near the side and 9-15 px out (paper on one
     side, background on the other). A shadow's soft edge, a text line, a ruled line or a table border scores low. */
  var BORDER_SIDE = 0.4;
  function sideScore(ctx, a, b, c) {
    var w = ctx.w, h = ctx.h, bt = ctx.bt, g = ctx.g;
    if ((a.x <= bt && b.x <= bt) || (a.x >= w - bt && b.x >= w - bt) || (a.y <= bt && b.y <= bt) || (a.y >= h - bt && b.y >= h - bt)) return { border: true, s: BORDER_SIDE };
    var at = function (arr, x, y) {
      x = Math.round(x); y = Math.round(y);
      return arr[(y < 0 ? 0 : y >= h ? h - 1 : y) * w + (x < 0 ? 0 : x >= w ? w - 1 : x)];
    };
    var len = dist(a, b) || 1, nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
    if ((c.x - (a.x + b.x) / 2) * nx + (c.y - (a.y + b.y) / 2) * ny < 0) { nx = -nx; ny = -ny; }   /* n points into the shape */
    var n = Math.max(12, Math.min(60, Math.round(len / 3))), pos = 0, neg = 0, m = 0, d;
    for (var i = 0; i < n; i++) {
      var t = 0.06 + 0.88 * i / (n - 1), x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
      if (x < 1 || y < 1 || x > w - 2 || y > h - 2) continue;
      m++;
      var across = 0;
      for (d = -2; d <= 2; d++) {
        var v = Math.abs(at(ctx.gx, x + nx * d, y + ny * d) * nx + at(ctx.gy, x + nx * d, y + ny * d) * ny) / 4;
        if (v > across) across = v;
      }
      if (across < 8) continue;
      /* near the side and further out: a text line or a ruled line is thin, so past it there is paper again */
      var si = 0, so = 0, fi = 0, fo = 0;
      for (d = 3; d <= 6; d++) { si += at(g, x + nx * d, y + ny * d); so += at(g, x - nx * d, y - ny * d); }
      for (d = 9; d <= 15; d += 2) { fi += at(g, x + nx * d, y + ny * d); fo += at(g, x - nx * d, y - ny * d); }
      var diff = (si - so) / 4, far = (fi - fo) / 4;
      if (diff >= 8 && far >= 8) pos++; else if (diff <= -8 && far <= -8) neg++;
    }
    return { border: false, s: m >= 8 ? Math.max(pos, neg) / m : 0, lighter: pos >= neg };   /* lighter: the shape's side is the lighter one */
  }

  /* a shape is taken only with at least 2 real sides, every real side holding (>= 0.5: a weak side is worse than the
     photo's border, which at least cuts nothing away) and the real sides clean on average (>= 0.75: a page's edge is
     one clean line; the lines of a room, a shelf or a wall are broken). The shape must also be the lighter side of
     every real side (paper on a table, a cloth, a floor) or the darker side of every one of them with very clean
     sides (a grey sheet lying on white ones): in a room the shapes the lines make are lighter on one side, darker on
     another. Measured 2026-12-05 on 10 phone photos of paper and 75 without: 10 found, 25 false finds -> 7. */
  function sumSides(list, a) {
    var sum = 0, good = 0, real = 0, realSum = 0, lighter = 0;
    list.forEach(function (r) { sum += r.s; if (!r.border) { real++; realSum += r.s; if (r.s >= 0.5) good++; if (r.lighter) lighter++; } });
    var clean = realSum / Math.max(1, real), oneWay = lighter === real || (lighter === 0 && clean >= 0.9);
    return {
      score: sum + 0.3 * a, ok: good >= 2 && good === real && clean >= 0.75 && oneWay,
      sides: list.map(function (r) { return r.border ? '-' : r.s.toFixed(2) + (r.lighter ? '+' : 'x'); }).join('/')
    };
  }

  function centre(q) { return P((q[0].x + q[1].x + q[2].x + q[3].x) / 4, (q[0].y + q[1].y + q[2].y + q[3].y) / 4); }

  function shapeOk(q, w, h) {
    if (!q || !isConvex(q) || !anglesOk(q)) return false;
    var a = area(q) / (w * h);
    return a >= MIN_AREA && a <= 1.0001;
  }

  /* way 1: a bright region (paper) or a region closed in by edges -> its outline -> the 4 corners that fit it best */
  function regionQuad(lab, id, count, w, h, outward) {
    if (!id || count < w * h * MIN_AREA * 0.8) return null;
    var pts = outline(lab, id, w, h), q = bestQuad(hull(pts));
    if (!q) return null;
    q = refine(q, pts, Math.hypot(w, h));
    return outward ? offsetQuad(q, outward) : q;
  }

  /* way 2: straight lines (Hough transform on thinned edges, each edge point voting only near its own direction),
     then every top / bottom / left / right line, the photo's border included, as a 4-sided shape */
  function houghQuads(ctx, consider) {
    var w = ctx.w, h = ctx.h, gx = ctx.gx, gy = ctx.gy, M = ctx.M, i, t, x, y;
    var D = Math.ceil(Math.hypot(w, h)), nR = 2 * D + 1, acc = new Float32Array(180 * nR), C = new Float64Array(180), S = new Float64Array(180);
    for (t = 0; t < 180; t++) { C[t] = Math.cos(t * Math.PI / 180); S[t] = Math.sin(t * Math.PI / 180); }
    for (y = 2; y < h - 2; y++) for (x = 2; x < w - 2; x++) {
      var p = y * w + x, m = M[p];
      if (m < 8) continue;
      var ux = gx[p] / (4 * m), uy = gy[p] / (4 * m), dx = Math.round(ux), dy = Math.round(uy);
      if (M[p + dy * w + dx] > m || M[p - dy * w - dx] > m) continue;   /* keep the ridge of the edge only */
      var th = Math.round(Math.atan2(uy, ux) * 180 / Math.PI);
      for (var dt = -2; dt <= 2; dt++) {
        t = (((th + dt) % 180) + 180) % 180;
        acc[t * nR + Math.round(x * C[t] + y * S[t]) + D] += 1;
      }
    }
    var minV = Math.max(20, 0.15 * Math.min(w, h)), peaks = [];
    for (t = 0; t < 180; t++) {
      var tp = (t + 179) % 180, tn = (t + 1) % 180;
      for (var r = 1; r < nR - 1; r++) {
        var v = acc[t * nR + r];
        if (v < minV || v < acc[t * nR + r - 1] || v < acc[t * nR + r + 1] || v < acc[tp * nR + r] || v < acc[tn * nR + r]) continue;
        peaks.push({ t: t, r: r - D, v: v });
      }
    }
    peaks.sort(function (a, b) { return b.v - a.v; });
    var same = function (l, k) {
      var d = Math.abs(l.t - k.t);
      if (d <= 4) return Math.abs(l.r - k.r) <= 6;
      if (180 - d <= 4) return Math.abs(l.r + k.r) <= 6;
      return false;
    };
    var roles = { top: [], bottom: [], left: [], right: [] }, kept = [];
    for (i = 0; i < peaks.length && kept.length < 40; i++) {
      var k = peaks[i];
      if (kept.some(function (l) { return same(l, k); })) continue;
      kept.push(k);
      var L = { c: C[k.t], s: S[k.t], r: k.r };
      if (k.t >= 50 && k.t <= 130) {        /* lying lines: where they cross the middle of the photo */
        var yc = (L.r - (w / 2) * L.c) / L.s;
        if (yc >= 0 && yc <= h) { var ro = yc < h / 2 ? roles.top : roles.bottom; if (ro.length < 5) ro.push(L); }
      } else if (k.t <= 40 || k.t >= 140) { /* standing lines */
        var xc = (L.r - (h / 2) * L.s) / L.c;
        if (xc >= 0 && xc <= w) { var ro2 = xc < w / 2 ? roles.left : roles.right; if (ro2.length < 5) ro2.push(L); }
      }
    }
    roles.top.push({ c: 0, s: 1, r: 0 }); roles.bottom.push({ c: 0, s: 1, r: h });
    roles.left.push({ c: 1, s: 0, r: 0 }); roles.right.push({ c: 1, s: 0, r: w });
    var meet = function (A, B) {
      var den = A.c * B.s - A.s * B.c;
      if (Math.abs(den) < 1e-6) return null;
      return P((A.r * B.s - B.r * A.s) / den, (A.c * B.r - B.c * A.r) / den);
    };
    var inside = function (p) { return p && p.x >= -0.03 * w && p.x <= 1.03 * w && p.y >= -0.03 * h && p.y <= 1.03 * h; };
    var clampP = function (p) { return P(Math.min(w, Math.max(0, p.x)), Math.min(h, Math.max(0, p.y))); };
    var mid = P(w / 2, h / 2), cache = {}, side = function (key, a, b) { return cache[key] || (cache[key] = sideScore(ctx, a, b, mid)); };
    roles.top.forEach(function (T, it) { roles.bottom.forEach(function (B, ib) { roles.left.forEach(function (Lf, il) { roles.right.forEach(function (R, ir) {
      var tl = meet(T, Lf), tr = meet(T, R), br = meet(B, R), bl = meet(B, Lf);
      if (!inside(tl) || !inside(tr) || !inside(br) || !inside(bl)) return;
      var q = [clampP(tl), clampP(tr), clampP(br), clampP(bl)];
      if (!shapeOk(q, w, h)) return;
      var sc = sumSides([side('t' + it + '.' + il + '.' + ir, q[0], q[1]), side('r' + ir + '.' + it + '.' + ib, q[1], q[2]),
        side('b' + ib + '.' + ir + '.' + il, q[2], q[3]), side('l' + il + '.' + ib + '.' + it, q[3], q[0])], area(q) / (w * h));
      consider(q, sc, 'lines');
    }); }); }); });
    return roles.top.length + roles.bottom.length + roles.left.length + roles.right.length - 4;
  }

  function detect(src) {
    var t0 = performance.now(), W = src.width, H = src.height;
    var k = Math.min(1, DETECT_SIDE / Math.max(W, H)), w = Math.max(8, Math.round(W * k)), h = Math.max(8, Math.round(H * k));
    var sm = canvasOf(w, h), sg = sm.getContext('2d');
    sg.fillStyle = '#fff'; sg.fillRect(0, 0, w, h); sg.imageSmoothingQuality = 'high'; sg.drawImage(src, 0, 0, w, h);
    var d = sg.getImageData(0, 0, w, h).data, g0 = new Float32Array(w * h), i, x, y, p;
    for (i = 0; i < w * h; i++) g0[i] = (d[i * 4] * 299 + d[i * 4 + 1] * 587 + d[i * 4 + 2] * 114) / 1000;
    var g = boxBlur(boxBlur(g0, w, h, 1), w, h, 1), why = [];

    /* edge strength and direction (Sobel); M = size / 4 */
    var gxs = new Float32Array(w * h), gys = new Float32Array(w * h), M = new Float32Array(w * h);
    for (y = 1; y < h - 1; y++) for (x = 1; x < w - 1; x++) {
      p = y * w + x;
      var gx = g[p - w + 1] + 2 * g[p + 1] + g[p + w + 1] - g[p - w - 1] - 2 * g[p - 1] - g[p + w - 1];
      var gy = g[p + w - 1] + 2 * g[p + w] + g[p + w + 1] - g[p - w - 1] - 2 * g[p - w] - g[p - w + 1];
      gxs[p] = gx; gys[p] = gy; M[p] = Math.hypot(gx, gy) / 4;
    }
    var ctx = { w: w, h: h, g: g, gx: gxs, gy: gys, M: M, bt: Math.max(2, Math.round(Math.max(w, h) * 0.015)) };

    var best = null, tried = [];
    var consider = function (q, sc, tag) {
      tried.push({ tag: tag, sc: sc });
      if (sc.ok && (!best || sc.score > best.score)) best = { quad: q, score: sc.score, tag: tag, sides: sc.sides };
    };

    /* way 1a: bright paper at a few thresholds */
    var t1 = otsu(g, 0, 255), ts = [t1, otsu(g, t1 + 1, 255), otsu(g, 0, t1)];
    ts.forEach(function (t) {
      if (t < 0) return;
      var m = new Uint8Array(w * h); for (var j = 0; j < w * h; j++) m[j] = g[j] > t ? 1 : 0;
      var lc = largestComponent(m, w, h), q = regionQuad(lc.lab, lc.id, lc.count, w, h, 0);
      if (shapeOk(q, w, h)) consider(q, sumSides(q.map(function (a, s) { return sideScore(ctx, a, q[(s + 1) % 4], centre(q)); }), area(q) / (w * h)), 'bright>' + t);
      else why.push('bright>' + t + ': no shape');
    });

    /* way 1b: the region closed in by strong edges */
    var te = Math.max(10, Math.min(18, otsu(M, 0, 255))), edge = new Uint8Array(w * h);
    for (y = 1; y < h - 1; y++) for (x = 1; x < w - 1; x++) {
      p = y * w + x;
      if (M[p] > te) for (var b = -1; b <= 1; b++) for (var a = -1; a <= 1; a++) edge[p + b * w + a] = 1;
    }
    var outside = new Uint8Array(w * h), st = new Int32Array(w * h), sp = 0;
    var push = function (q) { if (!edge[q] && !outside[q]) { outside[q] = 1; st[sp++] = q; } };
    for (x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (sp) {
      var q0 = st[--sp], qx = q0 % w;
      if (qx > 0) push(q0 - 1); if (qx < w - 1) push(q0 + 1); if (q0 >= w) push(q0 - w); if (q0 < w * (h - 1)) push(q0 + w);
    }
    var inner = new Uint8Array(w * h); for (i = 0; i < w * h; i++) inner[i] = !edge[i] && !outside[i] ? 1 : 0;
    var lb = largestComponent(inner, w, h), qb = regionQuad(lb.lab, lb.id, lb.count, w, h, 2);
    if (shapeOk(qb, w, h)) consider(qb, sumSides(qb.map(function (a, s) { return sideScore(ctx, a, qb[(s + 1) % 4], centre(qb)); }), area(qb) / (w * h)), 'edges>' + te.toFixed(0));
    else why.push('edges>' + te.toFixed(0) + ': no shape');

    /* way 2: straight lines */
    var nLines = houghQuads(ctx, consider);
    why.push('lines: ' + nLines + ', shapes tried ' + tried.length);
    tried.sort(function (a, b) { return b.sc.score - a.sc.score; });
    tried.slice(0, 3).forEach(function (o) { why.push(o.tag + ': ' + (o.sc.ok ? 'ok' : 'no') + ' ' + o.sc.sides + ' score ' + o.sc.score.toFixed(2)); });

    var ms = performance.now() - t0;
    if (!best) return { quad: defaultQuad(W, H), found: false, score: 0, ms: ms, why: why };
    why.push('chosen: ' + best.tag + ' ' + best.sides);
    var fx = W / w, fy = H / h, sn = Math.max(2, Math.round(Math.max(w, h) * 0.01));
    var snap = function (v, max) { return v <= sn ? 0 : v >= max - sn ? max : v; };   /* a page cut by the photo's edge: dots on the edge */
    var quad = best.quad.map(function (pt) { return P(Math.min(W, Math.max(0, snap(pt.x, w) * fx)), Math.min(H, Math.max(0, snap(pt.y, h) * fy))); });
    return { quad: quad, found: true, score: best.score, ms: ms, why: why };
  }

  window.DpdfScan = {
    detect: detect, defaultQuad: defaultQuad, isConvex: isConvex, orderQuad: orderQuad, outSize: outSize,
    warp: warp, rotate90: rotate90, rotateQuad: rotateQuad, filter: filter, MAX_SIDE: MAX_SIDE
  };
})();
