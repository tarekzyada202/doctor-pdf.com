/* Doctor PDF — PDF page layout engine (shared by PDF→Word and PDF→Excel).
   Turns pdf.js text + operator lists into lines, paragraphs, real tables (LTR + Arabic/RTL),
   label/value info grids, separator lines and images. Extracted verbatim from pdf-to-word.html.
   Expects the page to define (as top-level let): pagesLines, pagesHLines, pagesImages — buildBlocks() reads them.
   Needs pdf.js (pdfjsLib) loaded first. ⚠️ Contains a control-character regex: edit with a Node script. */
function hx2(n){ n=Math.max(0,Math.min(255,Math.round(n))); return ('0'+n.toString(16)).slice(-2); }
function rgbHex(r,g,b){ return hx2(r)+hx2(g)+hx2(b); }
function nearBlack(hex){ if(!hex) return true; const r=parseInt(hex.slice(0,2),16),g=parseInt(hex.slice(2,4),16),b=parseInt(hex.slice(4,6),16); return r<45&&g<45&&b<45; }
/* the fill colour of each text-showing operation, in order. The colour is part of the graphics state: a restore (or the
   end of a form) brings back the colour of its save - an annual report set red for a bar inside a save and its white
   text after the restore came out red (A-041). */
function extractTextColors(ol){
  const OPS = pdfjsLib.OPS; let cur='000000'; const cols=[], stack=[];
  const nb = v => v<=1 ? v*255 : v;
  for(let i=0;i<ol.fnArray.length;i++){
    const fn=ol.fnArray[i], a=ol.argsArray[i];
    if(fn===OPS.save || fn===OPS.paintFormXObjectBegin){ stack.push(cur); }
    else if(fn===OPS.restore || fn===OPS.paintFormXObjectEnd){ if(stack.length) cur=stack.pop(); }
    else if(fn===OPS.setFillRGBColor){ cur=ArrayBuffer.isView(a)?rgbHex(a[0],a[1],a[2]):rgbHex(nb(a[0]),nb(a[1]),nb(a[2])); }
    else if(fn===OPS.setFillGray){ const v=nb(a[0]); cur=rgbHex(v,v,v); }
    else if(fn===OPS.setFillCMYKColor){ const c=a[0]>1?a[0]/255:a[0],m=a[1]>1?a[1]/255:a[1],y=a[2]>1?a[2]/255:a[2],k=a[3]>1?a[3]/255:a[3]; cur=rgbHex(255*(1-c)*(1-k),255*(1-m)*(1-k),255*(1-y)*(1-k)); }
    else if(fn===OPS.setFillColorN || fn===OPS.setFillColor){ if(a&&a.length>=3&&typeof a[0]==='number'&&typeof a[1]==='number'&&typeof a[2]==='number') cur=rgbHex(nb(a[0]),nb(a[1]),nb(a[2])); }
    else if(fn===OPS.showText || fn===OPS.showSpacedText){ cols.push(cur); }
  }
  return cols;
}

function cleanFontName(raw) {
  if (!raw) return '';
  /* legacy symbol fonts render Unicode (e.g. U+2022 bullet) as tofu boxes in Word -> use default font */
  if (/(symbol|wingdings|webdings|zapfdingbats|dingbats|marlett)/i.test(raw)) return '';
  let n = raw.replace(/^[A-Z]{6}\+/, '');           /* strip subset prefix ABCDEF+ */
  n = n.replace(/[-_,].*$/, '');                     /* drop -Bold / ,Italic etc */
  n = n.replace(/(PSMT|PS|MT|Std|Pro)$/i, '');       /* drop foundry suffixes */
  n = n.replace(/(Bold|Italic|Oblique|Regular|Light|Medium|SemiBold|Black|Heavy)$/i, '');
  n = n.trim();
  const map = {
    arial:'Arial', helvetica:'Arial', arialnova:'Arial', liberationsans:'Arial',
    times:'Times New Roman', timesnewroman:'Times New Roman', liberationserif:'Times New Roman',
    calibri:'Calibri', cambria:'Cambria', verdana:'Verdana', tahoma:'Tahoma',
    georgia:'Georgia', courier:'Courier New', couriernew:'Courier New',
    segoeui:'Segoe UI', cairo:'Cairo', tajawal:'Tajawal', amiri:'Amiri',
    simplifiedarabic:'Simplified Arabic', traditionalarabic:'Traditional Arabic',
    dubai:'Dubai', notonaskharabic:'Noto Naskh Arabic',
    sakkalmajalla:'Sakkal Majalla', arabictypesetting:'Arabic Typesetting', urdutypesetting:'Urdu Typesetting',
    akhbar:'Akhbar MT', andalus:'Andalus', aldhabi:'Aldhabi', microsoftsansserif:'Microsoft Sans Serif'
  };
  const key = n.toLowerCase().replace(/\s+/g, '');
  if (map[key]) return map[key];
  /* a PostScript name is the font's name without its spaces ("SakkalMajalla", "BookAntiqua"): Word finds a font only by
     its real name, and gave the user's SEWA form a wider stand-in font, so every label wrapped in its frame (A-041) */
  if (/^[A-Z][a-z]+(?:[A-Z][a-z]+)+$/.test(n)) return n.replace(/([a-z])([A-Z])/g, '$1 $2');
  return n;
}

function extractHLines(ol, pageW){
  const OPS = pdfjsLib.OPS; const out = [];
  for (let i = 0; i < ol.fnArray.length; i++){
    if (ol.fnArray[i] !== OPS.constructPath) continue;
    const ops = ol.argsArray[i][0], args = ol.argsArray[i][1];
    let xs = [], ys = [], k = 0;
    for (const op of ops){
      if (op === OPS.moveTo || op === OPS.lineTo){ xs.push(args[k]); ys.push(args[k+1]); k += 2; }
      else if (op === OPS.rectangle){ const x=args[k],y=args[k+1],w=args[k+2],h=args[k+3]; xs.push(x,x+w); ys.push(y,y+h); k += 4; }
      else if (op === OPS.curveTo){ k += 6; }
    }
    if (!xs.length) continue;
    const minX=Math.min.apply(null,xs), maxX=Math.max.apply(null,xs), minY=Math.min.apply(null,ys), maxY=Math.max.apply(null,ys);
    if ((maxX-minX) > (pageW||595)*0.55 && (maxY-minY) < 4) out.push({ y:(minY+maxY)/2, x0:minX, x1:maxX });
  }
  try { out.rules = extractRules(ol); } catch (e) { console.warn('extractRules', e); }   /* every drawn line, for ruled tables (buildBlocks) */
  return out;
}

/* cell text from fragments: rebuild spaces from x-gaps; visual-order Arabic -> logical (reverse, re-flip Latin runs) */
function bidiCellText(frs) {
  const chs = frs.slice().sort((a,b)=>a.x-b.x);
  const t = chs.map(c => c.str).join('');
  const ar = (t.match(/[؀-ۿ]/g)||[]).length;
  const cvis = chs.length>1 && chs[chs.length-1].x > chs[0].x;
  let toks = [];
  for (let k = 0; k < chs.length; k++) {
    if (k>0){ const g = chs[k].x - chs[k-1].x1; if ((typeof gapIsSpace === 'function') ? gapIsSpace(g / (chs[k].fs||10), chs[k].gf||0.18, chs[k-1].str0 != null ? chs[k-1].str0 : chs[k-1].str, chs[k].str0 != null ? chs[k].str0 : chs[k].str) : g > (chs[k].fs||10)*0.18) toks.push(' '); }
    toks.push(chs[k].str);
  }
  if (ar > 0 && cvis) {
    toks.reverse();
    flipLtrRuns(toks, x => x, (x, v) => v);   /* Latin words and numbers read left to right again; marks at their ends stay with the Arabic (flipLtrRuns, js/ar-text.js, A-033); two numbers with a mark between them read right to left (A-048) */
  }
  return toks.join('').replace(/\s+/g, ' ').trim();
}

/* foldPersianForms and fixRtlLigatures live in /js/ar-text.js (one copy for every tool). */

/* is this piece nothing but harakat? (a fathatan, a shadda ... drawn as a piece of its own) */
function onlyHarakat(s) {
  if (!s) return false;
  for (let k = 0; k < s.length; k++) { const c = s.charCodeAt(k); if (!((c >= 0x64B && c <= 0x65F) || c === 0x670)) return false; }
  return true;
}

