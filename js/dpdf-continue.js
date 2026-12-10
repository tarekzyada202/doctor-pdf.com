/* Doctor PDF — "continue with another tool" (A-047).
   After a tool downloads one PDF, a window offers the other PDF tools. The chosen tool opens in the same tab with the
   same bytes already loaded, so the visitor does not upload the file again. Nothing leaves the device: the file goes
   through the browser's own storage (IndexedDB) of this site, and only for one step.

   A tool page uses it like this:
     DpdfContinue.accept(function (file, meta) { loadPDF(file); });            // in boot(), a tool that takes a PDF
     DpdfContinue.offer(bytes, name, {from: 'merge-pdf', anchor: downloadEl});  // right after its auto-download
     DpdfContinue.outName(inName, '_merged')                                     // the name of the file it writes
   More offer options: focus = the button that made this result (it gets the focus back when the window closes);
   quiet = true: once the visitor closed the window without picking a tool, later quiet results of the same file do not
   open it (the "continue" button by the anchor still does) — split's "extract this page" uses both.
   If this file does not load, the stand-in each page has right after its <script> tag keeps the tool working, with no window.

   How a file travels: a tile click writes {id, buf, name, type, from, t} to IndexedDB and opens
   <tool><location.search>#continue=<id>. The next page reads it and KEEPS it (a refresh or a failed step hands the same
   bytes again); it is deleted when that page's own result is downloaded (offer), or by any page an hour later.
   Tool names come from the page's own tools menu (already Arabic on /ar/ pages); NAMES is only for a tool that menu lacks.
   Icons: the homepage card icons, copied by ملفات اختبار/claude-tools/a047-icons.js (do not edit ICONS by hand).
   Checked by ملفات اختبار/claude-tools/continue-check.html. */