function pageToLines(page, content, pageW, colors) {
  const gapF = (typeof wordGapFactor === 'function') ? wordGapFactor(content) : 0.18;   /* how wide a gap is a space on this page (js/ar-text.js) */
  /* 1) collect non-rotated chunks with position + width + style */
  const raw = [];
  const shownCount = content.items.filter(it => it.str !== undefined && it.str !== '').length;
  const useColor = !!(colors && colors.length === shownCount);
  let colorIdx = 0;
  for (const it of content.items) {
    if (it.str === undefined) continue;
    let color = '000000';
    if (it.str !== '') { color = useColor ? (colors[colorIdx] || '000000') : '000000'; colorIdx++; }
    const t = it.transform;
    /* skip rotated watermarks, but KEEP italic/sheared text (italic = c-skew without b-rotation) */
    const sx0 = Math.hypot(t[0], t[1]) || 1;
    const rotAmt = Math.abs(t[1]) / sx0;                        /* rotation: sin(theta), 0..1 */
    const shearAmt = Math.abs(t[2]) / (Math.abs(t[3]) || sx0);  /* italic shear: tan(slant) */
    if (rotAmt > 0.15 || shearAmt > 0.6) continue;
    const skewItal = shearAmt > 0.15;                           /* faux-italic via matrix skew */
    /* characters XML 1.0 forbids never reach the .docx / .xlsx (A-065: a book's ToUnicode map gives U+FFFF round its list
       numbers, and Word will not open a document that holds one): the C0 controls but tab / line feed / carriage return,
       U+FFFE, U+FFFF and a surrogate standing alone; DEL too */
    const str = (it.str.normalize ? it.str.normalize('NFKC') : it.str)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
    if (str === '') continue; /* spacing is rebuilt from x-gaps below */
    const fs = Math.abs(t[3]) || Math.abs(t[0]) || it.height || 12;
    let fname = '';
    try { const f = page.commonObjs.get(it.fontName); fname = (f && f.name) || ''; } catch(e) {}
    raw.push({
      str: str, x: t[4], y: t[5], w: it.width || 0, fs: fs,
      fam: cleanFontName(fname), color: color,
      bold: /bold|black|heavy|semib|demib/i.test(fname),
      ital: /italic|oblique/i.test(fname) || skewItal
    });
  }
  /* 2) group chunks into lines by y proximity */
  raw.sort((a, b) => (b.y - a.y) || (a.x - b.x));
  const lines = [];
  let cur = null;
  for (const r of raw) {
    if (!cur || Math.abs(r.y - cur.y) > Math.max(2, r.fs * 0.5)) {
      cur = { chunks: [], y: r.y, fs: r.fs };
      lines.push(cur);
    }
    cur.chunks.push(r);
    if (r.fs > cur.fs) cur.fs = r.fs;
  }
  /* 3) per line: order L->R, rebuild missing spaces from x-gaps, record extents */
  const out = [];
  for (const ln of lines) {
    ln.chunks.sort((a, b) => a.x - b.x);
    /* a haraka piece standing inside a word's box goes into the word, after its letter (js/ar-text.js, A-028 c) */
    if (typeof placeHarakat === 'function') ln.chunks = placeHarakat(ln.chunks);
    /* where a cell of a table row starts (x between the two cells): fixVisualArabic turns no Latin / number run across it (cellCuts, js/ar-text.js, A-040) */
    if (typeof cellCuts === 'function') {
      const cut = cellCuts(ln.chunks, 'fs'); let end = -Infinity; ln.cutXs = [];
      ln.chunks.forEach((c, i) => { if (cut[i]) ln.cutXs.push((end + c.x) / 2); if (c.str.trim()) end = Math.max(end, c.x + c.w); });
    }
    const runs = [];
    for (let i = 0; i < ln.chunks.length; i++) {
      const c = ln.chunks[i];
      /* A piece that is only harakat does not open or close a gap: the gap is measured from the last piece that has a
         letter (pc), and its space is written on the far side of the harakat from the piece they sit on. Measured from
         the haraka itself, the room it stands in became a space inside the word ("yawman" read "yaw", space, "man"). */
      if (i > 0 && !onlyHarakat(c.str)) {
        let b = i - 1; while (b > 0 && onlyHarakat(ln.chunks[b].str)) b--;
        if (onlyHarakat(ln.chunks[b].str)) b = i - 1;                      /* nothing but harakat before this piece */
        const pc = ln.chunks[b];
        const gap = c.x - (pc.x + pc.w);
        let last = runs[runs.length - 1];
        if (b < i - 1) {
          const m0 = ln.chunks[b + 1], m1 = ln.chunks[i - 1];
          if ((m0.x - (pc.x + pc.w)) > (c.x - (m1.x + m1.w))) last = runs[b];   /* the harakat sit on this piece: the space goes before them */
        }
        const had = last ? last.str : null;
        if (gap > c.fs * 4 && last && !/[؀-ۿ]/.test(pc.str) && !/[؀-ۿ]/.test(c.str)) last.str = last.str.replace(/ +$/, '') + ' '.repeat(Math.max(2, Math.min(6, Math.round(gap / (c.fs * 2)))));
        if (((typeof gapIsSpace === 'function') ? gapIsSpace(gap / c.fs, gapF, pc.str0 != null ? pc.str0 : pc.str, c.str0 != null ? c.str0 : c.str) : gap > c.fs * 0.18) && last && !/\s$/.test(last.str) && !/^\s/.test(c.str)) last.str += ' ';
        if (last && last.str !== had) last.gapSp = last.str.length - last.str.replace(/ +$/, '').length;   /* spaces at its end that stand for the gap to the next piece (fixVisualArabic moves them when it turns the line round) */
      }
      var _str = c.str;
      if (_str.length > 0 && _str.trim() === "" && c.w > c.fs * 1.4) {
        var _n = Math.round(c.w / (c.fs * 0.9));
        _str = " ".repeat(Math.max(2, Math.min(6, _n)));
      }
      runs.push({ str: _str, bold: c.bold, ital: c.ital, fs: c.fs, fam: c.fam, color: c.color, x: c.x });
    }
    /* a space typed in English mode, drawn on the far side of the Latin word (fixTypedSpaces, js/ar-text.js, A-034): the gap spaces sit at the end of the piece on the left (gapSp) */
    if (typeof fixTypedSpaces === 'function' && ln.chunks.length > 2) {
      const at = ln.chunks.map((c, i) => i > 0 && (runs[i - 1].gapSp || 0) > 0), was = at.slice();
      if (fixTypedSpaces(ln.chunks, at, 'fs')) at.forEach((v, i) => {
        if (v === was[i]) return;
        const r = runs[i - 1];
        if (v) { r.str += ' '; r.gapSp = (r.gapSp || 0) + 1; } else { r.str = r.str.slice(0, r.str.length - (r.gapSp || 0)); r.gapSp = 0; }
      });
    }
    ln.runs = runs;
    ln.x0 = ln.chunks[0].x;
    ln.x1 = Math.max.apply(null, ln.chunks.map(c => c.x + c.w));
    ln.pageW = pageW || 0;
    /* split the line into CELLS at large (column) gaps for table detection */
    const cells = [];
    let cell = null;
    for (let k = 0; k < ln.chunks.length; k++) {
      const c = ln.chunks[k];
      if (cell && (c.x - cell.x1) > Math.max(c.fs * 2.0, 16)) { cells.push(cell); cell = null; }
      if (!cell) { cell = { x0: c.x, x1: c.x + c.w, chunks: [c] }; }
      else { cell.chunks.push(c); cell.x1 = c.x + c.w; }
    }
    if (cell) cells.push(cell);
    cells.forEach(cl => {
      cl.frags = cl.chunks.map(c => ({ str: c.str, str0: c.str0, x: c.x, x1: c.x + (c.w||0), fs: c.fs, gf: gapF }));
      cl.str = bidiCellText(cl.frags);
      delete cl.chunks;
    });
    ln.cells = cells;
    ln.frags = ln.chunks.map(c => ({ str: c.str, str0: c.str0, x: c.x, x1: c.x + (c.w||0), fs: c.fs, gf: gapF, fam: c.fam, bold: c.bold, ital: c.ital }));
    delete ln.chunks;
    if (ln.runs.some(r => r.str.trim() !== '')) out.push(ln);
  }
  out.forEach(l => fixVisualArabic(l));
  /* in a file that writes its brackets mirrored they are turned round (bracketsMirrored, fixBrackets: js/ar-text.js, A-038) */
  const turnBrackets = typeof bracketsMirrored === 'function' && bracketsMirrored(out.map(l => l.runs.map(r => r.str).join('')), docKeyOf(content));
  out.forEach(l => { if (turnBrackets) { fixRunBrackets(l.runs, 'str'); l.brTurn = true; l.cells.forEach(c => { c.str = fixBrackets(c.str); }); } mergeRuns(l); });   /* the cells of a table too (A-056) */
  return out;
}

/* merge adjacent same-style chunks into single runs */
function mergeRuns(line) {
  const merged = [];
  line.runs.forEach(r => {
    const prev = merged[merged.length-1];
    if (prev && prev.bold === r.bold && prev.ital === r.ital && prev.fam === r.fam && prev.color === r.color && Math.abs(prev.fs - r.fs) < 0.6) {
      prev.str += r.str;
    } else {
      merged.push(r);
    }
  });
  line.runs = merged;
}

/* Legacy Arabic PDFs store glyph chunks in VISUAL (left-to-right) order.
   For Arabic-dominant lines whose chunks advance left→right (x increasing),
   reverse the chunk order to restore logical reading order. Modern PDFs emit
   Arabic logically (x decreasing) and are left untouched. */
function fixVisualArabic(line) {
  if (line.runs.length < 2) return;
  const text = line.runs.map(r=>r.str).join('');
  const arab = (text.match(/[؀-ۿ]/g)||[]).length;
  if (arab === 0) return;
  const xs = line.runs.map(r=>r.x).filter(v=>typeof v === 'number');
  /* only legacy VISUAL-order lines (chunks advance left->right) need reordering */
  if (!(xs.length > 1 && xs[xs.length-1] > xs[0])) return;
  /* A gap is written as spaces at the END of the piece on its left (gapSp, set in pageToLines). Turned round together with
     that piece, the space lands on the far side of the word: the first two words of the line glued and a space left at the
     end of it (A-030). So it becomes a piece of its own, placed between the two pieces it separates. A space that is part
     of a piece's own text stays where the file put it. */
  const src = [];
  line.runs.forEach((run, k) => {
    const nx = line.runs[k + 1], n = run.gapSp || 0;
    if (n > 0 && nx && typeof run.x === 'number' && typeof nx.x === 'number' && nx.x > run.x && run.str.length > n) {
      src.push(Object.assign({}, run, { str: run.str.slice(0, -n), gapSp: 0 }));
      src.push(Object.assign({}, run, { str: run.str.slice(-n), x: (run.x + nx.x) / 2, gapSp: 0 }));
    } else src.push(run);
  });
  (line.cutXs || []).forEach(x => src.push({ str: '', x: x, cut: true }));   /* where a table cell starts (pageToLines, A-040) */
  /* reverse to logical base-RTL order (rightmost chunk reads first) */
  const r = src.sort((a,b)=>(typeof b.x==='number'?b.x:-Infinity)-(typeof a.x==='number'?a.x:-Infinity));
  /* bidi: Latin words and numbers read left to right again, never across a cell gap; marks at their ends stay with the Arabic (flipLtrRunsInCells, js/ar-text.js, A-033 / A-040) */
  const setStr = (x, v) => Object.assign({}, x, { str: v });   /* a piece holding a number and a mark may read in another order (A-048) */
  if (typeof flipLtrRunsInCells === 'function') flipLtrRunsInCells(r, x => x.str, x => !!x.cut, setStr); else flipLtrRuns(r, x => x.str, setStr);
  /* two cells never touch. A piece that carries its own space at its end («AL ATEEN VILLA ») keeps it on its far side once
     the line is turned round, and the cell after it no longer reaches across to be turned with it, so «296» and «AL» met:
     «296AL ATEEN VILLA» (the user's account statement, 2026-12-03, right after A-040). A cell start with no space on
     either side becomes one space, styled like the piece before it. */
  r.forEach((x, k) => {
    if (!x.cut) return;
    let a = null, b = null;
    for (let j = k - 1; j >= 0 && !a; j--) if (!r[j].cut && r[j].str) a = r[j];
    for (let j = k + 1; j < r.length && !b; j++) if (!r[j].cut && r[j].str) b = r[j];
    if (a && b && !/\s$/.test(a.str) && !/^\s/.test(b.str)) Object.assign(x, a, { str: ' ', x: x.x, cut: true });
  });
  line.runs = r.filter(x => !x.cut || x.str).map(x => { if (!x.cut) return x; const y = Object.assign({}, x); delete y.cut; return y; });
}

// ══════════════════════════════════════════
// PARAGRAPH BUILDING
// ══════════════════════════════════════════
function lineText(ln){ return ln.runs.map(r=>r.str).join(''); }


/* 1-D clustering of values within a tolerance -> array of cluster centers */
function cluster1D(vals, tol) {
  const s = vals.slice().sort((a,b)=>a-b);
  const groups = []; let g = null;
  for (const v of s) {
    if (g && (v - g.last) <= tol) { g.sum += v; g.n++; g.last = v; }
    else { g = { sum: v, n: 1, last: v }; groups.push(g); }
  }
  return groups.map(g => g.sum / g.n);
}

/* detect a 2-column label|value info grid (quote header: Client | شركة...) -> {startIdx,endIdx,rows} */
function detectInfoGrid(lines){
  const raw = [];
  for (let i = 0; i < lines.length; i++){
    const cs = lines[i].cells || [];
    if (cs.length === 2 && (cs[1].x0 - cs[0].x0) > 60 && cs[0].str.trim() && cs[1].str.trim()) raw.push(i);
  }
  if (raw.length < 3) return null;
  const med = arr => { const a = arr.slice().sort((x,y)=>x-y); return a[Math.floor(a.length/2)]; };
  const labelColX = med(raw.map(i => lines[i].cells[0].x0));
  const valColX   = med(raw.map(i => lines[i].cells[1].x0));
  if (valColX - labelColX < 60) return null;
  const inLabel = x => Math.abs(x - labelColX) <= 40;
  const isVal = i => { const cs = lines[i].cells || []; return cs.length>=1 && cs.length<=2 && lineText(lines[i]).trim() && cs.every(c => c.x0 >= labelColX + 45); };
  /* seed at the first label-column 2-cell row (excludes stray right-aligned 2-cell lines like a total) */
  const cand = raw.filter(i => inLabel(lines[i].cells[0].x0));
  if (cand.length < 3) return null;
  let s = cand[0], e = cand[0];
  /* extend forward only, contiguously; STOP at any >=3-cell line (a real material table) */
  while (e + 1 < lines.length) {
    const ni = e + 1, cs = lines[ni].cells || [];
    if (cs.length > 2 || !lineText(lines[ni]).trim()) break;
    if (cand.indexOf(ni) >= 0 || isVal(ni) || inLabel(cs[0].x0)) e = ni; else break;
  }
  const labels = [], vals = [];
  for (let i = s; i <= e; i++){
    const cs = lines[i].cells || [];
    if (cs.length > 2) continue;
    if (inLabel(cs[0].x0)){
      labels.push({ y: lines[i].y, label: cs[0].str.trim(), val: [] });
      for (let k = 1; k < cs.length; k++) if (cs[k].str.trim()) vals.push({ y: lines[i].y, str: cs[k].str.trim() });
    } else if (cs.every(c => c.x0 >= labelColX + 45)) {
      for (const c of cs) if (c.str.trim()) vals.push({ y: lines[i].y, str: c.str.trim() });
    }
  }
  /* an info grid is SMALL with SHORT field-name labels — reject data tables / 2-col page layouts */
  if (labels.length < 3 || labels.length > 8) return null;
  /* a real info grid is DENSE (mostly label/value rows); reject sparse false-positives (e.g. an Arabic certificate body) */
  if ((e - s + 1) > labels.length * 2) return null;
  const medLabelLen = med(labels.map(L => L.label.length));
  if (medLabelLen > 16 || labels.some(L => L.label.length > 34)) return null;
  labels.sort((a,b) => b.y - a.y);
  vals.forEach(v => { let best=null, bd=1e9; labels.forEach(L => { const d=Math.abs(L.y-v.y); if (d<bd){ bd=d; best=L; } }); if (best && bd <= 24) best.val.push(v); });
  const rows = labels.map(L => { L.val.sort((a,b)=>b.y-a.y); return [L.label, L.val.map(v=>v.str).join(' ')]; });
  return { startIdx: s, endIdx: e, rows };
}

/* build an ordered list of paragraph + table blocks for the whole document */
async function extractImages(ol, page, vp){
  const OPS = pdfjsLib.OPS;
  const mul = (m,t)=>[m[0]*t[0]+m[2]*t[1], m[1]*t[0]+m[3]*t[1], m[0]*t[2]+m[2]*t[3], m[1]*t[2]+m[3]*t[3], m[0]*t[4]+m[2]*t[5]+m[4], m[1]*t[4]+m[3]*t[5]+m[5]];
  const getObj = (id)=>{ try{ if(page.objs.has(id)) return page.objs.get(id); }catch(e){} return null; }; /* sync: skip images not immediately ready — never hang on a callback */
  const contentW = 600;
  const out = [];
  let ctm = [1,0,0,1,0,0]; const stack = [];
  for (let k=0;k<ol.fnArray.length;k++){
    const fn = ol.fnArray[k], a = ol.argsArray[k];
    if (fn===OPS.save) stack.push(ctm.slice());
    else if (fn===OPS.restore) ctm = stack.pop() || [1,0,0,1,0,0];
    else if (fn===OPS.transform) ctm = mul(ctm, a);
    else if (fn===OPS.paintImageXObject || fn===OPS.paintJpegXObject){
      try{
        const o = getObj(a[0]); if(!o || !o.bitmap) continue;
        const pw = Math.hypot(ctm[0],ctm[1]), ph = Math.hypot(ctm[2],ctm[3]);
        if (pw < 24 || ph < 24) continue;                 /* skip tiny icons/spacers/rules */
        const top = ctm[5] + ph;                          /* pdf-space top (bottom-up) */
        const bm = o.bitmap;
        const scale = 2;                                   /* ~144dpi for crisp Word output */
        const cw = Math.max(1, Math.round(pw*scale)), chh = Math.max(1, Math.round(ph*scale));
        const cv = document.createElement('canvas'); cv.width = cw; cv.height = chh;
        cv.getContext('2d').drawImage(bm, 0, 0, cw, chh);
        const blob = await new Promise(r=>cv.toBlob(r,'image/png'));
        if (!blob) continue;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const dataUrl = await new Promise(r=>{ const fr=new FileReader(); fr.onload=()=>r(fr.result); fr.readAsDataURL(blob); });
        let dispW = Math.round(pw*96/72); if (dispW>contentW) dispW = contentW;
        const dispH = Math.max(1, Math.round(dispW*ph/pw));
        out.push({ bytes, dataUrl, top, bottom: ctm[5], x: ctm[4], w: pw, h: ph, dispW, dispH });
      }catch(e){}
    }
  }
  return out;
}

/* ── Pages that are a picture with text on top (A-041, 2026-12-04) ──────────────────────────────────────────────────
   The Sharjah Municipality certificate is ONE picture of the empty form (lines, labels, logo) with the values written on
   it as text; the user's account statement has a watermark under its table. PDF→Word used to put every picture between
   two paragraphs, so the form came out as a small empty picture with its values listed under it, and the watermark split
   the table. Measured on the 46 test files (other-readers/bg-images.js): 102 pages in 9 files have a picture over 80% of
   the page with visible text on it - not only forms: book covers, a novel whose every page is a decorated picture, an
   annual report with white text on dark photos, and also documents with a light template behind 1,200-3,200 characters
   of paragraphs; 41 pages in 14 files have a smaller picture with text on it (watermarks, letterhead bands, figures with
   their labels drawn as text).
   pageBackdrop decides, page by page:
     exact  - the page is laid out as on paper (exactFrames + renderBackdrop): a picture over 80% of the page with light
              text on it (fewer than 1,000 letters: forms, certificates, covers, designed pages), or a file of at most 3
              pages (a letter, a statement, a form) whose text is drawn on a picture;
     behind - the pictures that go behind the flowing text at their place on the page: one over 80% of the page with text
              on it, or one that a line of text runs across the edge of (a watermark or a background - a figure with its
              labels inside it stays a figure between the paragraphs).
   A page whose text is mostly invisible (a scan with an OCR layer, text render mode 3 / 7) is left as it was. */
function textHiddenShare(ol) {
  const O = pdfjsLib.OPS, st = [];
  let mode = 0, all = 0, hid = 0;
  for (let k = 0; k < ol.fnArray.length; k++) {
    const f = ol.fnArray[k];
    if (f === O.save) st.push(mode);
    else if (f === O.restore) mode = st.length ? st.pop() : 0;
    else if (f === O.setTextRenderingMode) mode = ol.argsArray[k][0];
    else if (f === O.showText || f === O.showSpacedText) { all++; if (mode === 3 || mode === 7) hid++; }
  }
  return all ? hid / all : 0;
}
function pageBackdrop(images, lines, pageW, pageH, nPages, hiddenShare) {
  const chars = lines.reduce((n, l) => n + lineText(l).replace(/\s/g, '').length, 0);
  const res = { exact: false, chars: chars, behind: new Set() };
  if (!lines.length || hiddenShare > 0.5 || !(pageW > 0 && pageH > 0)) return res;
  images.forEach((im, i) => {
    const x0 = im.x, x1 = im.x + (im.w || 0), share = (im.w || 0) * (im.top - im.bottom) / (pageW * pageH);
    const on = lines.filter(l => l.y >= im.bottom - 1 && l.y <= im.top + 1 && l.x1 > x0 && l.x0 < x1);
    if (!on.length) return;
    if (share >= 0.8 && chars < 1000) res.exact = true;
    if (share >= 0.8 || (share >= 0.05 && on.some(l => l.x0 < x0 - 2 || l.x1 > x1 + 2))) res.behind.add(i);
  });
  if (nPages <= 3 && res.behind.size) res.exact = true;
  return res;
}
/* the text of a page laid out as on paper: one frame per group of text of every line, top to bottom (right to left on a
   right-to-left page). A line is cut wherever its ink leaves a gap wider than one em (and 6 pt), measured from the end
   of all the ink so far: a word space is about a quarter of an em, so only the room the page left on purpose is cut.
   A cell gap (2 em, cellCuts) is not enough here: the certificate writes "912" and "2011" 1.4 em apart with a slash
   DRAWN between them (part of the picture behind); one frame "2011 912" put 912 on top of the slash. A line of one
   group keeps its runs (bold, colour and every Arabic fix); a group of a longer line takes its text from its pieces
   (bidiCellText, as table cells do). */
function frameCuts(fr) {
  const cut = fr.map(() => false);
  let end = -Infinity;
  fr.forEach((f, i) => {
    if (!f.str.trim() || (typeof harakatOnly === 'function' && harakatOnly(f.str))) return;
    if (end > -Infinity && f.x - end > Math.max(f.fs || 12, 6)) cut[i] = true;
    end = Math.max(end, f.x1);
  });
  return cut;
}
/* a line's pieces with the ends of their ink, from the glyphs the page draws (pageGlyphs, js/ar-text.js). pdf.js counts
   the spaces of a piece in its width, and some files draw two cells as ONE piece with a wide space between: the user's
   account statement draws "AED 3,000.00 BENDING" (two columns) as one piece and "2914" with two spaces 8 pt wide each,
   whose end touched the Arabic cell next to it. A piece without Arabic letters is cut into its words, each at its own
   ink, when its glyphs show as many words as its text (each word but the last keeps its space: a Sakkal Majalla space
   is 0.15 em, narrower than the page's word gap, and "(Internal decoration work)" came out glued); any other piece
   keeps its text and is trimmed to its ink. */
/* the colour most of these glyphs are filled with (coverGlyphs gives g.col), or undefined */
function mostCol(gs) {
  const n = {};
  let best, top = 0;
  gs.forEach(g => { if (g.col) { n[g.col] = (n[g.col] || 0) + 1; if (n[g.col] > top) { top = n[g.col]; best = g.col; } } });
  return best;
}
function inkFrags(ln, gl) {
  const out = [];
  (ln.frags || []).forEach(f => {
    if (!gl || !f.str || !f.str.trim()) { out.push(f); return; }
    const fs = f.fs || 12, tol = Math.max(0.5, fs * 0.05);
    const gs = gl.filter(g => g.flat && Math.abs(g.y - ln.y) <= fs * 0.3 && g.x >= f.x - tol && g.x <= f.x1 + tol);
    const ink = gs.filter(g => !g.ws && g.u.trim() && g.w > 0);
    if (!ink.length) { out.push(f); return; }
    const words = f.str.trim().split(/\s+/);
    if (words.length > 1 && !/[؀-ۿ]/.test(f.str)) {
      const groups = [];
      let cur = null;
      gs.forEach(g => {
        if (g.ws || !g.u.trim()) { cur = null; return; }
        if (!cur) groups.push(cur = { x0: g.x, x1: g.x + g.w, cov: !!g.cov, gs: [g] });
        else { cur.x0 = Math.min(cur.x0, g.x); cur.x1 = Math.max(cur.x1, g.x + g.w); cur.cov = cur.cov && !!g.cov; cur.gs.push(g); }
      });
      if (groups.length === words.length) {
        words.forEach((w, k) => { const s = k < words.length - 1 ? w + ' ' : w;
          out.push(Object.assign({}, f, { str: s, str0: s, x: groups[k].x0, x1: Math.max(groups[k].x1, groups[k].x0), cov: groups[k].cov, col: mostCol(groups[k].gs) })); });
        return;
      }
    }
    const x0 = Math.min.apply(null, ink.map(g => g.x)), x1 = Math.max.apply(null, ink.map(g => g.x + g.w));
    out.push(Object.assign({}, f, { x: x0, x1: Math.max(x1, x0), cov: ink.every(g => g.cov), col: mostCol(ink) }));
  });
  return out;
}
/* the look most of a group's letters are drawn in (font, weight, slant, size; counted by letters) and its biggest size:
   the groups of one line can be in different fonts and sizes, and each frame keeps its own (a form's «7» drawn in
   Sakkal Majalla took the Arial of the Arabic label beside it, 2026-12-04) */