(function () {
  'use strict';
  var DB_NAME = 'dpdf-continue', STORE = 'files', MAX_AGE = 3600000, MAX_NAME = 120, STRIP_MS = 6000;
  var SUFFIXES = ['_merged', '_edited', '_compressed', '_rotated', '_signed', '_stamped', '_watermarked', '_unlocked', '_protected', '_selected', '_split'];
  var SUFFIX_TAIL = new RegExp('(?:' + SUFFIXES.join('|') + '|_page\\d+|_pages\\d+to\\d+)+$');
  var GROUP1 = ['edit-pdf', 'sign-pdf', 'compress-pdf', 'stamp-pdf', 'watermark-pdf', 'split-pdf', 'rotate-pdf', 'protect-pdf', 'merge-pdf'];
  var GROUP2 = ['pdf-to-word', 'pdf-to-excel', 'pdf-to-image', 'extract-text', 'ocr'];
  var NAMES = {
    en: { 'merge-pdf': 'Merge PDF', 'split-pdf': 'Split PDF', 'compress-pdf': 'Compress PDF', 'rotate-pdf': 'Rotate PDF', 'sign-pdf': 'Sign PDF',
      'protect-pdf': 'Protect PDF', 'watermark-pdf': 'Watermark', 'stamp-pdf': 'Stamp PDF', 'image-to-pdf': 'Image to PDF', 'scan-to-pdf': 'Scan to PDF',
      'pdf-to-image': 'PDF to Image', 'extract-text': 'Extract Text', 'ocr': 'OCR', 'pdf-to-word': 'PDF to Word', 'pdf-to-excel': 'PDF to Excel',
      'edit-pdf': 'Edit PDF', 'unlock-pdf': 'Unlock PDF' },
    ar: { 'merge-pdf': 'دمج PDF', 'split-pdf': 'تقسيم PDF', 'compress-pdf': 'ضغط PDF', 'rotate-pdf': 'تدوير PDF', 'sign-pdf': 'توقيع PDF',
      'protect-pdf': 'حماية PDF', 'watermark-pdf': 'علامة مائية', 'stamp-pdf': 'ختم PDF', 'image-to-pdf': 'صورة إلى PDF', 'scan-to-pdf': 'سكانر PDF',
      'pdf-to-image': 'PDF إلى صورة', 'extract-text': 'استخراج النص', 'ocr': 'OCR', 'pdf-to-word': 'PDF إلى Word', 'pdf-to-excel': 'PDF إلى Excel',
      'edit-pdf': 'تعديل PDF', 'unlock-pdf': 'فك قفل PDF' }
  };
  var ICONS = /*ICONS*/{
    "edit-pdf": "<svg viewBox=\"0 0 24 24\"><path d=\"M12 20h9\"/><path d=\"M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z\"/></svg>",
    "sign-pdf": "<svg viewBox=\"0 0 24 24\"><path d=\"M12 20h9\"/><path d=\"M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z\"/></svg>",
    "compress-pdf": "<svg viewBox=\"0 0 24 24\"><path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\"/><polyline points=\"17 8 12 3 7 8\"/><line x1=\"12\" y1=\"3\" x2=\"12\" y2=\"15\"/></svg>",
    "stamp-pdf": "<svg viewBox=\"0 0 24 24\"><path d=\"M9 11V6a3 3 0 0 1 6 0v5\"/><rect x=\"3\" y=\"11\" width=\"18\" height=\"11\" rx=\"2\"/><circle cx=\"12\" cy=\"16\" r=\"1.5\"/></svg>",
    "watermark-pdf": "<svg viewBox=\"0 0 24 24\"><polyline points=\"4 7 4 4 20 4 20 7\"/><line x1=\"9\" y1=\"20\" x2=\"15\" y2=\"20\"/><line x1=\"12\" y1=\"4\" x2=\"12\" y2=\"20\"/></svg>",
    "split-pdf": "<svg viewBox=\"0 0 24 24\"><circle cx=\"6\" cy=\"6\" r=\"3\"/><circle cx=\"6\" cy=\"18\" r=\"3\"/><line x1=\"20\" y1=\"4\" x2=\"8.12\" y2=\"15.88\"/><line x1=\"14.47\" y1=\"14.48\" x2=\"20\" y2=\"20\"/><line x1=\"8.12\" y1=\"8.12\" x2=\"12\" y2=\"12\"/></svg>",
    "rotate-pdf": "<svg viewBox=\"0 0 24 24\"><polyline points=\"23 4 23 10 17 10\"/><path d=\"M20.49 15a9 9 0 1 1-2.12-9.36L23 10\"/></svg>",
    "protect-pdf": "<svg viewBox=\"0 0 24 24\"><rect x=\"3\" y=\"11\" width=\"18\" height=\"11\" rx=\"2\" ry=\"2\"/><path d=\"M7 11V7a5 5 0 0 1 10 0v4\"/></svg>",
    "merge-pdf": "<svg viewBox=\"0 0 24 24\"><path d=\"M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z\"/><path d=\"M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z\"/></svg>",
    "pdf-to-word": "<svg viewBox=\"0 0 24 24\"><path d=\"M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z\"/><polyline points=\"14 2 14 8 20 8\"/><path d=\"M8 13l1 4 1.5-3 1.5 3 1-4\"/></svg>",
    "pdf-to-excel": "<svg viewBox=\"0 0 24 24\"><rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"2\"/><path d=\"M3 9h18M3 15h18M9 3v18M15 3v18\"/></svg>",
    "pdf-to-image": "<svg viewBox=\"0 0 24 24\"><path d=\"M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z\"/><polyline points=\"14 2 14 8 20 8\"/><line x1=\"12\" y1=\"18\" x2=\"12\" y2=\"12\"/><line x1=\"9\" y1=\"15\" x2=\"15\" y2=\"15\"/></svg>",
    "extract-text": "<svg viewBox=\"0 0 24 24\"><line x1=\"17\" y1=\"10\" x2=\"3\" y2=\"10\"/><line x1=\"21\" y1=\"6\" x2=\"3\" y2=\"6\"/><line x1=\"21\" y1=\"14\" x2=\"3\" y2=\"14\"/><line x1=\"17\" y1=\"18\" x2=\"3\" y2=\"18\"/></svg>",
    "ocr": "<svg viewBox=\"0 0 24 24\"><rect x=\"3\" y=\"4\" width=\"18\" height=\"16\" rx=\"2\"/><path d=\"M3 9l4-3 3 2 4-4 7 6\"/><circle cx=\"8\" cy=\"9\" r=\"1.2\"/><line x1=\"7\" y1=\"16\" x2=\"17\" y2=\"16\"/></svg>"
  }/*/ICONS*/;

  /* ── names ── */
  function outName(inName, suffix) {
    var base = String(inName == null ? '' : inName).replace(/\.pdf$/i, '');
    if (!base.trim()) base = 'document';
    suffix = suffix || '';
    if (suffix && base.slice(-suffix.length) !== suffix) base += suffix;
    if (base.length > MAX_NAME) {
      var m = base.match(SUFFIX_TAIL), tail = m ? m[0] : '';
      if (tail.length > MAX_NAME - 8) tail = tail.slice(tail.length - (MAX_NAME - 8));
      var head = base.slice(0, base.length - (m ? m[0].length : 0)).slice(0, MAX_NAME - tail.length);
      if (/[\uD800-\uDBFF]$/.test(head)) head = head.slice(0, -1);    /* do not cut a character in two */
      base = head + tail;
    }
    return base + '.pdf';
  }

  function newId() {
    var a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }

  /* ── storage ── */
  var dbPromise = null;
  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (res, rej) {
      var r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = function () { var db = r.result; if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' }); };
      r.onsuccess = function () { var db = r.result; db.onversionchange = function () { db.close(); dbPromise = null; }; res(db); };
      r.onerror = function () { rej(r.error || new Error('indexedDB open failed')); };
      r.onblocked = function () { rej(new Error('indexedDB blocked')); };
    });
    dbPromise['catch'](function () { dbPromise = null; });
    return dbPromise;
  }
  function tx(mode, fn) {
    return openDb().then(function (db) {
      return new Promise(function (res, rej) {
        var t = db.transaction(STORE, mode), out;
        var rq = fn(t.objectStore(STORE));
        if (rq) rq.onsuccess = function () { out = rq.result; };
        t.oncomplete = function () { res(out); };
        t.onerror = function () { rej(t.error || new Error('indexedDB write failed')); };
        t.onabort = function () { rej(t.error || new Error('indexedDB write aborted')); };
      });
    });
  }
  var db = {
    put: function (rec) { return tx('readwrite', function (s) { return s.put(rec); }).then(function () {}); },
    get: function (id) { return tx('readonly', function (s) { return s.get(id); }).then(function (r) { return r || null; }); },
    del: function (id) { return tx('readwrite', function (s) { return s['delete'](id); }).then(function () {}); },
    all: function () { return tx('readonly', function (s) { return s.getAll(); }).then(function (r) { return r || []; }); },
    /* deletes every record older than MAX_AGE; resolves with how many */
    clearOld: function (now) {
      var n = 0;
      return tx('readwrite', function (s) {
        var c = s.openCursor();
        c.onsuccess = function () {
          var cur = c.result; if (!cur) return;
          var t = cur.value && cur.value.t;
          if (!(typeof t === 'number' && now - t <= MAX_AGE)) { cur['delete'](); n++; }
          cur['continue']();
        };
        return null;
      }).then(function () { return n; });
    }
  };

  /* the storage probe: open, write a tiny record, delete it. Any failure (private mode, blocked storage) → false, and
     the page works as it did before A-047: no window, no "continue" button. A busy phone can take seconds to open its
     storage, so the probe waits up to 30 s (at 4 s it gave up and dropped a file that had come from another tool). */
  var ready = new Promise(function (res) {
    var timer = setTimeout(function () { res(false); }, 30000);
    var finish = function (v) { clearTimeout(timer); res(v); };
    try {
      if (!window.indexedDB || !window.crypto || !crypto.getRandomValues) { finish(false); return; }
      var id = '__probe_' + newId();
      db.put({ id: id, t: Date.now() }).then(function () { return db.del(id); }).then(function () { finish(true); }, function () { finish(false); });
    } catch (e) { finish(false); }
  });
  ready.then(function (ok) { if (ok) { db.clearOld(Date.now())['catch'](function () {}); dropPending(); } });

  /* ── copy ── */
  var COPY = {
    en: {
      title: 'File downloaded',
      q: 'What else do you want to do with this file? Pick a tool and it opens there right away — no need to upload it again.',
      g1: 'Keep working on it', g2: 'Convert it',
      priv: '🔒 The file stays on your device — never uploaded',
      done: "No, I'm done", again: 'Continue with another tool', close: 'Close',
      from: function (tool) { return ' — from ' + tool; },
      mb: ' MB', kb: ' KB',
      missing: "This file isn't available here any more — if you need it, pick it from your Downloads",
      writeFailed: "This file is too big for the browser's storage — open the tool and pick it from your Downloads",
      openFailed: "This tool couldn't open the file — pick it from your Downloads"
    },
    ar: {
      title: 'تم تحميل الملف',
      q: 'عاوز تعمل إيه كمان في نفس الملف؟ اختار أداة، والملف هيتفتح فيها على طول — من غير ما ترفعه تاني.',
      g1: 'كمّل على الملف', g2: 'حوّله لشكل تاني',
      priv: '🔒 الملف فاضل على جهازك — مش بيترفع لأي سيرفر',
      done: 'لا، خلصت', again: 'كمّل بأداة تانية', close: 'إغلاق',
      from: function (tool) { return ' — جاي من «' + tool + '»'; },
      mb: ' ميجا', kb: ' كيلو',
      missing: 'الملف ده مش متاح هنا تاني — لو محتاجه، اختاره من التنزيلات',
      writeFailed: 'الملف كبير على ذاكرة المتصفح — افتح الأداة واختاره من التنزيلات',
      openFailed: 'الأداة ما قدرتش تفتح الملف — اختاره من التنزيلات'
    }
  };
  function lang() { return document.documentElement.lang === 'ar' ? 'ar' : 'en'; }
  function t(key) { return COPY[lang()][key]; }
  function toolName(slug) {
    var a = slug && document.querySelector('#toolsMenu a[href="' + slug + '"]');
    var n = a ? a.textContent.replace(/\s+/g, ' ').trim() : '';
    return n || NAMES[lang()][slug] || slug || '';
  }
  function sizeText(n) {
    return n >= 1048576 ? (n / 1048576).toFixed(1) + t('mb') : Math.max(1, Math.round(n / 1024)) + t('kb');
  }

  /* ── look: one <style>, site colours only, so dark mode follows the page ── */
  var CSS = [
    '#dpdf-continue,#dpdf-continue-strip,#dpdf-continue-msg,.dpdf-ct-again{--ct-text:var(--text,var(--tx,#1a1a1a));--ct-text2:var(--text2,var(--muted,#555));--ct-border:var(--border,var(--bdr,#e0e0e0));--ct-primary:var(--primary,var(--p,#6366f1));--ct-secondary:var(--secondary,var(--s,#8b5cf6))}',
    '.dpdf-ct-back{position:fixed;top:0;right:0;bottom:0;left:0;inset:0;z-index:100000;background:rgba(15,15,30,.5);display:flex;align-items:center;justify-content:center;padding:16px;overscroll-behavior:contain}',
    '.dpdf-ct-back[hidden]{display:none}',
    '#dpdf-continue{box-sizing:border-box;width:100%;max-width:640px;max-height:calc(100vh - 32px);max-height:calc(100dvh - 32px);overflow-y:auto;overflow-x:hidden;background:var(--bg,#fff);color:var(--ct-text);border-radius:14px;box-shadow:0 18px 50px rgba(0,0,0,.3);padding:18px 18px 14px;text-align:start;line-height:1.5;-webkit-overflow-scrolling:touch}',
    '#dpdf-continue *{box-sizing:border-box}',
    '#dpdf-continue .dpdf-ct-head{display:flex;align-items:center;gap:10px}',
    '#dpdf-continue .dpdf-ct-ok{width:32px;height:32px;border-radius:50%;background:var(--success-light,#f0fdf4);color:#16a34a;display:inline-flex;align-items:center;justify-content:center;font-weight:800;flex-shrink:0}',
    '#dpdf-continue .dpdf-ct-tt{flex:1;min-width:0;display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px}',
    '#dpdf-continue h2{font-size:17px;font-weight:700;margin:0;padding:0;color:var(--ct-text);line-height:1.4}',
    '#dpdf-continue .dpdf-ct-chip{display:inline-flex;align-items:center;gap:4px;box-sizing:border-box;background:var(--bg3,#f1f1f1);border-radius:20px;padding:2px 10px;font-size:12.5px;color:var(--ct-text2);max-width:100%;min-width:0;overflow:hidden;white-space:nowrap}',
    /* a long name is what gets cut: the size and the tool name stay whole */
    '.dpdf-ct-fn{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.dpdf-ct-size,.dpdf-ct-from{flex:none;white-space:nowrap}',
    '#dpdf-continue .dpdf-ct-x{flex-shrink:0;align-self:flex-start;border:0;background:none;color:var(--ct-text2);font:inherit;font-size:16px;line-height:1;padding:7px 9px;border-radius:6px;cursor:pointer}',
    '#dpdf-continue .dpdf-ct-x:hover{background:var(--bg3,#f1f1f1);color:var(--ct-text)}',
    '#dpdf-continue .dpdf-ct-q{margin:10px 0 12px;padding:0;font-size:14px;color:var(--ct-text2)}',
    '#dpdf-continue .dpdf-ct-grp{font-size:12.5px;font-weight:700;color:var(--ct-text2);margin:10px 2px 7px}',
    '#dpdf-continue .dpdf-ct-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px}',
    '#dpdf-continue .dpdf-ct-tile{display:flex;align-items:center;gap:8px;min-width:0;width:100%;margin:0;border:1px solid var(--ct-border);background:var(--bg,#fff);color:var(--ct-text);border-radius:9px;padding:8px 9px;cursor:pointer;font:inherit;font-size:13px;line-height:1.35;text-align:start;transition:border-color .15s,background .15s}',
    '#dpdf-continue .dpdf-ct-tile:hover{border-color:var(--ct-primary);background:var(--primary-light,#eef2ff)}',
    '#dpdf-continue button:focus-visible{outline:2px solid var(--ct-primary);outline-offset:2px}',
    '#dpdf-continue .dpdf-ct-tile[disabled]{opacity:.6;cursor:progress}',
    '#dpdf-continue .dpdf-ct-ic{width:30px;height:30px;border-radius:8px;background:linear-gradient(135deg,var(--ct-primary),var(--ct-secondary));display:inline-flex;align-items:center;justify-content:center;flex-shrink:0}',
    '#dpdf-continue .dpdf-ct-ic svg{width:16px;height:16px;stroke:#fff;stroke-width:2;fill:none;stroke-linecap:round;stroke-linejoin:round}',
    '#dpdf-continue .dpdf-ct-name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}',
    '#dpdf-continue .dpdf-ct-foot{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:14px;padding-top:12px;border-top:1px solid var(--ct-border)}',
    '#dpdf-continue .dpdf-ct-priv{font-size:12.5px;color:#15803d}',
    '[data-theme="dark"] #dpdf-continue .dpdf-ct-priv{color:#4ade80}',
    '#dpdf-continue .dpdf-ct-done{white-space:nowrap;margin:0;border:1px solid var(--ct-border);background:var(--bg,#fff);color:var(--ct-text2);border-radius:8px;padding:7px 16px;font:inherit;font-size:13px;cursor:pointer}',
    '#dpdf-continue .dpdf-ct-err{margin:12px 0 0;padding:9px 12px;border-radius:8px;background:var(--danger-light,#fef2f2);color:#b91c1c;font-size:13px;line-height:1.5}',
    '[data-theme="dark"] #dpdf-continue .dpdf-ct-err{color:#fca5a5}',
    '#dpdf-continue .dpdf-ct-done:hover{background:var(--bg3,#f1f1f1);color:var(--ct-text)}',
    '@media (max-width:480px){',
    '.dpdf-ct-back{padding:10px}',
    '#dpdf-continue{padding:14px 12px 12px;max-height:calc(100vh - 20px);max-height:calc(100dvh - 20px)}',
    '#dpdf-continue .dpdf-ct-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}',
    '#dpdf-continue .dpdf-ct-tile{flex-direction:column;justify-content:center;text-align:center;gap:5px;padding:9px 3px;font-size:11.5px}',
    '#dpdf-continue .dpdf-ct-name{white-space:normal;line-height:1.3;overflow-wrap:anywhere}',
    '#dpdf-continue .dpdf-ct-foot{flex-direction:column-reverse;align-items:stretch;text-align:center}',
    '#dpdf-continue .dpdf-ct-done{padding:10px}',
    '}',
    '.dpdf-ct-again{display:flex;align-items:center;justify-content:center;gap:6px;box-sizing:border-box;max-width:100%;margin:8px 0 0;padding:8px 14px;border:1px solid var(--ct-primary);background:var(--bg,#fff);color:var(--ct-primary);border-radius:8px;font:inherit;font-size:13px;font-weight:600;line-height:1.4;cursor:pointer;text-align:center}',
    '.dpdf-ct-again:hover{background:var(--primary-light,#eef2ff)}',
    '.dpdf-ct-again[hidden]{display:none}',
    /* the button sits right after its download link: when the page hides that link (split into many files), the button of
       the earlier result goes with it */
    '[hidden]+.dpdf-ct-again,[style*="display: none"]+.dpdf-ct-again,[style*="display:none"]+.dpdf-ct-again{display:none}',
    '.dpdf-ct-again svg{width:15px;height:15px;stroke:currentColor;stroke-width:2;fill:none;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0}',
    '[dir="rtl"] .dpdf-ct-again svg{transform:scaleX(-1)}',
    '#dpdf-continue-strip{position:fixed;left:50%;transform:translateX(-50%);z-index:99999;box-sizing:border-box;width:max-content;max-width:calc(100vw - 24px);display:flex;align-items:center;gap:8px;background:var(--primary-light,#eef2ff);color:var(--ct-text);border:1px solid var(--border,#c7d2fe);border-radius:10px;padding:8px 8px 8px 14px;font-size:13.5px;line-height:1.4;box-shadow:0 6px 18px rgba(0,0,0,.12)}',
    '[dir="rtl"] #dpdf-continue-strip{padding:8px 14px 8px 8px}',
    '#dpdf-continue-strip[hidden]{display:none}',
    '#dpdf-continue-strip .dpdf-ct-st{display:flex;align-items:center;gap:4px;min-width:0;overflow:hidden;white-space:nowrap}',
    '#dpdf-continue-strip button{border:0;background:none;color:inherit;cursor:pointer;font:inherit;font-size:14px;line-height:1;padding:4px 6px;border-radius:6px;flex-shrink:0}',
    '#dpdf-continue-msg{position:fixed;left:12px;right:12px;bottom:18px;margin:0 auto;max-width:460px;z-index:100001;box-sizing:border-box;background:var(--ct-text);color:var(--bg,#fff);padding:11px 16px;border-radius:10px;font-size:14px;line-height:1.5;box-shadow:0 8px 24px rgba(0,0,0,.25);text-align:center}',
    '#dpdf-continue-msg[hidden]{display:none}'
  ].join('\n');
  function css() {
    if (document.getElementById('dpdf-continue-css')) return;
    var s = document.createElement('style'); s.id = 'dpdf-continue-css'; s.textContent = CSS;
    (document.head || document.documentElement).appendChild(s);
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  var msgTimer = null;
  function message(text) {
    css();
    var m = document.getElementById('dpdf-continue-msg');
    if (!m) { m = el('div'); m.id = 'dpdf-continue-msg'; m.setAttribute('role', 'status'); m.setAttribute('aria-live', 'polite'); document.body.appendChild(m); }
    m.textContent = text; m.hidden = false;
    clearTimeout(msgTimer);
    msgTimer = setTimeout(function () { m.hidden = true; }, 9000);
  }
  function whenBody(fn) { if (document.body && document.readyState !== 'loading') fn(); else document.addEventListener('DOMContentLoaded', fn); }

  /* ── arrival ── */
  var hashMatch = location.hash.match(/^#continue=(.*)$/);
  var hashId = hashMatch && /^[0-9a-f]{32}$/.test(hashMatch[1]) ? hashMatch[1] : null;
  var arrivedId = null, accepted = false, settle, stripTimer = null;
  var arrived = new Promise(function (r) { settle = r; });
  /* the copy this tab wrote for the next tool (sessionStorage, one per tab): it stays while that tool has it (its page, a
     refresh of it) and goes as soon as the tab is on any other page — Back to the page that wrote it, or anywhere else */
  var PENDING = 'dpdf-continue-pending';
  function pending(v) {
    try {
      if (v === undefined) return sessionStorage.getItem(PENDING);
      if (v) sessionStorage.setItem(PENDING, v); else sessionStorage.removeItem(PENDING);
    } catch (e) {}
    return null;
  }
  function dropPending() {
    var p = pending();
    if (!p || p === hashId) return;
    pending(null);
    db.del(p)['catch'](function () {});
  }
  function dropHash() {
    if (/^#continue=/.test(location.hash)) { try { history.replaceState(history.state, '', location.pathname + location.search); } catch (e) {} }
  }
  function missing(why) {
    dropHash();
    whenBody(function () { message(t('missing')); });
    settle({ ok: false, error: why });
  }
  function accept(handler) {
    if (!hashMatch || accepted) return;
    accepted = true;
    ready.then(function (ok) {
      if (!ok) return missing('storage');
      if (!hashId) return missing('missing');
      return db.get(hashId).then(function (rec) {
        if (!rec || !rec.buf) return missing('missing');
        arrivedId = hashId;
        var meta = { from: rec.from || '', name: rec.name || 'document.pdf' };
        var file = new File([rec.buf], meta.name, { type: 'application/pdf' });
        return new Promise(function (res) { whenBody(res); }).then(function () {
          strip(meta);
          return handler(file, meta);
        }).then(function () { settle({ ok: true }); }, function (e) {
          if (window.console && console.warn) console.warn('continue: the tool could not open the file', e);
          message(t('openFailed'));
          settle({ ok: false, error: String(e && e.message || e) });
        });
      });
    })['catch'](function (e) { missing(String(e && e.message || e)); });
  }
  /* «📄 name — from Merge PDF», under the top bar, for 6 s */
  function strip(meta) {
    css();
    var s = document.getElementById('dpdf-continue-strip');
    if (!s) { s = el('div'); s.id = 'dpdf-continue-strip'; s.setAttribute('role', 'status'); document.body.appendChild(s); }
    s.textContent = '';
    var line = el('span', 'dpdf-ct-st');
    line.appendChild(el('span', '', '📄'));
    line.appendChild(el('bdi', 'dpdf-ct-fn', meta.name));
    if (meta.from) line.appendChild(el('span', 'dpdf-ct-from', COPY[lang()].from(toolName(meta.from)).replace(/^\s+/, '')));
    var x = el('button', '', '✕'); x.type = 'button'; x.setAttribute('aria-label', t('close'));
    x.onclick = function () { s.hidden = true; };
    s.appendChild(line); s.appendChild(x);
    var nav = document.querySelector('nav');
    s.style.top = ((nav ? Math.max(0, nav.getBoundingClientRect().bottom) : 0) + 8) + 'px';
    s.hidden = false;
    clearTimeout(stripTimer);
    stripTimer = setTimeout(function () { s.hidden = true; }, STRIP_MS);
  }

  /* ── the window ── */
  var last = null, back = null, dlg = null, returnTo = null, busy = false, keysOn = false, oldOverflow = '', goTicket = 0, quietShut = false;
  function sizeOf(d) { return d ? (d.byteLength != null ? d.byteLength : d.size || 0) : 0; }
  function bufferOf(d) {
    if (d instanceof ArrayBuffer) return Promise.resolve(d);
    if (ArrayBuffer.isView(d)) return Promise.resolve(d.byteOffset === 0 && d.byteLength === d.buffer.byteLength ? d.buffer : d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength));
    if (d && typeof d.arrayBuffer === 'function') return d.arrayBuffer();
    return new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; r.readAsArrayBuffer(d); });
  }
  function build() {
    if (back) return;
    css();
    back = el('div', 'dpdf-ct-back'); back.id = 'dpdf-continue-back'; back.hidden = true;
    dlg = el('div'); dlg.id = 'dpdf-continue';
    dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-modal', 'true');
    dlg.setAttribute('aria-labelledby', 'dpdf-continue-title'); dlg.setAttribute('aria-describedby', 'dpdf-continue-q');
    back.appendChild(dlg);
    back.addEventListener('click', function (e) { if (e.target === back) close(); });
    dlg.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('button') : null;
      if (!b || !dlg.contains(b)) return;
      if (b.id === 'dpdf-continue-x' || b.id === 'dpdf-continue-done') close();
      else if (b.getAttribute('data-tool')) go(b.getAttribute('data-tool'), b);
    });
    document.body.appendChild(back);
  }
  function tile(slug) {
    var b = el('button', 'dpdf-ct-tile'); b.type = 'button'; b.setAttribute('data-tool', slug);
    var ic = el('span', 'dpdf-ct-ic'); ic.setAttribute('aria-hidden', 'true'); ic.innerHTML = ICONS[slug] || '';
    b.appendChild(ic); b.appendChild(el('span', 'dpdf-ct-name', toolName(slug)));
    return b;
  }
  function fill() {
    var C = COPY[lang()];
    dlg.textContent = '';
    var head = el('div', 'dpdf-ct-head'), ok = el('span', 'dpdf-ct-ok', '✓'), tt = el('div', 'dpdf-ct-tt');
    ok.setAttribute('aria-hidden', 'true');
    var h = el('h2', '', C.title); h.id = 'dpdf-continue-title';
    var chip = el('span', 'dpdf-ct-chip');
    chip.appendChild(el('span', '', '📄')); chip.appendChild(el('bdi', 'dpdf-ct-fn', last.name)); chip.appendChild(el('span', 'dpdf-ct-size', '· ' + sizeText(last.size)));
    tt.appendChild(h); tt.appendChild(chip);
    var x = el('button', 'dpdf-ct-x', '✕'); x.type = 'button'; x.id = 'dpdf-continue-x'; x.setAttribute('aria-label', C.close);
    head.appendChild(ok); head.appendChild(tt); head.appendChild(x);
    var q = el('p', 'dpdf-ct-q', C.q); q.id = 'dpdf-continue-q';
    dlg.appendChild(head); dlg.appendChild(q);
    [[GROUP1, C.g1], [GROUP2, C.g2]].forEach(function (g, i) {
      var label = el('div', 'dpdf-ct-grp', g[1]); label.id = 'dpdf-continue-g' + (i + 1);
      var grid = el('div', 'dpdf-ct-grid'); grid.setAttribute('data-group', String(i + 1)); grid.setAttribute('role', 'group'); grid.setAttribute('aria-labelledby', label.id);
      g[0].forEach(function (slug) { if (slug !== last.from) grid.appendChild(tile(slug)); });
      dlg.appendChild(label); dlg.appendChild(grid);
    });
    var foot = el('div', 'dpdf-ct-foot'), done = el('button', 'dpdf-ct-done', C.done);
    done.type = 'button'; done.id = 'dpdf-continue-done';
    foot.appendChild(el('span', 'dpdf-ct-priv', C.priv)); foot.appendChild(done);
    dlg.appendChild(foot);
  }
  function shown(e) { return !!e && e.isConnected !== false && document.documentElement.contains(e) && e.getClientRects().length > 0; }
  function open(from) {
    if (!last) return;
    build(); fill();
    busy = false;
    returnTo = from || null;
    if (back.hidden) { oldOverflow = document.documentElement.style.overflow; document.documentElement.style.overflow = 'hidden'; }
    back.hidden = false;
    if (!keysOn) { keysOn = true; window.addEventListener('keydown', onKey, true); window.addEventListener('keyup', stopKeys, true); }
    var first = dlg.querySelector('.dpdf-ct-tile');
    try { (first || dlg).focus({ preventScroll: true }); } catch (e) { (first || dlg).focus(); }
    dlg.scrollTop = 0;
  }
  function close() {
    if (!back || back.hidden) return;
    back.hidden = true;
    goTicket++; busy = false;   /* a tile still writing: the visitor changed their mind (see go) */
    if (last && last.quiet) quietShut = true;   /* closed without a tool: the next quiet results of this file stay quiet */
    document.documentElement.style.overflow = oldOverflow;
    if (keysOn) { keysOn = false; window.removeEventListener('keydown', onKey, true); window.removeEventListener('keyup', stopKeys, true); }
    var again = document.getElementById('dpdf-continue-again');
    var to = shown(returnTo) ? returnTo : shown(last && last.anchor) ? last.anchor : shown(again) ? again : null;
    if (to) { try { to.focus({ preventScroll: true }); } catch (e) { to.focus(); } }
  }
  /* while the window is open the page's own key handlers (Delete, arrows, shortcuts) must not act behind it */
  function stopKeys(e) { e.stopPropagation(); }
  function onKey(e) {
    e.stopPropagation();
    if (e.key === 'Escape' || e.key === 'Esc') { e.preventDefault(); close(); return; }
    if (e.key !== 'Tab') return;
    var f = dlg.querySelectorAll('button:not([disabled])');
    if (!f.length) return;
    var a = document.activeElement, first = f[0], lastB = f[f.length - 1];
    if (!dlg.contains(a)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && a === first) { e.preventDefault(); lastB.focus(); }
    else if (!e.shiftKey && a === lastB) { e.preventDefault(); first.focus(); }
  }
  function setBusy(on) {
    busy = on;
    Array.prototype.forEach.call(dlg.querySelectorAll('.dpdf-ct-tile'), function (b) { b.disabled = on; });
  }
  /* a tile: write the file for one step, then open the tool in this tab */
  function go(slug, btn) {
    if (busy || !last) return;
    setBusy(true);
    var old = document.getElementById('dpdf-continue-err'); if (old) old.parentNode.removeChild(old);
    var id = newId(), src = last, mine = ++goTicket;
    bufferOf(src.data).then(function (buf) {
      return api._db.put({ id: id, buf: buf, name: src.name, type: 'application/pdf', from: src.from, t: Date.now() });
    }).then(function () {
      /* Esc / a click outside while it was writing: stay here, and keep no copy */
      if (mine !== goTicket) { api._db.del(id)['catch'](function () {}); return; }
      pending(id);
      try { if (typeof window.gtag === 'function') window.gtag('event', 'continue_tool', { from: src.from, to: slug }); } catch (e) {}
      location.href = slug + location.search + '#continue=' + id;
    }, function () {
      if (mine !== goTicket) return;
      setBusy(false);
      /* inside the window (it is aria-modal): a toast over the page would cover «No, I'm done» on a phone */
      var err = el('p', 'dpdf-ct-err', t('writeFailed')); err.id = 'dpdf-continue-err'; err.setAttribute('role', 'alert');
      var foot = dlg.querySelector('.dpdf-ct-foot'); dlg.insertBefore(err, foot);
      try { btn.focus({ preventScroll: true }); } catch (e) {}
      try { err.scrollIntoView({ block: 'nearest' }); } catch (e) {}
    });
  }
  /* back from the next tool with the browser's Back button: the page may come back as it was left */
  window.addEventListener('pageshow', function (e) {
    if (!e.persisted) return;
    if (dlg && busy) setBusy(false);
    ready.then(function (ok) { if (ok) dropPending(); });
  });
  /* a new file in the page makes the last result old: its "continue" button would hand over the old file */
  function forget() {
    if (!last) return;
    last = null;
    quietShut = false;
    close();
    var b = document.getElementById('dpdf-continue-again');
    if (b) b.hidden = true;
  }
  document.addEventListener('change', function (e) { var t = e.target; if (last && t && t.type === 'file' && t.files && t.files.length) forget(); }, true);
  document.addEventListener('drop', function (e) { var d = e.dataTransfer; if (last && d && d.files && d.files.length) forget(); }, true);
  function againButton(anchor) {
    var b = document.getElementById('dpdf-continue-again');
    if (!anchor || !anchor.parentNode) { if (b) b.hidden = true; return; }
    if (!b) {
      b = el('button', 'dpdf-ct-again'); b.type = 'button'; b.id = 'dpdf-continue-again';
      b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
      b.appendChild(el('span', '', t('again')));
      b.onclick = function () { open(b); };
    }
    b.hidden = false;
    if (anchor.nextSibling !== b) anchor.parentNode.insertBefore(b, anchor.nextSibling);
  }

  /* ── the result of this page ── */
  function offer(data, name, opts) {
    opts = opts || {};
    var gone = arrivedId;
    arrivedId = null;
    if (gone && pending() === gone) pending(null);
    dropHash();
    /* «from Merge PDF» is about the file that came in; once this page has its own result it goes */
    var st = document.getElementById('dpdf-continue-strip');
    if (st) st.hidden = true;
    clearTimeout(stripTimer);
    return ready.then(function (ok) {
      var step = ok && gone ? db.del(gone)['catch'](function () {}) : Promise.resolve();
      return step.then(function () {
        if (!ok || !data) return;
        last = { data: data, name: String(name || 'document.pdf'), from: String(opts.from || ''), anchor: opts.anchor || null, size: sizeOf(data), quiet: !!opts.quiet };
        return new Promise(function (res) {
          whenBody(function () { againButton(last.anchor); if (!(last.quiet && quietShut)) open(opts.focus || null); res(); });
        });
      });
    });
  }

  var api = window.DpdfContinue = {
    ready: ready,
    outName: outName,
    accept: accept,
    offer: offer,
    /* a tool that takes a file and gives no PDF calls this when its own result is out: the handed-over copy goes */
    done: function () { return offer(null); },
    forget: forget,
    open: function () { open(null); },
    ICONS: ICONS,
    MAX_AGE: MAX_AGE,
    _arrived: arrived,
    _db: db,
    _newId: newId
  };
})();