function groupStyle(G) {
  const n = {};
  let best = null, top = 0, big = 0;
  G.forEach(f => {
    big = Math.max(big, f.fs || 0);
    if (f.fam === undefined) return;
    const k = [f.fam, !!f.bold, !!f.ital, f.fs].join('|'), c = f.str.trim().length;
    n[k] = (n[k] || 0) + c;
    if (n[k] > top) { top = n[k]; best = f; }
  });
  return best ? { fam: best.fam, bold: best.bold, ital: best.ital, fs: best.fs, big: big } : null;
}
function exactFrames(lines, rtlPage, gl) {
  const frames = [];
  /* text a picture drawn after it covers is not on the paper (coverGlyphs): it gets no frame - unless it is most of a
     page full of text (a scan drawn over its own text layer), which keeps every frame as before */
  const ink = gl ? gl.filter(g => !g.ws && g.u.trim() && g.w > 0) : [], nCov = ink.filter(g => g.cov).length;
  const dropCov = nCov > 0 && !(nCov >= 200 && nCov > ink.length / 2);
  lines.slice().sort((a, b) => b.y - a.y).forEach(ln => {
    const all = inkFrags(ln, gl).filter(f => f.str);
    const fr = dropCov ? all.filter(f => !f.cov) : all;
    if (!fr.some(f => f.str.trim())) return;
    const cut = frameCuts(fr);
    const groups = [[]];
    fr.forEach((f, i) => { if (cut[i]) groups.push([]); groups[groups.length - 1].push(f); });
    const cells = groups.filter(g => g.some(f => f.str.trim()));
    const st = ln.runs.find(r => r.str.trim()) || ln.runs[0] || {};
    const one = cells.length === 1 && fr.length === all.length;   /* a line with a covered piece takes its text from what is left */
    const row = cells.map(G => {
      const g = G.filter(f => f.str.trim());
      let runs, gst = null;
      if (one) {
        runs = ln.runs.map(r => ({ str: r.str, bold: r.bold, ital: r.ital, fam: r.fam, color: r.color, fs: r.fs }));
        while (runs.length && !runs[0].str.trim()) runs.shift();
        while (runs.length && !runs[runs.length - 1].str.trim()) runs.pop();
        if (runs.length) { runs[0].str = runs[0].str.replace(/^\s+/, ''); runs[runs.length - 1].str = runs[runs.length - 1].str.replace(/\s+$/, ''); }
      } else {
        /* the line's runs had their brackets turned (a file that writes them mirrored, A-038): so does each group of it */
        const t = bidiCellText(G), s0 = (gst = groupStyle(g)) || st;
        runs = [{ str: ln.brTurn && typeof fixBrackets === 'function' ? fixBrackets(t) : t, bold: s0.bold, ital: s0.ital, fam: s0.fam, color: st.color, fs: s0.fs || st.fs || ln.fs }];
      }
      /* the colour the page fills this text with, when the runs have one colour (extractTextColors matches colours by
         counting pieces, which fails on most designed pages): white letters on a photo stay white */
      const cn = {};
      g.forEach(f => { if (f.col) cn[f.col] = (cn[f.col] || 0) + f.str.trim().length; });
      const fcol = Object.keys(cn).sort((a, b) => cn[b] - cn[a])[0];
      if (fcol && new Set(runs.map(r => r.color || '000000')).size === 1) runs.forEach(r => { r.color = fcol; });
      const text = runs.map(r => r.str).join('');
      return { runs: runs, text: text, x0: Math.min.apply(null, g.map(f => f.x)), x1: Math.max.apply(null, g.map(f => f.x1)),
               y: ln.y, fs: (gst && gst.big) || ln.fs || st.fs || 11, rtl: /[؀-ۿ]/.test(text) };
    }).filter(c => c.text.trim());
    row.sort((a, b) => rtlPage ? b.x1 - a.x1 : a.x0 - b.x0);
    row.forEach(c => frames.push(c));
  });
  return frames;
}
/* the glyphs a picture drawn AFTER them covers (A-041): they are not on the paper. An annual report (0004536) draws its
   running header first and then a photo over the whole page; laid out as on paper, the header stood black on the photo.
   coverGlyphs(ol, gl, page) marks g.cov on each glyph of gl (pageGlyphs(ol), in drawing order) whose middle lies on a
   later picture where it is opaque (alpha 0.75 or more: a stamp or logo with a see-through background hides nothing).
   A picture whose pixels cannot be read covers nothing. It also gives each glyph its fill colour (g.col, "rrggbb"):
   the colour of a piece is otherwise matched by counting pieces (extractTextColors), which fails on most designed
   pages - the report's white title on its cover photo came out black. Returns gl. */
function coverGlyphs(ol, gl, page) {
  if (!ol || !gl || !gl.length || !page) return gl;
  const O = pdfjsLib.OPS;
  const mul = (a, b) => [a[0]*b[0] + a[2]*b[1], a[1]*b[0] + a[3]*b[1], a[0]*b[2] + a[2]*b[3], a[1]*b[2] + a[3]*b[3], a[0]*b[4] + a[2]*b[5] + a[4], a[1]*b[4] + a[3]*b[5] + a[5]];
  const nb = v => v <= 1 ? v * 255 : v, c01 = v => v > 1 ? v / 255 : v;
  let ctm = [1, 0, 0, 1, 0, 0], gi = 0, col = '000000';
  const st = [], pics = [];
  const objOf = id => { try { return page.objs.has(id) ? page.objs.get(id) : (page.commonObjs.has(id) ? page.commonObjs.get(id) : null); } catch (e) { return null; } };
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i], a = ol.argsArray[i];
    if (fn === O.save) st.push([ctm, col]);
    else if (fn === O.restore) { const s = st.pop(); if (s) { ctm = s[0]; col = s[1]; } }
    else if (fn === O.transform) ctm = mul(ctm, a);
    else if (fn === O.paintFormXObjectBegin) { st.push([ctm, col]); if (Array.isArray(a[0]) && a[0].length === 6) ctm = mul(ctm, a[0]); }
    else if (fn === O.paintFormXObjectEnd) { const s = st.pop(); if (s) { ctm = s[0]; col = s[1]; } }
    else if (fn === O.setFillRGBColor) col = ArrayBuffer.isView(a) ? rgbHex(a[0], a[1], a[2]) : rgbHex(nb(a[0]), nb(a[1]), nb(a[2]));   /* pdf.js 3.11: 0-255 */
    else if (fn === O.setFillGray) { const v = nb(a[0]); col = rgbHex(v, v, v); }
    else if (fn === O.setFillCMYKColor) { const k = c01(a[3]); col = rgbHex(255 * (1 - c01(a[0])) * (1 - k), 255 * (1 - c01(a[1])) * (1 - k), 255 * (1 - c01(a[2])) * (1 - k)); }
    else if (fn === O.showText) { if (Array.isArray(a[0])) a[0].forEach(c => { if (c && typeof c === 'object') { if (gl[gi]) gl[gi].col = col; gi++; } }); }
    else if ((fn === O.paintImageXObject || fn === O.paintInlineImageXObject) && gi) {
      const img = fn === O.paintInlineImageXObject ? a[0] : objOf(a[0]);
      if (img) pics.push({ gi: Math.min(gi, gl.length), m: ctm, img: img });
    }
  }
  pics.forEach(p => {
    const alpha = imageAlpha(p.img);
    const [a, b, c, d, e, f] = p.m, det = a * d - b * c;
    if (!alpha || !det) return;
    for (let j = 0; j < p.gi; j++) {
      const g = gl[j];
      if (g.cov) continue;
      const cx = g.x + g.w / 2, cy = g.y + (g.fs || 10) * 0.35;
      const u = (d * (cx - e) - c * (cy - f)) / det, v = (-b * (cx - e) + a * (cy - f)) / det;
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1 && alpha(u, 1 - v) >= 0.75) g.cov = true;
    }
  });
  return gl;
}
/* how opaque a picture pdf.js decoded is at (u, t) - 0..1 across and down from its top left - or null when unknown */
function imageAlpha(img) {
  const W = img.width, H = img.height;
  if (!(W > 0 && H > 0)) return null;
  if (img.bitmap) {
    const w = Math.min(W, 256), h = Math.min(H, 256), cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const cx = cv.getContext('2d');
    try { cx.drawImage(img.bitmap, 0, 0, w, h); } catch (e) { return null; }
    const px = cx.getImageData(0, 0, w, h).data;
    return (u, t) => px[(Math.min(h - 1, Math.floor(t * h)) * w + Math.min(w - 1, Math.floor(u * w))) * 4 + 3] / 255;
  }
  if (img.data && img.kind === 3) {          /* RGBA_32BPP */
    const px = img.data;
    return (u, t) => px[(Math.min(H - 1, Math.floor(t * H)) * W + Math.min(W - 1, Math.floor(u * W))) * 4 + 3] / 255;
  }
  if (img.data && (img.kind === 1 || img.kind === 2)) return () => 1;   /* 1-bit grey or RGB: no see-through */
  return null;
}
/* a picture of the page without its text (pdf.js draws the letters of a loaded font with fillText; a canvas whose
   fillText / strokeText do nothing keeps every line, box, logo, stamp and signature and drops only the text) */
async function renderBackdrop(page, vp) {
  const s = Math.min(200 / 72, 2400 / Math.max(vp.width, vp.height));
  const v = page.getViewport({ scale: s }), cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(v.width)); cv.height = Math.max(1, Math.round(v.height));
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.fillText = function () {}; ctx.strokeText = function () {};
  await page.render({ canvasContext: ctx, viewport: v }).promise;
  const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85));
  if (!blob) throw new Error('no backdrop');
  return { bytes: new Uint8Array(await blob.arrayBuffer()), url: URL.createObjectURL(blob) };
}

/* ── geometric multi-column table reconstructor ──
   groups fragments into a real grid (columns by x-cluster, rows by y-band),
   so reflowed/wrapped multi-column tables rebuild correctly. */
function fragGroups(l){
  const fr=(l.frags||[]).filter(f=>f.str.trim()!=="").sort((a,b)=>a.x-b.x);
  const g=[]; let cur=null;
  fr.forEach(f=>{ if(cur && f.x-cur.x1 > l.fs*2){ g.push(cur); cur=null; } if(!cur) cur={x:f.x,x1:f.x1}; else cur.x1=f.x1; });
  if(cur) g.push(cur); return g;
}
/* Arabic / bidi table region -> grid built from line CELLS (their text is already bidi-fixed).
   rows = y-bands (wrapped lines merge), columns = overlapping x-ranges, RTL-aware order */
function tableFromCells(reg){
  const fsz=reg[0].fs||11;
  const bands=[]; let cur=null, lastY=null;
  reg.forEach(l=>{ if(!cur || lastY-l.y > fsz*1.5){ cur={lines:[]}; bands.push(cur); } cur.lines.push(l); lastY=l.y; });
  if(bands.length<3) return null;
  /* per band: merge cells of wrapped lines that overlap horizontally */
  const mergeBands=(cellsOf)=>bands.forEach(b=>{
    const cs=[];
    b.lines.forEach(l=>cellsOf(l).forEach(c=>{ if(!c.str.trim()) return;
      const m=cs.find(k=>c.x0<=k.x1 && c.x1>=k.x0);
      if(m){ m.x0=Math.min(m.x0,c.x0); m.x1=Math.max(m.x1,c.x1); m.parts.push({y:l.y,x1:c.x1,str:c.str}); }
      else cs.push({x0:c.x0,x1:c.x1,parts:[{y:l.y,x1:c.x1,str:c.str}]});
    }));
    b.cells=cs;
  });
  mergeBands(l=>l.cells||[]);
  const pad=Math.max(fsz*0.6,4);
  let cols=tableColumns(bands.filter(b=>b.cells.length>=2),pad);
  /* a line cell covering 2+ columns (numbers jammed together) is split by its fragments' columns */
  const splitCells=l=>{ const outC=[]; (l.cells||[]).forEach(c=>{
    const over=cols.filter(k=>Math.min(c.x1,k.x1)-Math.max(c.x0,k.x0)>2);
    if(over.length<2 || !c.frags || c.frags.length<2){ outC.push(c); return; }
    /* split only at real gaps (> 1 em), never inside a word */
    const runs=[]; c.frags.filter(f=>f.str.trim()).sort((a,b)=>a.x-b.x).forEach(f=>{ const r=runs[runs.length-1]; if(r && f.x-r.x1<=(f.fs||fsz)){ r.fr.push(f); r.x1=Math.max(r.x1,f.x1); } else runs.push({x0:f.x,x1:f.x1,fr:[f]}); });
    const g=new Map(); runs.forEach(r=>{ const i=nearestColByEdge(cols,r.x0,r.x1); if(!g.has(i)) g.set(i,[]); r.fr.forEach(f=>g.get(i).push(f)); });
    if(g.size<2){ outC.push(c); return; }
    g.forEach(fr=>outC.push({ x0:Math.min.apply(null,fr.map(f=>f.x)), x1:Math.max.apply(null,fr.map(f=>f.x1)), str:bidiCellText(fr), frags:fr }));
  }); return outC; };
  mergeBands(splitCells);
  /* keep columns that actually receive cells in at least half the rows; re-assign until stable */
  const minRows=Math.max(2,Math.ceil(bands.length*0.5));
  for(let it=0; it<4 && cols.length; it++){
    const use=cols.map(()=>new Set());
    bands.forEach((b,ri)=>b.cells.forEach(c=>use[colIndexFor(cols,c,pad,false)].add(ri)));
    const kept=cols.filter((k,i)=>use[i].size>=minRows);
    if(kept.length===cols.length) break;
    cols=kept;
  }
  if(cols.length<3) return null;
  const grid=bands.map(()=>cols.map(()=>[]));
  const colCells=cols.map(()=>[]);
  bands.forEach((b,ri)=>b.cells.forEach(c=>{ const k=colIndexFor(cols,c,pad,false); c.parts.forEach(p=>grid[ri][k].push(p)); colCells[k].push({x0:c.x0,x1:c.x1,head:ri===0}); }));
  let rows=grid.map(r=>r.map(ps=>ps.sort((a,b)=>(b.y-a.y)||(b.x1-a.x1)).map(p=>p.str).join(' ').replace(/\s+/g,' ').trim()));
  const filled=rows.reduce((n,r)=>n+r.filter(c=>c!=='').length,0);
  const ratio=filled/(rows.length*cols.length);
  const fullRowFrac=rows.filter(r=>r.every(c=>c!=='')).length/rows.length;
  if(!(ratio>=0.7 && fullRowFrac>=0.7 && rows[0].every(c=>c!==''))) return null;
  let al=colCells.map(cc=>colAlignment(cc,fsz));
  const arRe=/[؀-ۿ]/;
  const arRows=rows.filter(r=>r.some(c=>arRe.test(c))).length;
  const rtl=arRows>rows.length/2 || (rows[0].some(c=>arRe.test(c)) && al.filter(a=>a==='right').length>al.filter(a=>a==='left').length);
  al=al.map(a=>a||(rtl?'right':'left'));
  if(rtl){ rows.forEach(r=>r.reverse()); al.reverse(); }
  return { rows:rows, rtl:rtl, aligns:al, colX:cols.map(k=>({x0:k.x0,x1:k.x1})) };
}
/* whole region first; if it isn't one table, split at standalone single-cell lines (titles between tables) */
function cellTables(reg,s){
  const t=tableFromCells(reg);
  if(t){ t.start=s; t.end=s+reg.length-1; return [t]; }
  const out=[]; let a=0;
  const fsz=reg[0].fs||11;
  const isBreak=i=>{ const l=reg[i]; if((l.cells||[]).length>1) return false;
    const up=i>0?reg[i-1].y-l.y:1e9, dn=i<reg.length-1?l.y-reg[i+1].y:1e9; return up>fsz*1.5 && dn>fsz*1.5; };
  for(let i=0;i<=reg.length;i++){
    if(i===reg.length || isBreak(i)){
      if(i>a && i-a<reg.length){ const p=tableFromCells(reg.slice(a,i)); if(p){ p.start=s+a; p.end=s+i-1; out.push(p); } }
      a=i+1;
    }
  }
  return out;
}
/* ── ruled tables (A-057 / A-058) ──
   A table whose cells are drawn with lines is read from its lines, not guessed from the gaps between words: a column runs from
   one vertical line to the next, a row from one horizontal line to the next (the "lattice" way of Camelot and pdfplumber).
   Bank statements put two languages in one heading cell and three lines of text in one row; gaps cannot tell those apart. */

/* the straight lines a page draws, in page units: { v: [{x,y0,y1}], h: [{y,x0,x1}], boxes } - stroked lines and boxes, and thin
   filled bars (Word and Chrome draw borders that way). boxes = coloured areas; see ruledGrids */
function extractRules(ol) {
  const O = pdfjsLib.OPS, v = [], h = [], boxes = [];
  const mul = (a, b) => [a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1], a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3], a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5]];
  const STROKE = [O.stroke, O.closeStroke, O.fillStroke, O.eoFillStroke, O.closeFillStroke, O.closeEOFillStroke];
  const FILL = [O.fill, O.eoFill, O.fillStroke, O.eoFillStroke, O.closeFillStroke, O.closeEOFillStroke];
  let m = [1,0,0,1,0,0], white = false; const st = [];
  const seg = (a, b) => {
    const dx = Math.abs(a[0]-b[0]), dy = Math.abs(a[1]-b[1]);
    if (dx < 0.7 && dy > 2) v.push({ x: (a[0]+b[0])/2, y0: Math.min(a[1],b[1]), y1: Math.max(a[1],b[1]) });
    else if (dy < 0.7 && dx > 2) h.push({ y: (a[1]+b[1])/2, x0: Math.min(a[0],b[0]), x1: Math.max(a[0],b[0]) });
  };
  for (let i = 0; i < ol.fnArray.length; i++) {
    const f = ol.fnArray[i], a = ol.argsArray[i];
    if (f === O.save) st.push([m, white]);
    else if (f === O.restore) { const s = st.pop(); if (s) { m = s[0]; white = s[1]; } }
    else if (f === O.transform) m = mul(m, a);
    else if (f === O.paintFormXObjectBegin) { st.push([m, white]); if (a && a[0]) m = mul(m, a[0]); }
    else if (f === O.paintFormXObjectEnd) { const s = st.pop(); if (s) { m = s[0]; white = s[1]; } }
    else if (f === O.setFillRGBColor) white = a[0] > 250 && a[1] > 250 && a[2] > 250;
    else if (f === O.constructPath) {
      let k = i + 1; while (k < ol.fnArray.length && (ol.fnArray[k] === O.clip || ol.fnArray[k] === O.eoClip)) k++;
      const stroke = STROKE.indexOf(ol.fnArray[k]) >= 0, fill = FILL.indexOf(ol.fnArray[k]) >= 0;
      if (!stroke && !fill) continue;
      const P = (x, y) => [m[0]*x+m[2]*y+m[4], m[1]*x+m[3]*y+m[5]];
      const box = (p, q) => {
        const x0 = Math.min(p[0],q[0]), x1 = Math.max(p[0],q[0]), y0 = Math.min(p[1],q[1]), y1 = Math.max(p[1],q[1]), w = x1-x0, t = y1-y0;
        if (fill && !stroke && (w <= 2.5 || t <= 2.5)) { if (w <= 2.5 && t > 2) v.push({ x: (x0+x1)/2, y0, y1 }); else if (t <= 2.5 && w > 2) h.push({ y: (y0+y1)/2, x0, x1 }); return; }
        if (!stroke) { if (!white) boxes.push({ x0, x1, y0, y1 }); return; }
        seg([x0,y0],[x0,y1]); seg([x1,y0],[x1,y1]); seg([x0,y0],[x1,y0]); seg([x0,y1],[x1,y1]);
      };
      const ops = a[0], g = a[1]; let j = 0, cur = null, first = null, pts = [];
      const poly = () => { if (fill && !stroke && pts.length >= 4 && pts.length <= 5) { const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
        if (pts.every(p => (Math.abs(p[0]-Math.min.apply(null,xs)) < 0.5 || Math.abs(p[0]-Math.max.apply(null,xs)) < 0.5) && (Math.abs(p[1]-Math.min.apply(null,ys)) < 0.5 || Math.abs(p[1]-Math.max.apply(null,ys)) < 0.5)))
          box([Math.min.apply(null,xs),Math.min.apply(null,ys)],[Math.max.apply(null,xs),Math.max.apply(null,ys)]); } pts = []; };
      for (const op of ops) {
        if (op === O.rectangle) { box(P(g[j],g[j+1]), P(g[j]+g[j+2],g[j+1]+g[j+3])); j += 4; }
        else if (op === O.moveTo) { poly(); cur = first = P(g[j],g[j+1]); pts = [cur]; j += 2; }
        else if (op === O.lineTo) { const n = P(g[j],g[j+1]); if (stroke && cur) seg(cur, n); cur = n; pts.push(n); j += 2; }
        else if (op === O.closePath) { if (stroke && cur && first) seg(cur, first); cur = first; }
        else if (op === O.curveTo) { cur = P(g[j+4],g[j+5]); pts = []; j += 6; }
        else if (op === O.curveTo2 || op === O.curveTo3) { cur = P(g[j+2],g[j+3]); pts = []; j += 4; }
      }
      poly();
    }
  }
  return { v, h, boxes };
}

/* lines at (nearly) one position become one line with its stretches joined; ends = where the drawn pieces started and stopped */
function joinRules(list, at, a, b) {
  const out = [];
  list.slice().sort((p, q) => p[at] - q[at]).forEach(l => {
    let t = out[out.length - 1];
    if (!t || l[at] - t.last > 1.6) { t = { pos: 0, n: 0, sum: 0, last: 0, parts: [] }; out.push(t); }
    t.last = l[at]; t.sum += l[at]; t.n++; t.pos = t.sum / t.n; t.parts.push([l[a], l[b]]);
  });
  out.forEach(t => {
    t.ends = []; t.parts.forEach(p => t.ends.push(p[0], p[1]));
    const s = t.parts.sort((p, q) => p[0] - q[0]), j = [];
    s.forEach(p => { const e = j[j.length - 1]; if (e && p[0] - e[1] <= 2.5) e[1] = Math.max(e[1], p[1]); else j.push(p.slice()); });
    t.spans = j;
  });
  return out;
}
/* how much of [a,b] the line covers, 0..1 */
function ruleCover(t, a, b) { let c = 0; t.spans.forEach(s => { c += Math.max(0, Math.min(b, s[1]) - Math.max(a, s[0])); }); return b > a ? c / (b - a) : 0; }

/* the grids the lines form: [{ xs: [...], rows: [{ y1, y0, b: [line x ...] }], hl }] top to bottom */
function ruledGrids(rules) {
  if (!rules || rules.v.length < 3 || rules.v.length > 6000 || rules.h.length > 12000) return [];
  /* a filled heading cell has no drawn border where its colour ends: its sides count when both stand on drawn vertical lines that reach it.
     Word also paints the shade behind the words alone, a little inside the cell: those boxes say nothing about the grid */
  const hard = joinRules(rules.v, 'x', 'y0', 'y1'), on = (x, q) => hard.some(t => Math.abs(t.pos - x) <= 2.5 && t.spans.some(p => p[0] <= q.y1 + 2 && p[1] >= q.y0 - 2));
  const fv = [], fh = [];
  (rules.boxes || []).forEach(q => { if (q.x1 - q.x0 > 8 && q.y1 - q.y0 > 5 && on(q.x0, q) && on(q.x1, q)) {
    fv.push({ x: q.x0, y0: q.y0, y1: q.y1 }, { x: q.x1, y0: q.y0, y1: q.y1 }); fh.push({ y: q.y0, x0: q.x0, x1: q.x1 }, { y: q.y1, x0: q.x0, x1: q.x1 }); } });
  const V = fv.length ? joinRules(rules.v.concat(fv), 'x', 'y0', 'y1') : hard, H = joinRules(rules.h.concat(fh), 'y', 'x0', 'x1');
  /* row borders: the horizontal lines, and the heights where most of the vertical lines stop and start again (cells that have
     side borders only are drawn one row at a time) */
  let ys = H.map(t => t.pos);
  const cand = []; V.forEach((t, i) => t.ends.forEach(y => cand.push({ y, i })));
  cand.sort((p, q) => p.y - q.y);
  for (let i = 0; i < cand.length;) {
    let j = i; const who = new Set(); let sum = 0;
    while (j < cand.length && cand[j].y - cand[i].y <= 1.6) { who.add(cand[j].i); sum += cand[j].y; j++; }
    if (who.size >= 3) ys.push(sum / (j - i));
    i = j;
  }
  ys.sort((p, q) => q - p);
  ys = ys.filter((y, i) => i === 0 || ys[i - 1] - y > 0.01);
  const lv = []; ys.forEach(y => { const l = lv[lv.length - 1]; if (l && l.y1 - y <= 4) { l.y0 = y; } else lv.push({ y1: y, y0: y }); });
  const bands = [];
  for (let i = 0; i + 1 < lv.length; i++) {
    const y1 = lv[i].y0, y0 = lv[i + 1].y1;
    if (y1 - y0 < 5) continue;
    const b = V.filter(t => ruleCover(t, y0 + 0.8, y1 - 0.8) >= 0.8).map(t => t.pos);
    const bx = []; b.forEach(x => { if (!bx.length || x - bx[bx.length - 1] > 5) bx.push(x); });
    if (bx.length >= 2) bands.push({ y1, y0, b: bx });
  }
  const near = (x, set) => set.some(s => Math.abs(s - x) <= 2.5);
  const inside = (p, q) => p.every(x => near(x, q));
  const grids = []; let g = null;
  bands.forEach(r => {
    const same = g && Math.abs(g.rows[g.rows.length - 1].y0 - r.y1) <= 4.5 && Math.abs(g.xs[0] - r.b[0]) <= 2.5 && Math.abs(g.xs[g.xs.length - 1] - r.b[r.b.length - 1]) <= 2.5;
    if (same && inside(r.b, g.xs)) { g.rows.push(r); return; }
    /* more columns than so far: the rows above are titles over them, as long as they split nothing of their own */
    if (same && inside(g.xs, r.b)) { g.xs = r.b; g.rows.push(r); return; }
    g = { xs: r.b, rows: [r], H }; grids.push(g);
  });
  return grids;
}

/* how many columns the cell at row r, column c covers: 1, more for a merged cell, 0 when it lies under one */
function tableSpan(b, r, c) {
  const m = (b.merges || []).find(m => m.r === r && c >= m.c0 && c <= m.c1);
  return m ? (c === m.c0 ? m.c1 - m.c0 + 1 : 0) : 1;
}

/* is the first row of a table its heading? A drawn table that goes on from the page before starts with data: a cell that is only a number or a date */
function tableHasHead(b) {
  return !b.infoGrid && !(b.ruled && b.rows[0].some(c => /\d/.test(c) && /^[-+(]?[\d.,:\/\-\s]+\)?\s*(?:%|CR|DR)?$/i.test(c.trim())));
}
/* the widths of a drawn table's columns in hundredths of its width, in the order of its cells; null for the others */
function tableWidths(b) {
  if (!b.ruled || !b.colX || b.colX.length !== b.rows[0].length) return null;
  const w = b.colX.map(k => k.x1 - k.x0), sum = w.reduce((p, q) => p + q, 0) || 1;
  if (b.rtl) w.reverse();
  return w.map(x => x * 100 / sum);
}

/* the ruled tables among a page's lines, as { start, end, rows, rtl, aligns, colX, merges } like findTables gives them. A grid is
   used only when every piece of text at its height lies in one of its cells, so no text can be lost by it. */
function ruledTables(lines, rules) {
  const arRe = /[\u0600-\u06FF]/, out = [];
  ruledGrids(rules).forEach(g => {
    const n = g.xs.length - 1;
    if (n < 2 || g.rows.length < 2) return;
    const top = g.rows[0].y1, bot = g.rows[g.rows.length - 1].y0, L = g.xs[0], R = g.xs[n];
    const mid = l => l.y + (l.fs || 10) * 0.3;
    let s = -1, e = -1;
    for (let i = 0; i < lines.length; i++) if (mid(lines[i]) < top && mid(lines[i]) > bot) { if (s < 0) s = i; e = i; }
    if (s < 0 || e === s) return;
    /* columns with lines between them but none between the rows (many invoices): one tall box would glue all the rows together.
       Three or more lines that fill most of the columns, with figures, are rows of their own; a line with less goes on with the row above */
    const colOf = f => { let c = -1, bo = 0; for (let k = 0; k < n; k++) { const o = Math.min(f.x1, g.xs[k + 1]) - Math.max(f.x, g.xs[k]); if (o > bo) { bo = o; c = k; } } return c; };
    const figure = t => /\d/.test(t) && !/\p{L}{4,}/u.test(t);
    let frame = false, innerAll = 0, linesAll = 0;
    const bandRows = [];
    g.rows.forEach(r => {
      const ls = lines.slice(s, e + 1).filter(l => mid(l) <= r.y1 && mid(l) >= r.y0), seen = []; let inner = 0;
      ls.forEach(l => {
        const by = new Map(); (l.frags || []).filter(f => f.str.trim() !== '').sort((p, q) => p.x - q.x).forEach(f => { const c = colOf(f); if (!by.has(c)) by.set(c, []); by.get(c).push(f); });
        seen.push({ l, cols: [...by.keys()], fig: [...by.values()].some(fr => figure(fr.map(f => f.str).join(''))) });
        if ([...by.values()].some(fr => fr.some((f, i) => i > 0 && f.x - fr[i - 1].x1 > Math.max((l.fs || 10) * 2.2, 14)))) inner++;
      });
      innerAll += inner; linesAll += ls.length;
      if (inner >= 3) frame = true;   /* a box drawn round a table that has columns of its own inside */
      /* words wrapped inside cells also stand side by side, but such a line never fills most of the columns */
      const used = new Set(); seen.forEach(q => q.cols.forEach(c => used.add(c)));
      const st = seen.filter(q => q.cols.length >= Math.max(2, used.size * 0.6)), starts = st.map(q => q.l);
      if (starts.length < 3 || st.filter(q => q.fig).length < starts.length * 0.6) { bandRows.push(r); return; }
      let y1 = r.y1;
      starts.forEach((l, i) => { const y0 = i + 1 < starts.length ? starts[i + 1].y + (starts[i + 1].fs || 10) * 0.95 : r.y0; bandRows.push({ y1, y0, b: r.b }); y1 = y0; });
    });
    if (frame || (innerAll >= 3 && innerAll >= linesAll * 0.4)) return;   /* or a name and its figure in every drawn column */
    g = { xs: g.xs, rows: bandRows, H: g.H };
    const cells = g.rows.map(() => Array.from({ length: n }, () => []));
    for (let i = s; i <= e; i++) {
      const l = lines[i], fr = (l.frags || []).filter(f => f.str.trim() !== '');
      const ri = g.rows.findIndex(r => mid(l) <= r.y1 && mid(l) >= r.y0);
      if (ri < 0) return;
      for (const f of fr) {
        if (f.x1 < L - 2 || f.x > R + 2) return;
        const c = colOf(f), bo = c < 0 ? 0 : Math.min(f.x1, g.xs[c + 1]) - Math.max(f.x, g.xs[c]);
        if (c < 0) return;
        /* a piece written right across a border is not a cell's text: this is no table */
        if (f.x1 - f.x > 8 && bo < (f.x1 - f.x) * 0.6) return;
        const cell = cells[ri][c]; let p = cell[cell.length - 1];
        if (!p || p.l !== l) { p = { l, fr: [] }; cell.push(p); }
        p.fr.push(f);
      }
    }
    /* cells that cover several columns, or several rows (no line between them) */
    const merges = [], grid = [];
    const covered = (y, a, b) => g.H.some(t => Math.abs(t.pos - y) <= 4.5 && ruleCover(t, a + 1, b - 1) >= 0.5);
    g.rows.forEach((r, ri) => {
      const row = []; let c = 0;
      const anyLine = ri > 0 && g.xs.some((x, k) => k < n && covered(r.y1, x, g.xs[k + 1]));   /* else these rows are told apart by their side borders only */
      while (c < n) {
        let d = c + 1; while (d < n && !r.b.some(x => Math.abs(x - g.xs[d]) <= 2.5)) d++;
        let own = null;
        if (anyLine && !covered(r.y1, g.xs[c], g.xs[d])) { const up = grid[ri - 1].find(q => q.c === c && q.d === d); if (up) own = up.own || up; }
        const q = { c, d, parts: [], own };
        for (let k = c; k < d; k++) cells[ri][k].forEach(p => { const w = (own || q).parts, z = w[w.length - 1]; if (z && z.l === p.l) z.fr = z.fr.concat(p.fr); else w.push(p); });
        row.push(q); c = d;
      }
      grid.push(row);
    });
    let rows = grid.map((row, ri) => { const t = new Array(n).fill('');
      row.forEach(q => { t[q.c] = q.parts.map(p => p.l.brTurn ? fixBrackets(bidiCellText(p.fr)) : bidiCellText(p.fr)).join('\n').replace(/(\d-)\n(?=\d)/g, '$1').replace(/\s+/g, ' ').trim();   /* a date or number broken at its hyphen is one piece */ if (q.d - q.c > 1) merges.push({ r: ri, c0: q.c, c1: q.d - 1 }); }); return t; });
    /* blank rows at either end are only border lines lying close together */
    let a = 0, z = rows.length - 1; const blank = r => r.every(c => c === '');
    while (a <= z && blank(rows[a])) a++; while (z > a && blank(rows[z])) z--;
    /* and so is a blank row much lower than the rows with text */
    const hs = g.rows.filter((r, i) => !blank(rows[i])).map(r => r.y1 - r.y0).sort((p, q) => p - q), low = (hs[hs.length >> 1] || 0) * 0.6;
    const use = rows.map((r, i) => i).filter(i => i >= a && i <= z && !(blank(rows[i]) && g.rows[i].y1 - g.rows[i].y0 < low));
    rows = use.map(i => rows[i]);
    let mg = merges.filter(m => use.indexOf(m.r) >= 0).map(m => ({ r: use.indexOf(m.r), c0: m.c0, c1: m.c1 }));
    const full = rows.filter(r => !blank(r));
    if (full.length < 2 || full.filter(r => r.filter(c => c !== '').length >= 2).length < Math.max(2, full.length * 0.5)) return;
    if (rows.some(r => r.some(c => c.length > 1200))) return;
    /* columns with nothing in them anywhere are the space between double lines */
    const keep = []; for (let c = 0; c < n; c++) if (rows.some(r => r[c] !== '') ) keep.push(c);
    if (keep.length < 2) return;
    const at = c => { let k = keep.findIndex(x => x >= c); return k < 0 ? keep.length - 1 : k; };
    mg = mg.map(m => ({ r: m.r, c0: at(m.c0), c1: keep.filter(x => x <= m.c1).length - 1 })).filter(m => m.c1 > m.c0);
    rows = rows.map(r => keep.map(c => r[c]));
    const colX = keep.map(c => ({ x0: g.xs[c], x1: g.xs[c + 1] }));
    /* direction: the language of the heading. A heading in both languages: the side its first column stands on (No., date,
       description); else right to left when most rows have Arabic in them */
    const count = (t, re) => (t.match(re) || []).length, la = /[A-Za-z]/g, ar = /[\u0600-\u06FF]/g;
    const head = rows[0].join(' '), ha = count(head, ar), hl = count(head, la);
    const lead = /^\W*(?:no|s\.? ?n|sl|sr|ser|serial|#|item|date|description|details|statement|particulars|م|ت|مسلسل|الرقم|رقم|التاريخ|تاريخ|البند|البيان|الوصف|وصف)(?![\p{L}\p{N}])/iu;
    const plain = c => c.replace(/\u0640/g, '').trim(), hd = rows.find(r => r.filter(c => c !== '').length >= 2) || rows[0];
    const lf = hd.length > 2 && lead.test(plain(hd[0])), rt = hd.length > 2 && lead.test(plain(hd[hd.length - 1]));
    const rtl = ha > 0 && hl === 0 ? true : lf !== rt ? rt : full.filter(r => r.some(c => arRe.test(c))).length > full.length / 2;
    let aligns = keep.map(c => { const cc = []; grid.slice(a, z + 1).forEach((row, ri) => row.forEach(q => { if (q.c === c && q.d === c + 1) q.parts.forEach(p => cc.push({ x0: Math.min.apply(null, p.fr.map(f => f.x)), x1: Math.max.apply(null, p.fr.map(f => f.x1)), head: ri === 0 })); })); return colAlignment(cc, lines[s].fs || 10) || (rtl ? 'right' : 'left'); });
    if (rtl) {
      const w = keep.length; rows = rows.map(r => r.slice().reverse()); aligns.reverse();
      mg = mg.map(m => { const c0 = w - 1 - m.c1, c1 = w - 1 - m.c0, row = rows[m.r]; row[c0] = row[c1]; row[c1] = ''; return { r: m.r, c0, c1 }; });
    }
    out.push({ start: s, end: e, rows, rtl, aligns, colX, merges: mg, ruled: true });
  });
  /* two grids side by side share their lines: leave both to the other ways */
  return out.filter((t, i) => !out.some((o, k) => k !== i && o.start <= t.end && t.start <= o.end));
}

function findTables(lines){
  const anchors=lines.map((l,i)=>({i,n:fragGroups(l).length})).filter(a=>a.n>=2);
  const out=[]; let ci=0;
  while(ci<anchors.length){
    let s=anchors[ci].i, e=anchors[ci].i, cj=ci;
    while(cj+1<anchors.length && anchors[cj+1].i-anchors[cj].i<=4){ cj++; e=anchors[cj].i; }
    const reg=lines.slice(s,e+1);
    if(reg.some(l=>/[؀-ۿ]/.test(lineText(l)))){ cellTables(reg,s).forEach(t=>out.push(t)); ci=cj+1; continue; }
    const frags=[]; reg.forEach(l=>(l.frags||[]).forEach(f=>{ if(f.str.trim()!=="") frags.push({x:f.x,y:l.y,str:f.str}); }));
    const fsz=reg[0].fs||11;
    if(frags.length){
      const ys=[...new Set(frags.map(f=>f.y))].sort((a,b)=>b-a);
      const rows=[]; let cur=[ys[0]];
      for(let k=1;k<ys.length;k++){ if(cur[cur.length-1]-ys[k] > fsz*1.5){ rows.push(cur); cur=[ys[k]]; } else cur.push(ys[k]); }
      rows.push(cur);
      const rowOf=y=>rows.findIndex(r=>r.indexOf(y)>=0);
      const xs=frags.map(f=>f.x).sort((a,b)=>a-b);
      let cl=[]; xs.forEach(x=>{ const c=cl.find(c=>Math.abs(c.c-x)<=25); if(c){ c.xs.push(x); c.c=c.xs.reduce((a,b)=>a+b,0)/c.xs.length; } else cl.push({c:x,xs:[x]}); });
      let cols=cl.map(c=>c.c).filter(cx=>{ const rs=new Set(frags.filter(f=>Math.abs(f.x-cx)<=25).map(f=>rowOf(f.y))); return rs.size>=Math.max(2,Math.ceil(rows.length*0.5)); }).sort((a,b)=>a-b);
      if(cols.length>=3 && rows.length>=3){
        const grid=rows.map(()=>cols.map(()=>[]));
        frags.forEach(f=>{ const ri=rowOf(f.y); let cix=0; for(let k=0;k<cols.length;k++) if(f.x>=cols[k]-15) cix=k; grid[ri][cix].push(f); });
        const tbl=grid.map(r=>r.map(c=>c.sort((a,b)=>(b.y-a.y)||(a.x-b.x)).map(f=>f.str).join(" ").replace(/\s+/g," ").trim()));
        const filled=tbl.reduce((n,r)=>n+r.filter(c=>c!=="").length,0);
        const ratio=filled/(rows.length*cols.length);
        const fullRowFrac=tbl.filter(r=>r.every(c=>c!=="")).length/rows.length;
        if(ratio>=0.7 && fullRowFrac>=0.7 && tbl[0].every(c=>c!=="")){
          const rtl=frags.filter(f=>/[؀-ۿ]/.test(f.str)).length > frags.length/2;
          out.push({ start:s, end:e, rows:tbl, rtl:rtl, colX:cols.map((cx,k)=>({x0:cx-15,x1:k+1<cols.length?cols[k+1]-16:cx+400})) });
        }
      }
    }
    ci=cj+1;
  }
  return out;
}

function buildBlocks() {
  const sizes = [];
  pagesLines.forEach(pls => pls.forEach(l => sizes.push(l.fs)));
  sizes.sort((a,b)=>a-b);
  const body = sizes.length ? sizes[Math.floor(sizes.length/2)] : 12;

  /* doc-wide bold frequency: bold only signals a heading when bold is uncommon */
  let boldN = 0, totN = 0;
  pagesLines.forEach(pls => pls.forEach(l => {
    const t = lineText(l).trim(); if (!t) return; totN++;
    if (l.runs.length && l.runs.every(r => r.bold || r.str.trim()==="")) boldN++;
  }));
  const boldFrac = totN ? boldN / totN : 0;

  const blk = [];
  pagesLines.forEach((pls, pi) => {
    const rightMax = pls.length ? Math.max.apply(null, pls.map(l=>l.x1)) : 0;
    const leftMin  = pls.length ? Math.min.apply(null, pls.map(l=>l.x0)) : 0;
    const geo = { rightMax, leftMin, boldFrac };
    /* drop fine-print / watermark lines up front */
    const lines = pls.filter(ln => {
      const t = lineText(ln).trim();
      return t && !(ln.fs < body*0.66 && t.length < 60);
    });

    const processRange = (a, b) => {
      let i = a;
      while (i < b) {
        const multi = lines[i].cells && lines[i].cells.length >= 2;
        let j = i;
        while (j < b && (!!(lines[j].cells && lines[j].cells.length >= 2)) === multi) j++;
        const seg = lines.slice(i, j);
        if (multi && !emitTable(seg, pi, blk, body, geo)) paragraphsFromLines(seg, pi, blk, body, geo);
        else if (!multi) paragraphsFromLines(seg, pi, blk, body, geo);
        i = j;
      }
    };
    const handleSegment = (a, b) => {
      if (b <= a) return;
      const sub = lines.slice(a, b);
      const grid = detectInfoGrid(sub);
      if (grid) {
        processRange(a, a + grid.startIdx);
        blk.push({ type:'table', rows: grid.rows, ncols: 2, rtl: false, infoGrid: true,
                   page: pi, firstOfPage: !blk.some(b2 => b2.page === pi) });
        processRange(a + grid.endIdx + 1, b);
      } else {
        processRange(a, b);
      }
    };
    /* first pass: geometric multi-column tables (LTR from fragments, Arabic from cells) consume their lines */
    let fTables = [];
    let drawn = [];
    try { drawn = ruledTables(lines, (pagesHLines[pi] || []).rules).sort((a, b) => a.start - b.start); } catch (e) { console.warn('ruledTables', e); drawn = []; }
    try {   /* tables with drawn lines first; the lines between them are searched by their gaps as before */
      let from = 0;
      const gaps = to => { if (to > from) findTables(lines.slice(from, to)).forEach(t => { t.start += from; t.end += from; fTables.push(t); }); };
      drawn.forEach(t => { gaps(t.start); fTables.push(t); from = t.end + 1; });
      gaps(lines.length);
      fTables.sort((a, b) => a.start - b.start);
    } catch (e) { fTables = drawn; }
    let cursor = 0;
    fTables.forEach(t => {
      handleSegment(cursor, t.start);
      blk.push({ type:'table', rows: t.rows, ncols: t.rows[0].length, rtl: !!t.rtl, aligns: t.aligns, merges: t.merges, ruled: t.ruled,
                 colX: t.colX, yTop: lines[t.start].y, yBot: lines[t.end].y,
                 page: pi, firstOfPage: !blk.some(b2 => b2.page === pi) });
      cursor = t.end + 1;
    });
    handleSegment(cursor, lines.length);
  });
  /* attach section-separator horizontal lines as a bottom border on the paragraph just above each */
  pagesLines.forEach((pls, pi) => {
    (pagesHLines[pi] || []).forEach(hl => {
      let best=null, bestD=1e9;
      blk.forEach(b => { if (b.page!==pi || b.type!=='para' || b.yBot==null) return;
        const d = b.yBot - hl.y; if (d>=4 && d<=22 && d<bestD){ bestD=d; best=b; } });
      if (best) best.brBottom = true;
    });
  });
  /* interleave extracted images per page by vertical position */
  const withImg = [];
  for (let _pi = 0; _pi < pagesLines.length; _pi++){
    const pageBlocks = blk.filter(b => b.page === _pi);
    /* group images into rows of side-by-side figures (overlapping vertical extent) */
    /* a picture the text is drawn on (a background, a watermark: pageBackdrop, A-041) goes behind the text at its own
       place on the page, not between two paragraphs - it used to split a table in two */
    const behind = (pagesImages[_pi] || []).filter(im => im.behind);
    const rawImgs = (pagesImages[_pi] || []).filter(im => !im.behind).sort((a,b)=>b.top-a.top);
    const rows = [];
    rawImgs.forEach(im => {
      const hh = im.top - im.bottom;
      const row = rows.find(r => { const ov = Math.min(r.top, im.top) - Math.max(r.bottom, im.bottom); return ov > Math.min(hh, r.top - r.bottom) * 0.4; });
      if (row){ row.items.push(im); row.top = Math.max(row.top, im.top); row.bottom = Math.min(row.bottom, im.bottom); }
      else rows.push({ top: im.top, bottom: im.bottom, items: [im] });
    });
    const imgBlocks = rows.map(r => { r.items.sort((a,b)=>a.x-b.x); return { type:'image', page:_pi, top:r.top, items: r.items.map(im=>({ bytes:im.bytes, dataUrl:im.dataUrl, dispW:im.dispW, dispH:im.dispH })) }; });
    const res = pageBlocks.slice();
    imgBlocks.forEach(im => {
      let idx = res.findIndex(b => { const by = (b.yTop!=null?b.yTop:b.yBot); return b.type==='para' && by!=null && by < im.top; });
      if (idx < 0) idx = res.length;
      res.splice(idx, 0, im);
    });
    /* anchored right after the page's first block: that block carries the page break when each PDF page starts a new one */
    if (behind.length) res.splice(Math.min(1, res.length), 0, { type:'image', behind:true, page:_pi, items: behind.map(im => ({ bytes:im.bytes, x:im.x, top:im.top, w:im.w, h:im.h, pageH:im.pageH })) });
    for (const b of res) withImg.push(b);
  }
  return withImg;
}

/* table columns from cell x-ranges: cells whose ranges overlap share a column; two clusters are
   never merged if one row has a cell in each (they are distinct columns in that row) */
function tableColumns(lines, pad) {
  const cl = [];
  const order = lines.map((l, ri) => ({ l, ri })).sort((a, b) => b.l.cells.length - a.l.cells.length);
  order.forEach(({ l, ri }) => {
    l.cells.forEach(c => {
      const hits = cl.filter(k => c.x0 - pad <= k.x1 && c.x1 + pad >= k.x0);
      if (!hits.length) { cl.push({ x0: c.x0, x1: c.x1, rows: new Set([ri]) }); return; }
      let tgt = hits[0];
      for (let h = 1; h < hits.length; h++) {
        const o = hits[h];
        const clash = [...o.rows].some(r => tgt.rows.has(r));
        if (!clash) { tgt.x0 = Math.min(tgt.x0, o.x0); tgt.x1 = Math.max(tgt.x1, o.x1); o.rows.forEach(r => tgt.rows.add(r)); cl.splice(cl.indexOf(o), 1); }
      }
      if (hits.some(h => h !== tgt && cl.indexOf(h) >= 0)) return; /* spans distinct columns */
      if (tgt.rows.has(ri)) {
        /* this row already has a cell here: keep it a separate column */
        const ov = k => Math.min(c.x1, k.x1) - Math.max(c.x0, k.x0);
        const alt = hits.filter(k => cl.indexOf(k) >= 0 && !k.rows.has(ri)).sort((a, b) => ov(b) - ov(a))[0];
        if (alt) tgt = alt; else { cl.push({ x0: c.x0, x1: c.x1, rows: new Set([ri]) }); return; }
      }
      tgt.x0 = Math.min(tgt.x0, c.x0); tgt.x1 = Math.max(tgt.x1, c.x1); tgt.rows.add(ri);
    });
  });
  return cl.sort((a, b) => a.x0 - b.x0).map(k => ({ x0: k.x0, x1: k.x1 }));
}
/* column whose x-range is closest to [x0,x1] (0 when overlapping; ties -> larger overlap) */
function nearestColByEdge(cols, x0, x1) {
  let bi = 0, bd = 1e9;
  cols.forEach((k, i) => { const d = Math.max(k.x0 - x1, x0 - k.x1); if (d < bd) { bd = d; bi = i; } });
  return bi;
}
/* column for a cell: largest overlap, else (unless strict) the nearest column centre */
function colIndexFor(cols, c, pad, strict) {
  let bi = -1, bo = 0;
  cols.forEach((k, i) => { const o = Math.min(c.x1 + pad, k.x1) - Math.max(c.x0 - pad, k.x0); if (o > bo) { bo = o; bi = i; } });
  if (bi >= 0 || strict) return bi;
  const cc = (c.x0 + c.x1) / 2; let bd = 1e9;
  cols.forEach((k, i) => { const d = Math.abs((k.x0 + k.x1) / 2 - cc); if (d < bd) { bd = d; bi = i; } });
  return bi;
}
/* left / right / center: the edge most cells line up on (inliers around the median, so one
   total/footer row can't skew it). '' = no clear signal (e.g. all cells the same width) */
function colAlignment(cells, body) {
  let cs = cells.filter(c => !c.head);
  if (cs.length < 2) cs = cells;
  if (cs.length < 2) return '';
  const ws = cs.map(c => c.x1 - c.x0).sort((p, q) => p - q);
  const tol = Math.max(1.5, Math.min(body * 0.5, ws[Math.floor(ws.length / 2)] * 0.2));
  const inl = f => { const v = cs.map(f).sort((p, q) => p - q); const med = v[Math.floor(v.length / 2)]; return v.filter(x => Math.abs(x - med) <= tol).length; };
  const nl = inl(c => c.x0), nr = inl(c => c.x1), nc = inl(c => (c.x0 + c.x1) / 2);
  const best = Math.max(nl, nr, nc);
  if (best < cs.length * 0.6) return '';
  if (nl === best && nr === best) return '';
  if (nc === best && nl < best && nr < best) return 'center';
  return nl === best ? 'left' : (nr === best ? 'right' : '');
}

/* try to turn a run of multi-cell lines into a table block; returns true if it did */
function emitTable(seg, pi, blk, body, geo) {
  if (seg.length < 3) return false;
  const counts = {};
  seg.forEach(l => counts[l.cells.length] = (counts[l.cells.length]||0) + 1);
  let modeN = 0, modeF = 0;
  Object.keys(counts).forEach(k => { if (counts[k] > modeF) { modeF = counts[k]; modeN = +k; } });
  if (modeN < 2 || modeF < 3) return false;

  /* define columns from the dominant rows by horizontal OVERLAP (alignment-agnostic:
     right-aligned Arabic columns have ragged left edges, centred columns ragged both) */
  const pad = Math.max(body * 0.6, 4);
  const cols = tableColumns(seg.filter(l => l.cells.length === modeN), pad);
  if (cols.length < 2) return false;

  /* a line belongs to the table if >=2 of its cells land in distinct columns */
  const aligns = l => {
    if (l.cells.length !== modeN) return false;
    const hit = new Set();
    l.cells.forEach(c => { const k = colIndexFor(cols, c, pad, true); if (k >= 0) hit.add(k); });
    return hit.size >= Math.min(2, modeN);
  };
  /* longest contiguous run of aligned lines */
  let bestS = 0, bestL = 0, s = -1;
  for (let k = 0; k <= seg.length; k++) {
    if (k < seg.length && aligns(seg[k])) { if (s < 0) s = k; }
    else { if (s >= 0 && (k - s) > bestL) { bestL = k - s; bestS = s; } s = -1; }
  }
  if (bestL < 3) return false;

  const before = seg.slice(0, bestS);
  const rowsLines = seg.slice(bestS, bestS + bestL);
  const after = seg.slice(bestS + bestL);
  if (before.length) paragraphsFromLines(before, pi, blk, body, geo);

  let rows = rowsLines.map(() => new Array(cols.length).fill(''));
  const colCells = cols.map(() => []);
  rowsLines.forEach((l, ri) => {
    l.cells.forEach(c => {
      const k = colIndexFor(cols, c, pad, false);
      rows[ri][k] = rows[ri][k] ? (rows[ri][k] + ' ' + c.str) : c.str;
      colCells[k].push({ x0: c.x0, x1: c.x1, head: ri === 0 });
    });
  });
  /* drop columns that are empty in every row */
  let keep = [];
  for (let c = 0; c < cols.length; c++) { if (rows.some(r => (r[c]||'').trim() !== '')) keep.push(c); }
  if (keep.length < 2) return false;
  rows = rows.map(r => keep.map(c => r[c]));
  const kCells = keep.map(c => colCells[c]);

  /* direction: Arabic-majority rows, OR an Arabic header over right-aligned columns */
  const arRe = /[؀-ۿ]/;
  const rtlCount = rowsLines.filter(l => arRe.test(lineText(l))).length;
  let colAlign = kCells.map(cc => colAlignment(cc, body));
  const rightCols = colAlign.filter(a => a === 'right').length, leftCols = colAlign.filter(a => a === 'left').length;
  const rtl = rtlCount > rowsLines.length / 2 || (rows[0].some(c => arRe.test(c)) && rightCols > leftCols);
  colAlign = colAlign.map(a => a || (rtl ? 'right' : 'left'));
  if (rtl) { rows.forEach(r => r.reverse()); colAlign.reverse(); }
  blk.push({ type:'table', rows: rows, ncols: keep.length, rtl: rtl, aligns: colAlign, page: pi,
             colX: keep.map(c => ({ x0: cols[c].x0, x1: cols[c].x1 })), yTop: rowsLines[0].y, yBot: rowsLines[rowsLines.length - 1].y,
             firstOfPage: !blk.some(b => b.page === pi) });

  if (after.length) paragraphsFromLines(after, pi, blk, body, geo);
  return true;
}

/* paragraph builder for a set of (non-table) lines -> pushes 'para' blocks */
function paragraphsFromLines(lines, pi, blk, body, geo) {
  const rightMax = geo.rightMax, leftMin = geo.leftMin;
  const span = Math.max(rightMax - leftMin, 1);
  const _th = document.getElementById('toggleHeadings'); const detectHeads = _th ? _th.checked : true;
  let cur = null, prev = null, prevEnded = false, prevHead = false;
  lines.forEach(ln => {
    const txt = lineText(ln).trim();
    if (!txt) return;
    const rtl = /[؀-ۿ]/.test(txt);
    const bigFont = ln.fs >= body*1.22;
    const allBold = ln.runs.length > 0 && ln.runs.every(r => r.bold || r.str.trim()==='');
    /* "Label : value" field lines (letterheads) are never headings */
    const looksLikeField = /^[^:：]{1,30}[:：] ./.test(txt);
    /* bold alone signals a heading only when bold is uncommon across the doc */
    const boldUseful = (geo.boldFrac || 0) < 0.4;
    const boldHead = boldUseful && allBold && txt.length < 48 && !looksLikeField && ln.fs > body*1.05 && !/[.:؛،]$/.test(txt);
    const isHead = detectHeads && txt.length < 120 && !looksLikeField && (bigFont || boldHead);
    const level = isHead ? ((ln.fs >= body*1.6) ? 1 : 2) : 0;

    const indentL = ln.x0 - leftMin, indentR = rightMax - ln.x1;
    let align = 'left';
    if (indentL > span*0.08 && indentR > span*0.08 && Math.abs(indentL - indentR) < span*0.12) align = 'center';
    else if (rtl) align = 'right';
    else if (indentR < span*0.04 && indentL > span*0.15) align = 'right';

    const gap = prev ? (prev.y - ln.y) : 0;
    const lineH = Math.max(prev ? prev.fs : ln.fs, ln.fs);
    const indent = !!(cur && !rtl && (ln.x0 - cur.x0 > lineH*1.5));
    /* hanging-indent wrap continuation: slightly indented, not a new bullet/field/heading */
    const isBullet = /^[•‣⁃▪◦●○·*]/.test(txt) || /^[-–] /.test(txt);
    const hangIndent = !!(cur && !rtl && (ln.x0 - cur.x0) > 2 && (ln.x0 - cur.x0) <= lineH*1.5);
    const isContinuation = !isHead && !looksLikeField && !isBullet && hangIndent;
    const split = !cur || isHead || (cur.head !== isHead) || (cur.align !== align)
                  || gap > lineH*1.6 || gap < -2 || (prevEnded && !(isContinuation && !prevHead)) || indent;

    if (split) {
      cur = { type:'para', runs: [], lines: [], head: isHead, level: level, align: align, x0: ln.x0,
              page: pi, firstOfPage: !blk.some(b => b.page === pi), rtl: rtl, yTop: ln.y, yBot: ln.y };
      blk.push(cur);
    } else {
      const last = cur.runs[cur.runs.length-1];
      if (last && !/\s$/.test(last.str)) last.str += ' ';
    }
    ln.runs.forEach(r => {
      const last = cur.runs[cur.runs.length-1];
      if (last && last.bold === r.bold && last.ital === r.ital && last.fam === r.fam && last.color === r.color) last.str += r.str;
      else cur.runs.push({ str: r.str, bold: r.bold, ital: r.ital, fs: r.fs, fam: r.fam, color: r.color });
    });
    cur.lines.push(ln);
    if (isHead && ln.fs >= body*1.6) cur.level = 1;
    if (cur) { cur.yBot = Math.min(cur.yBot, ln.y); cur.yTop = Math.max(cur.yTop, ln.y); }
    prevHead = isHead;
    prevEnded = isHead || (rightMax > 0 && ln.x1 < rightMax - lineH*2.5);
    prev = ln;
  });
  /* finalize text + rtl on the paragraphs we just added */
  blk.forEach(b => { if (b.type==='para' && b.page===pi && b.text===undefined) {
    b.text = b.runs.map(r=>r.str).join('');
    b.rtl = /[؀-ۿ]/.test(b.text);
  }});
}

