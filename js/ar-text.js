/* Doctor PDF — fixes for Arabic text as pdf.js hands it over. One copy, loaded by pdf-to-word, pdf-to-excel
   (before pdf-layout.js), extract-text and edit-pdf. Bump the ?v= in those four pages when this file changes.
   Until 2026-10-09 the same two functions were pasted in three places. */
/* some fonts/producers (Chrome, many Arabic PDFs) map Arabic yeh/heh glyphs to the Persian code points
   ی (U+06CC) / ھ (U+06BE): looks identical but breaks search in Word. Fold them to ي / ه when the page
   is Arabic (has ة) and has no Persian/Urdu-only letters (پ چ ژ گ ڈ ٹ ں ے). */
function foldPersianForms(content) {
  const nf = t => (t && t.normalize) ? t.normalize('NFKC') : (t || '');
  const all = content.items.map(it => nf(it.str)).join('');
  if (!/[\u06CC\u06BE]/.test(all) || !/\u0629/.test(all) || /[\u067E\u0686\u0698\u06AF\u0688\u0679\u06BA\u06D2]/.test(all)) return;
  content.items.forEach(it => { if (typeof it.str === 'string') it.str = nf(it.str).replace(/\u06CC/g, '\u064A').replace(/\u06BE/g, '\u0647'); });
}

/* How wide must the gap between two pieces of a line be to count as a space? The tools' rule is 0.18 of the font size.
   That is too wide for a file whose pieces are whole words with a narrow space between them: Word + Sakkal Majalla has a
   space 0.15 wide, so every space was lost, and Word tucks the space before an initial kaf to 0.12 in Calibri. On such
   a page a gap is either "touching" (under 0.04) or a space, with nothing in between - so when a page has gaps between
   0.10 and 0.18 and (almost) none between 0.04 and 0.10, a gap wider than 0.10 is a space on that page. A page whose
   letters are separate pieces has gaps of every size inside its words and keeps 0.18. Lines are found the way the tools
   find them (pieces whose baselines are within half a font size). */
function wordGapFactor(content) {
  const rows = [];
  for (const it of (content && content.items) || []) {
    if (!it.str || !it.str.trim() || !it.transform) continue;
    const t = it.transform, sx = Math.hypot(t[0], t[1]) || 1;
    if (Math.abs(t[1]) / sx > 0.15) continue;                          /* rotated text is not part of a line */
    rows.push({ x: t[4], y: t[5], w: it.width || 0, fs: Math.abs(t[3]) || Math.abs(t[0]) || it.height || 12, s: it.str });
  }
  rows.sort((a, b) => (b.y - a.y) || (a.x - b.x));
  const lines = []; let cur = null;
  for (const r of rows) {
    if (!cur || Math.abs(r.y - cur.y) > Math.max(2, r.fs * 0.5)) { cur = { y: r.y, rows: [] }; lines.push(cur); }
    cur.rows.push(r);
  }
  let pairs = 0, band = 0, narrow = 0;
  for (const ln of lines) {
    ln.rows.sort((a, b) => a.x - b.x);
    for (let i = 1; i < ln.rows.length; i++) {
      const p = ln.rows[i - 1], c = ln.rows[i], g = (c.x - (p.x + p.w)) / c.fs;
      pairs++;
      if (g <= 0.04 || g > 0.18 || harakaAtGap(p.s, c.s)) continue;       /* touching, a plain space, or a haraka's own room */
      if (g <= 0.10) band++; else narrow++;
    }
  }
  return (pairs >= 10 && narrow >= 3 && band <= Math.max(1, pairs * 0.02)) ? 0.10 : 0.18;
}
/* A narrow gap beside a haraka is where the haraka sits, not a space: a word that ends in fathatan + alef is drawn as the
   word, the fathatan, then the alef a little apart. In a right-to-left line the gap touches the START of the left
   piece's text and the END of the right piece's text. */
function harakaAtGap(leftStr, rightStr) {
  const mark = c => (c >= 0x64B && c <= 0x65F) || c === 0x670;
  const l = leftStr || '', r = rightStr || '';
  return (l.length > 0 && mark(l.charCodeAt(0))) || (r.length > 0 && mark(r.charCodeAt(r.length - 1)));
}
/* Is the gap between two neighbouring pieces of a line a space? g = the gap in font sizes, f = the page's wordGapFactor,
   the two strings = the text of the piece on the left and of the piece on the right. With f = 0.18 this is the old rule. */
function gapIsSpace(g, f, leftStr, rightStr) {
  if (g > 0.18) return true;
  return g > f && !harakaAtGap(leftStr, rightStr);
}

/* pdf.js unfolds presentation forms (ONE character that stands for two or three letters, like the joined lam-meem
   U+FCCC of many book fonts) BEFORE it puts a right-to-left line into reading order, so the letters of every such
   character come out swapped: "ila al-janna allati" reads alef-maksura-lam, jeem-lam, yeh-teh. The four text tools ask
   pdf.js not to unfold (getTextContent's disableNormalization) and call this afterwards, when the line is in reading
   order. It unfolds exactly the characters pdf.js itself would have (the ranges of its NormalizeRegex, pdf.js 3.11.174),
   so every other character reaches the tools as it did before. */
const DPDF_UNFOLD = [[0xA0, 0xA0], [0xB5, 0xB5], [0x37E, 0x37E], [0xEB3, 0xEB3], [0x2000, 0x200A], [0x202F, 0x202F], [0x2126, 0x2126],
  [0xFB00, 0xFB04], [0xFB06, 0xFB06], [0xFB20, 0xFB36], [0xFB38, 0xFB3C], [0xFB3E, 0xFB3E], [0xFB40, 0xFB41], [0xFB43, 0xFB44],
  [0xFB46, 0xFBA1], [0xFBA4, 0xFBA9], [0xFBAE, 0xFBB1], [0xFBD3, 0xFBDC], [0xFBDE, 0xFBE7], [0xFBEA, 0xFBF8], [0xFBFC, 0xFBFD],
  [0xFC00, 0xFC5D], [0xFC64, 0xFCF1], [0xFCF5, 0xFD3D], [0xFD88, 0xFD88], [0xFDF4, 0xFDF4], [0xFDFA, 0xFDFB],
  [0xFE71, 0xFE71], [0xFE77, 0xFE77], [0xFE79, 0xFE79], [0xFE7B, 0xFE7B], [0xFE7D, 0xFE7D]];
/* one string, as unfoldForms changes the text of a piece (dropFakeSpaces matches a piece's text to its glyphs with it) */
function unfoldIn(c) { if (c < 0xA0) return false; for (let i = 0; i < DPDF_UNFOLD.length; i++) { const r = DPDF_UNFOLD[i]; if (c < r[0]) return false; if (c <= r[1]) return true; } return false; }
const DPDF_LONG_ST = String.fromCharCode(0x17F) + 't';             /* pdf.js writes U+FB05 as long-s + t */
/* alef with fathatan drawn as one glyph (U+FD3C / U+FD3D): the fathatan first, on the letter before the alef - what
   the tools gave before unfoldForms existed and what Chrome's PDF engine gives for the same glyph */
const DPDF_TANWEEN_ALEF = String.fromCharCode(0x64B, 0x627);
function unfoldText(s) {
  let out = '', run = '', hit = false;
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (c === 0xFD3C || c === 0xFD3D) { if (run) { out += run.normalize('NFKC'); run = ''; } out += DPDF_TANWEEN_ALEF; hit = true; continue; }
    if (unfoldIn(c)) { run += ch; hit = true; continue; }
    if (run) { out += run.normalize('NFKC'); run = ''; }
    if (c === 0xFB05) { out += DPDF_LONG_ST; hit = true; } else out += ch;
  }
  return hit ? out + (run ? run.normalize('NFKC') : '') : s;
}
function unfoldForms(content) {
  content.items.forEach(it => {
    const s = it.str;
    if (typeof s !== 'string' || !s) return;
    const u = unfoldText(s);
    if (u !== s) it.str = u;
  });
}

/* pdf.js reverses RTL text CHARACTER by character, so a ligature glyph whose ToUnicode is two
   characters (Word's lam-alef "لأ") comes out swapped ("األعمال", "كابالت"). The operator list has
   the glyphs in visual order with each ligature as ONE unit, so we know where every ligature sits
   and which letters surround it, and swap only those occurrences ("ألف", "إلى" stay untouched). */
function fixRtlLigatures(ol, content) {
  const OPS = pdfjsLib.OPS, arRe = /[؀-ۿ]/;
  const units = [];
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i];
    if (fn !== OPS.showText && fn !== OPS.showSpacedText) continue;
    const gl = ol.argsArray[i] && ol.argsArray[i][0];
    if (!Array.isArray(gl)) continue;
    gl.forEach(g => { if (g && typeof g === 'object' && typeof g.unicode === 'string' && g.unicode !== '') units.push(g.unicode); });
  }
  const rev = t => [...t].reverse().join('');
  const isAr = ch => !!ch && arRe.test(ch) && !/\s/.test(ch);
  const fixes = [];
  units.forEach((u, i) => {
    if ([...u].length < 2 || !arRe.test(u)) return;
    /* up to 2 Arabic neighbour glyphs each side; 'edge' = the word ends there */
    const side = dir => { const out = []; let k = i + dir;
      for (; k >= 0 && k < units.length && out.length < 2; k += dir) { if (!isAr(units[k])) break; out.push(units[k]); }
      return { g: out, edge: out.length < 2 }; };
    const L = side(-1), R = side(1);            /* visual left / right */
    /* pdf.js output = reverse(L2 L1 lig R1 R2) = rev(R2) rev(R1) rev(lig) rev(L1) rev(L2) */
    /* a neighbouring ligature may already be fixed (or not yet): accept both spellings of the context */
    const variants = [];
    [true, false].forEach(revNb => {
      const nb = g => ([...g].length > 1 && !revNb) ? g : rev(g);
      const before = R.g.map(nb).reverse().join(''), after = L.g.map(nb).join('');
      const v = { bad: before + rev(u) + after, good: before + u + after };
      if (!variants.some(x => x.bad === v.bad)) variants.push(v);
    });
    fixes.push({ variants, needStart: R.edge, needEnd: L.edge });
  });
  if (!fixes.length) return;
  const items = content.items.filter(it => typeof it.str === 'string' && arRe.test(it.str));
  fixes.forEach(f => {
    for (const v of f.variants) {
      if (v.bad === v.good) return;
      for (const it of items) {
        let from = 0, at;
        while ((at = it.str.indexOf(v.bad, from)) >= 0) {
          const okS = !f.needStart || !isAr(it.str[at - 1]);
          const okE = !f.needEnd || !isAr(it.str[at + v.bad.length]);
          if (okS && okE) { it.str = it.str.slice(0, at) + v.good + it.str.slice(at + v.bad.length); return; }
          from = at + 1;
        }
      }
    }
  });
}

/* Which fonts draw two Arabic letters as ONE glyph whose text is both letters (Word's lam-alef in every font, and nearly every
   joined pair in Arabic Typesetting). fixRtlLigatures needs the page's operator list for them, and the operator list costs
   time, so extract-text and edit-pdf used to ask for it only on a page that showed a reversed lam-alef with a hamza
   ("األ"). That missed every other pair: Arabic Typesetting read 91 words of 181 in extract-text and 149 in PDF->Word,
   which asks on every page (A-028 b). Now a page is asked about when it has Arabic in a font known to draw such glyphs,
   or in a font not yet settled. A font is settled - no such glyphs - after three asked pages or 400 Arabic letters
   without one; a whole file is settled after 1,500 Arabic letters on asked pages without one in any font (lam-alef
   alone comes about once in a hundred letters, and some files have a new font on every page).
   noteLigatureFonts(ol, content) is called with every operator list fetched for this. Fonts are pdf.js's loaded
   names (g_d<file>_f<n>), so each file starts afresh. */
function mayNeedLigatureFix(content) {
  const S = noteLigatureFonts.state || { lig: {}, plain: {}, files: {} };
  return content.items.some(it => {
    if (!it.fontName || typeof it.str !== 'string' || !arabicIn(it.str)) return false;
    if (S.lig[it.fontName]) return true;
    const file = S.files[it.fontName.split('_f')[0]];
    if (file && !file.lig && file.letters >= 1500) return false;
    return !S.plain[it.fontName];
  });
}
function noteLigatureFonts(ol, content) {
  const O = pdfjsLib.OPS, arRe = /[؀-ۿ]/;
  const S = noteLigatureFonts.state || (noteLigatureFonts.state = { lig: {}, plain: {}, seen: {}, files: {} });
  const found = {}, stack = [];
  let f = '';
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i], a = ol.argsArray[i];
    if (fn === O.save || fn === O.paintFormXObjectBegin) stack.push(f);
    else if (fn === O.restore || fn === O.paintFormXObjectEnd) { if (stack.length) f = stack.pop(); }
    else if (fn === O.setFont) f = a[0];
    else if ((fn === O.showText || fn === O.showSpacedText) && Array.isArray(a && a[0]) && !found[f]) {
      for (const g of a[0]) if (g && typeof g === 'object' && typeof g.unicode === 'string' && [...g.unicode].length > 1 && arRe.test(g.unicode)) { found[f] = true; break; }
    }
  }
  const fileOf = k => { const key = k.split('_f')[0]; return S.files[key] || (S.files[key] = { letters: 0, lig: false }); };
  Object.keys(found).forEach(k => { S.lig[k] = true; fileOf(k).lig = true; });
  const letters = {};                                  /* Arabic letters each font writes on this page */
  content.items.forEach(it => {
    if (!it.fontName || typeof it.str !== 'string') return;
    let n = 0;
    for (const ch of it.str) { const c = ch.codePointAt(0); if ((c >= 0x620 && c <= 0x64A) || (c >= 0x671 && c <= 0x6D3) || (c >= 0xFB50 && c <= 0xFEFC)) n++; }
    if (n) letters[it.fontName] = (letters[it.fontName] || 0) + n;
  });
  Object.keys(letters).forEach(k => {
    fileOf(k).letters += letters[k];
    if (S.lig[k]) return;
    const s = S.seen[k] || (S.seen[k] = { pages: 0, letters: 0 });
    s.pages++; s.letters += letters[k];
    if (s.pages >= 3 || s.letters >= 400) S.plain[k] = true;
  });
}

/* ── Harakat drawn as pieces of their own ──────────────────────────────────────────────────────────
   A fathatan, a shadda ... is often drawn as a piece of its own (zero width, or the room it takes). The line builders order
   a line's pieces by their left end and turn gaps into spaces, so such a piece was read on the wrong side of its word -
   Word's zero-width fathatan of "qalilan" stands INSIDE the word's box near its left end, and came out before the word - or
   it opened a space inside the word ("yawman" read "yaw", space, "man": 8,748 places in 15 of 44 test files in
   extract-text). Two rules for extract-text, edit-pdf and js/pdf-layout.js (A-028 c; PDF->Word had the second since A-030):
   placeHarakat(pieces) - a TANWEEN piece (fathatan, dammatan, kasratan) standing inside the box of a piece that is one
     Arabic word is written at the end of that word, before its final alef. Tanween only ever sits on a word's last letter,
     so its place needs no measuring. Other harakat are left where the pieces put them: the box of a drawn mark does not
     say which letter it is on (a first version placed every haraka by its position and moved shaddas and dammas that had
     been right one letter on: "tamaththal", "yudda'i"). The line's pieces come back without the placed ones. Pieces are
     { str, x, w } of one line, x growing to the right.
   spaceAfter(pieces, i, gapF, fsKey) - the gap before piece i is measured from the last piece that has a letter, never
     from a harakat piece; returns the index of the piece the space follows (the letter piece when the harakat sit on
     piece i, else i - 1), or -1 for no space. fsKey names the pieces' font size field. */
function harakatOnly(s) {
  if (!s) return false;
  for (let k = 0; k < s.length; k++) { const c = s.charCodeAt(k); if (!((c >= 0x64B && c <= 0x65F) || c === 0x670)) return false; }
  return true;
}
function placeHarakat(pieces) {
  const tanween = s => { if (!s) return false; for (let k = 0; k < s.length; k++) { const c = s.charCodeAt(k); if (c < 0x64B || c > 0x64D) return false; } return true; };
  /* Word from 2026 writes "qalilan" as the word without its final alef and a fathatan glyph whose text is "fathatan, alef"
     (A-035): that piece goes at the end of the word in the same way */
  const tanAlef = s => !!s && s.length === 2 && s.charCodeAt(0) >= 0x64B && s.charCodeAt(0) <= 0x64D && s.charCodeAt(1) === 0x627;
  if (!pieces.some(p => tanween(p.str) || tanAlef(p.str))) return pieces;
  const isMk = c => (c >= 0x64B && c <= 0x65F) || c === 0x670;
  /* one Arabic word: letters and harakat only, no space, nothing Latin */
  const oneWord = s => typeof s === 'string' && arabicIn(s) && !harakatOnly(s) && /^[ء-ٰٟ-ۓ]+$/.test(s);
  const hosts = pieces.filter(p => p.w > 0 && oneWord(p.str) && !tanAlef(p.str));   /* "fathatan, alef" is a piece to place, not a word */
  const out = [];
  for (const p of pieces) {
    const withAlef = tanAlef(p.str);
    if (!tanween(p.str) && !withAlef) { out.push(p); continue; }
    const mid = p.x + (p.w || 0) / 2;
    const h = hosts.find(q => mid > q.x && mid < q.x + q.w);
    if (!h || [...h.str].some(ch => ch.charCodeAt(0) >= 0x64B && ch.charCodeAt(0) <= 0x64D)) { out.push(p); continue; }   /* a word has one tanween */
    let at = h.str.length;
    while (at > 0 && isMk(h.str.charCodeAt(at - 1))) at--;                   /* the word's last letter */
    if (withAlef && at >= 1 && h.str.charCodeAt(at - 1) === 0x627) { out.push(p); continue; }   /* the word has its alef already */
    if (!withAlef && at >= 1 && h.str.charCodeAt(at - 1) === 0x627) at--;    /* a final alef carries no tanween: it goes on the letter before
                                                                                 (before the alef, even when that letter is in another piece) */
    else at = h.str.length;
    if (h.str0 == null) h.str0 = h.str;   /* the space rule reads the piece as drawn: a tanween placed at the end of the text is not
                                             one beside the gap (harakaAtGap), or a narrow space after the word is lost (Sakkal Majalla) */
    h.str = h.str.slice(0, at) + p.str + h.str.slice(at);
  }
  return out;
}
function spaceAfter(pieces, i, gapF, fsKey) {
  const c = pieces[i];
  if (i === 0 || harakatOnly(c.str)) return -1;
  let b = i - 1;
  while (b > 0 && harakatOnly(pieces[b].str)) b--;
  if (harakatOnly(pieces[b].str)) b = i - 1;                                 /* nothing but harakat before this piece */
  const pc = pieces[b], fs = c[fsKey] || 12;
  if (!gapIsSpace((c.x - (pc.x + pc.w)) / fs, gapF, pc.str0 != null ? pc.str0 : pc.str, c.str0 != null ? c.str0 : c.str)) return -1;
  if (b < i - 1) {
    const m0 = pieces[b + 1], m1 = pieces[i - 1];
    if ((m0.x - (pc.x + pc.w)) > (c.x - (m1.x + m1.w))) return b;           /* the harakat sit on piece i: the space goes before them */
  }
  return i - 1;
}

/* ── Brackets the page draws mirrored in an Arabic line (A-038) ─────────────────────────────────────────────
   In a right-to-left line a bracket is shown mirrored: the "(" that opens "( أرضي )" stands on the right of the word.
   Some programs write each bracket's text as it is shown, so when the line is put back in reading order (by pdf.js for a
   right-to-left piece, by the line builders for a line drawn left to right) it comes out ") أرضي (" - in all four text
   tools, on a Sharjah Municipality certificate and in thousands of lines of the test books ("]1[بن زيد", ")مترجم("). Other
   programs write the text the right way and must be left alone ("جمنون-ضاد" reads right today; Chrome's engine, which
   turns every bracket round, gets 3,203 of its lines wrong). So only a file that writes them mirrored is touched
   (bracketsMirrored, below), and there each line is judged by itself, one bracket kind at a time:
   its brackets are turned round only when that leaves fewer of them unpaired, and a line whose brackets already pair, or
   that holds one bracket only (a quotation that goes on into the next line), is not touched. A bracket that closes right
   after a Latin word or opens right before one is never turned ("(Relay) ثم )عربي(" keeps the Latin pair; a line
   "Trays ) ... (Flexible" between two lines of a Latin list is left as it is - a first version paired those two).
   bracketSwaps(text) - the indexes of the brackets to turn round (none for a line without Arabic); fixBrackets(text) -
   the text with them turned; fixRunBrackets(runs, key) - the same across the pieces of one line (runs[i][key] = text). */
function bracketSwaps(text) {
  if (!/[؀-ۿ]/.test(text)) return [];
  const letter = ch => /[A-Za-z؀-ۿ]/.test(ch), latin = ch => /[A-Za-z]/.test(ch);
  const side = (i, step) => { for (let k = i + step; k >= 0 && k < text.length; k += step) if (letter(text[k])) return text[k]; return ''; };
  const out = [];
  for (const [o, c] of [['(', ')'], ['[', ']'], ['{', '}'], ['«', '»']]) {
    const pos = [];
    for (let i = 0; i < text.length; i++) if (text[i] === o || text[i] === c) pos.push(i);
    if (pos.length < 2) continue;
    const unpaired = turn => {
      let depth = 0, lone = 0;
      for (const i of pos) { const ch = turn.has(i) ? (text[i] === o ? c : o) : text[i]; if (ch === o) depth++; else if (depth) depth--; else lone++; }
      return lone + depth;
    };
    /* a bracket that closes right after a Latin word, or opens right before one, belongs to that Latin phrase and is
       never turned: "Trays )" closes "(Cable Trays" begun on the line before, "(Flexible" opens what goes on in the next */
    /* ... unless it stands right against an Arabic word on its other side with a space towards the Latin one: in
       "الوطني )ش.م.ع(  Emirates (PJSC)" the bracket after the ain is the Arabic word's own (A-056) */
    const stuck = i => { const at = text[i] === c ? i + 1 : i - 1, far = text[i] === c ? i - 1 : i + 1, l = side(i, text[i] === c ? 1 : -1);
      return /\S/.test(text[at] || '') && !/\S/.test(text[far] || '') && !!l && !latin(l); };
    const turn = new Set(pos.filter(i => (text[i] === c ? !latin(side(i, -1)) : !latin(side(i, 1))) || stuck(i)));
    if (unpaired(turn) < unpaired(new Set())) turn.forEach(i => out.push(i));
  }
  return out.sort((a, b) => a - b);
}
/* Whether a file writes its brackets mirrored is a habit of the program that made it, so the whole file decides: a line
   that only pairs when turned is counted against a line that pairs as it is, page after page, and the lines are turned
   only while the first kind are more. Measured on 45 files: the files that write them mirrored have almost
   no line right (0002337: 3 right, 2,829 to turn; the Arabic contract 0 / 5), the others almost none to turn - and those
   few are a bracket closing what began on the line before and one opening what goes on in the next ("السابقة) ...
   متشابهة (رسـ"; Dr. Gilani's «التركيبات»: 919 right, 23 to turn; «جمنون-ضاد»: 2,439 / 13), which must stay.
   bracketsMirrored(texts, key) - the finished lines of one page, key = the file (font ids are g_d<file>_f<font>):
   true when this file's lines are to be turned. docKeyOf(content) gives the key of a page's text content. */
function docKeyOf(content) {
  const it = content && content.items && content.items.find(i => i.fontName);
  return it ? it.fontName.split('_f')[0] : '';
}
function bracketsMirrored(texts, key) {
  const S = bracketsMirrored.state || (bracketsMirrored.state = {}), s = S[key] || (S[key] = { right: 0, turn: 0 });
  texts.forEach(t => {
    if (!t || !/[؀-ۿ]/.test(t)) return;
    if (bracketSwaps(t).length) { s.turn++; return; }
    let n = 0, lone = 0;
    for (const [o, c] of [['(', ')'], ['[', ']'], ['{', '}'], ['«', '»']]) {
      let d = 0;
      for (const ch of t) { if (ch === o) { d++; n++; } else if (ch === c) { n++; if (d) d--; else lone++; } }
      lone += d;
    }
    if (n >= 2 && !lone) s.right++;
  });
  return s.turn > s.right;
}
function fixBrackets(text) {
  const sw = bracketSwaps(text);
  if (!sw.length) return text;
  const M = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '«': '»', '»': '«' }, a = text.split('');
  sw.forEach(i => { a[i] = M[a[i]] || a[i]; });
  return a.join('');
}
function fixRunBrackets(runs, key) {
  const text = runs.map(r => r[key] || '').join(''), sw = new Set(bracketSwaps(text));
  if (!sw.size) return 0;
  const M = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '«': '»', '»': '«' };
  let at = 0;
  runs.forEach(r => { const s = r[key] || ''; let t = ''; for (let k = 0; k < s.length; k++) t += sw.has(at + k) ? (M[s[k]] || s[k]) : s[k]; at += s.length; r[key] = t; });
  return sw.size;
}

/* ── A space typed in English mode, drawn on the far side of the Latin word (A-034) ─────────────────────────
   In an Arabic Word file a space typed while the keyboard is in English becomes part of the Latin phrase, and Word draws
   it on the phrase's other side: the page itself shows "أوPhase Faults ، ففى" and "تستطيع نقل الـData  أو" - the Latin
   word glued to the Arabic word before it, the space (or the two) after it. Two signs that a space was moved, measured on
   8,725 Latin words / numbers in 45 test files (most in Dr. Gilani's books):
   (a) glued on the reading-before side and a gap of two word spaces after it (1.97 to 2.04 times the line's own space):
       a space goes before the phrase too;
   (b) glued before and one space after, then a mark that is written right after a word (، . : ؛ ) » ...): the space goes
       before the phrase and the one before the mark goes (none before the phrase after an opening bracket or quote).
   A Latin word glued to the word before with an ordinary space after ("و130 هاتف", "الــSwitch يقوم") is left alone:
   nothing on the page says a space was meant there. So are an exponent or note mark (a smaller or raised piece), a
   number glued to one Arabic letter (a unit: "م2"), and a phrase that starts with a mark of the word before (": BTU").
   The phrase runs from its first to its last Latin piece, marks between included ("Ring Main Unit, RMU").
   fixTypedSpaces(chunks, spaceAt, fsKey) - one line's pieces left to right ({ str, x, w }); spaceAt[i] (i >= 1) is true
   when a space is written between chunks[i - 1] and chunks[i]. Changes spaceAt in place; returns how many runs it moved. */
function fixTypedSpaces(chunks, spaceAt, fsKey) {
  const AR = /[؀-ۿ]/, LAT = /[A-Za-z0-9]/, c = chunks, n = c.length;
  if (n < 3) return 0;
  const gaps = [];                                                  /* the line's own word space: gaps between Arabic pieces */
  for (let i = 1; i < n; i++) if (AR.test(c[i].str) && AR.test(c[i - 1].str)) { const g = c[i].x - (c[i - 1].x + c[i - 1].w); if (g > (c[i][fsKey] || 12) * 0.08) gaps.push(g); }
  if (gaps.length < 2) return 0;
  gaps.sort((a, b) => a - b);
  const sp = gaps[gaps.length >> 1], edge = s => /^\s|\s$/.test(s);
  let moved = 0;
  for (let i = 0; i < n; i++) {
    if (AR.test(c[i].str) || !LAT.test(c[i].str)) continue;
    /* the phrase runs to its last Latin piece before the next Arabic one, marks between included ("Ring Main Unit, RMU") */
    let j = i;
    for (let m = i + 1; m < n && !AR.test(c[m].str); m++) if (LAT.test(c[m].str)) j = m;
    const R = c[j + 1], L = c[i - 1];                                /* R is read just before the phrase, L just after it */
    /* a smaller or raised piece is an exponent or a note mark ("م2" is square metres), not a word */
    const level = x => (!R[fsKey] || !x[fsKey] || x[fsKey] >= R[fsKey] * 0.85) && (R.y == null || x.y == null || Math.abs(x.y - R.y) < (R[fsKey] || 12) * 0.15);
    /* what is read first in the phrase sits against R: a mark that belongs to the word before (": BTU") stays glued to it,
       and a number glued to one Arabic letter is a unit ("925 م2") */
    const first = c[j].str.trim()[0] || '', unit = R && /^[0-9.,%]+$/.test(c.slice(i, j + 1).map(x => x.str).join('')) && R.str.trim().length === 1;
    if (L && R && AR.test(R.str) && !spaceAt[j + 1] && spaceAt[i] && !edge(R.str) && !edge(c[j].str) && !edge(L.str) && !edge(c[i].str)
        && (R.x - (c[j].x + c[j].w)) < sp * 0.3 && c.slice(i, j + 1).every(level) && !/[،؛,.:;!?؟)\]»]/.test(first) && !unit) {
      const gL = (c[i].x - (L.x + L.w)) / sp, open = /[(\[«“"]$/.test(R.str);   /* no space after an opening bracket or quote */
      if (/^[،؛,.:;!?؟)\]»”"']/.test(L.str) && !/^(\.\.|…)/.test(L.str) && gL >= 0.6 && gL <= 2.4) {   /* a row of dots is a leader, not a full stop */
        if (!open) spaceAt[j + 1] = true;
        spaceAt[i] = false; moved++;
      } else if (gL >= 1.7 && gL <= 2.4 && !open) { spaceAt[j + 1] = true; moved++; }
    }
    i = j;
  }
  return moved;
}

/* ── Latin words and numbers inside a right-to-left line (A-033) ──────────────────────────────────────
   extract-text, edit-pdf and js/pdf-layout.js (lines and table cells) turn a line drawn left to right into reading order,
   then turn each run of Latin words and numbers back so it reads left to right. A run goes from a piece with a Latin
   letter or a digit to the last such piece before the next Arabic one; marks and spaces between them go with it ("High
   Street", "2026 / 04", "Phase - Faults"). A mark at either END of a run is not part of it: the Unicode bidi rules (the
   rules Word drew the line by) give a mark between a Latin word or number and Arabic the direction of the Arabic line, so
   it is drawn - and read - on the Arabic side. The runs used to take every mark up to the next Arabic word: "1- الشروط"
   came out "-1الشروط" and «بشارع "High Street" الشهير» came out «بشارع ""High Street». A percent, currency or degree sign
   right beside a number (no gap) is part of the number by the same rules, so it turns with it ("%10" stays "%10").
   (Left as drawn: two numbers with a space between them, "000 150" for a typed "150 000" - the page looks the same
   whether Word turned them round or the writer had already fixed them with a hidden direction mark.)
   flipLtrRuns(list, textOf, setText) - list in reading order; textOf(item) gives its text (a space for a gap). Changes list
   in place. setText(item, text) returns the item with a new text (optional: without it a piece's own text is never
   reordered, see numberRunOrder). */
function flipLtrRuns(list, textOf, setText) {
  const txt = list.map(x => textOf(x) || '');
  const kind = txt.map(s => /[؀-ۿ]/.test(s) ? 'R' : /[A-Za-z0-9]/.test(s) ? 'L' : 'N');
  const num = k => k >= 0 && k < list.length && kind[k] === 'L' && /[0-9]/.test(txt[k]);
  txt.forEach((s, k) => { if (kind[k] === 'N' && /^[#$%°¢£¤¥‰‱′″±₠-⃏]+$/.test(s) && (num(k - 1) || num(k + 1))) kind[k] = 'L'; });
  let i = 0;
  while (i < list.length) {
    if (kind[i] !== 'L') { i++; continue; }
    let last = i, j = i + 1;
    for (; j < list.length && kind[j] !== 'R'; j++) if (kind[j] === 'L') last = j;
    const seg = list.slice(i, last + 1), nr = numberRunOrder(txt.slice(i, last + 1));   /* two numbers and a mark between them (A-048) */
    if (nr && (setText || nr.texts.every((t, k) => t === txt[i + k]))) {
      nr.order.forEach((o, k) => { list[i + k] = nr.texts[o] === txt[i + o] ? seg[o] : setText(seg[o], nr.texts[o]); });
    } else {
      seg.reverse();
      for (let k = 0; k < seg.length; k++) list[i + k] = seg[k];
    }
    i = j;
  }
}

/* ── Two numbers and a mark between them inside a right-to-left line (A-048) ────────────────────────────────
   The novel «جمنون» writes «بدأت عام 1429 هـ- 2009 وانتهت 1435- 2015». Word draws it by the Unicode bidi rules (UAX #9):
   a mark between two numbers takes the direction of the Arabic line (N1: numbers count as right-to-left for the marks
   around them), unless it is ONE separator touching both numbers (W4: "2026-09-10", "1,250.5", "10:30" are one number).
   So the page shows, left to right, "2015 -1435" and "2009 -" + "ه": read right to left that is «1435- 2015» and «ه- 2009».
   flipLtrRuns turned the whole run round («2015 -1435»), and a piece holding a number and a mark ("2009 -", made by the
   Calibri repair, or by pdf.js from one run of glyphs) stayed as drawn («ه2009 -»). Chrome's engine gives «-1435 2015».
   Which way a mark between two numbers was typed shows in what it is glued to: glued to the number on its LEFT on the page
   ("12, 34") it was written left to right and the run stays as it is; glued to the number on its right ("2015 -1435") or
   to neither ("12 - 14"), the numbers are two and read right to left. Left as before: digit groups with spaces only
   ("150 000", A-033), marks glued to a number at the ends of a run ("(12)", "%10"), any run with a letter of any script
   - Latin, Greek «α», «Ø» - (the rules then depend on what comes before, W7), and any run where a bracket or a quote would
   move. Measured on 44 files: 277 lines changed, all reorders; read against the drawn pages they are ranges and ratios now
   read from the right («1946 - 1964م», «من 0 : 1», «النسبة 2 : 1»), chapter-figure numbers («شكل 1- 17»), a label's colon
   or a sentence's full stop on its side («سنة التأسيس: 1949», «العام 1949 .»). The output is the text the writer typed:
   shown right to left (Word, a text box) it looks like the page. Where the writer typed a number backwards so the page
   looks left to right (an ISBN «8 – 66 – 6818- 977- 978», an equation cut at a line end «( = 0.16+0.3»), that is what
   comes out.
   numberRunOrder(texts) - texts: one run's pieces in reading order, each piece's text as drawn (left to right). Returns
   null (turn the run round as before) or { order, texts }: the pieces in reading order and each piece's text. */
function numberRunOrder(texts) {
  if (!texts.some(s => /[0-9]/.test(s)) || texts.some(s => !s || /\p{L}/u.test(s))) return null;
  const V = [];                                         /* the run's characters as drawn, left to right, with their piece */
  for (let k = texts.length - 1; k >= 0; k--) for (const c of texts[k]) V.push({ c: c, o: k });
  const dig = c => c >= '0' && c <= '9', sp = c => /\s/.test(c);
  const units = [];                                     /* [from, to] in V: what reads left to right */
  for (let p = 0; p < V.length; p++) {
    if (!dig(V[p].c)) continue;
    let e = p; while (e + 1 < V.length && dig(V[e + 1].c)) e++;
    const u = units[units.length - 1];
    if (u) {
      const gap = V.slice(u[1] + 1, p).map(x => x.c).join('');
      /* no space (one number: W4), spaces only (digit groups), or a mark glued to the left number: one unit, as before */
      if (!/\s/.test(gap) || !/\S/.test(gap) || !sp(gap[0])) { u[1] = e; p = e; continue; }
    }
    units.push([p, e]); p = e;
  }
  if (units.length < 2 && units[0][0] === 0 && units[0][1] === V.length - 1) return null;
  /* a mark glued to the first or last number (no space between) stays with it; past a space it is the line's */
  const f = units[0], l = units[units.length - 1];
  while (f[0] > 0 && !sp(V[f[0] - 1].c)) f[0]--;
  while (l[1] < V.length - 1 && !sp(V[l[1] + 1].c)) l[1]++;
  const lvl = V.map(() => 1);
  units.forEach(u => { for (let p = u[0]; p <= u[1]; p++) lvl[p] = 2; });
  if (lvl.every(v => v === 2)) return null;
  if (V.some((x, p) => lvl[p] === 1 && /[()[\]{}<>«»‹›“”„"'‘’﴾﴿]/.test(x.c))) return null;   /* brackets and quotes: never moved here */
  /* reading order: the run turned round, each unit then read left to right */
  const R = [];
  for (let p = V.length - 1; p >= 0;) {
    if (lvl[p] === 1) { R.push(V[p]); p--; continue; }
    let s = p; while (s > 0 && lvl[s - 1] === 2) s--;
    for (let q = s; q <= p; q++) R.push(V[q]);
    p = s - 1;
  }
  const order = [], out = texts.map(() => '');
  for (let p = 0; p < R.length; p++) {
    const o = R[p].o;
    if (!p || R[p - 1].o !== o) { if (order.includes(o)) return null; order.push(o); }   /* a piece split in two: leave the run */
    out[o] += R[p].c;
  }
  return { order: order, texts: out };
}

/* ── Table cells inside one line (A-039 / A-040) ──────────────────────────────────────────────────────
   The pieces of one line can sit in different cells of a table row (or in two columns of a page). A gap wider than twice
   the font size, 16 pt at least, is a cell gap, not a space between two words - the rule js/pdf-layout.js has long used
   to cut a line into cells for its table finder. It is measured from the end of all the ink so far, so a space piece
   drawn across the gap (the Sharjah Municipality certificate draws one 128 pt wide) does not join two cells. Measured on
   48 test files (other-readers/cell-gaps.js): 2,005 Arabic lines and 155 lines without Arabic hold such a gap.
   cellCuts(pieces, fsKey) - one line's pieces left to right ({ str, x, w }); cut[i] is true when a new cell starts at
     pieces[i] (never at a space or harakat piece).
   flipLtrRunsInCells(list, textOf, isCut, setText) - flipLtrRuns for each cell of a line already in reading order; isCut(item)
     marks the separators. A run of Latin words and numbers never reaches across a cell gap: in an Arabic table row the
     amount and the yield of two cells read in column order ("الإيجار 205,788 6.81%"), not "الإيجار 6.81% 205,788".
   pageReadsRtl(content) - the page holds more Arabic letters than Latin ones. */
function cellCuts(pieces, fsKey) {
  const cut = pieces.map(() => false);
  let end = -Infinity;
  pieces.forEach((p, i) => {
    if (!p.str || !p.str.trim() || harakatOnly(p.str)) return;
    if (end > -Infinity && p.x - end > Math.max((p[fsKey] || 12) * 2, 16)) cut[i] = true;
    end = Math.max(end, p.x + (p.w || 0));
  });
  return cut;
}
function flipLtrRunsInCells(list, textOf, isCut, setText) {
  let s = 0;
  for (let k = 0; k <= list.length; k++) {
    if (k < list.length && !isCut(list[k])) continue;
    if (k > s) { const seg = list.slice(s, k); flipLtrRuns(seg, textOf, setText); for (let m = 0; m < seg.length; m++) list[s + m] = seg[m]; }
    s = k + 1;
  }
}
function pageReadsRtl(content) {
  let ar = 0, lat = 0;
  for (const it of (content && content.items) || []) {
    const s = it.str || '';
    for (let k = 0; k < s.length; k++) { const c = s.charCodeAt(k); if ((c >= 0x600 && c <= 0x6FF) || (c >= 0xFB50 && c <= 0xFEFC)) ar++; else if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) lat++; }
  }
  return ar > lat;
}

/* ── Ligature glyphs whose text Word cut short (A-035) ──────────────────────────────────────────────
   Word gives every glyph of a font ONE text in the PDF. Builds before 2026 take it from the first word the glyph was drawn
   in and write the font's own glyph numbers: when that word had a haraka inside the pair ("qalilan": lam, fathatan, alef,
   drawn as the lam-alef glyph plus a fathatan) the lam-alef glyph is mapped to the lam alone, and EVERY lam-alef of that
   form in the file loses its alef ("bila" reads "bil"); the "Allah" glyph comes out "all" (Arial, Times). Chrome's PDF
   engine reads them the same way: it is the file's own map.
   The glyph numbers of the presentation forms U+FE80..FEFC and of Allah U+FDF2 are read from the font files themselves
   (claude-tools/word-alef/font-tables.js, embed-table.js). A font is trusted when its ordinary letters agree with them (the
   Calibri rule); then a ligature glyph whose text is the START of its real text gets the rest - unless a glyph standing on
   it already writes those letters. That is how Word builds from 2026 write "qalilan": glyphs numbered 1, 2, 3 ..., the
   lam-alef as "lam" and the fathatan as "fathatan, alef"; their letters do not agree with the font's numbers anyway, and a
   first version that also guessed by glyph width would have written that alef twice.
   The missing letters go into the text piece that holds the glyph, after its letters, found by matching the piece's
   letters one by one with its glyphs from the right; a piece that does not match exactly is left as it is. Nothing is
   ever taken away or changed. Fonts: Arial, Times New Roman, Tahoma, Simplified Arabic, Traditional Arabic, Arabic
   Typesetting, Sakkal Majalla, Dubai, Segoe UI. */
const WORD_LIG_NAMES = {"ArialMT":0,"Arial-BoldMT":0,"TimesNewRomanPSMT":1,"TimesNewRomanPS-BoldMT":1,"Tahoma":2,"Tahoma-Bold":2,"SimplifiedArabic":3,"SimplifiedArabic-Bold":4,"TraditionalArabic":5,"TraditionalArabic-Bold":5,"ArabicTypesetting":6,"SakkalMajalla":7,"SakkalMajalla-Bold":7,"Dubai-Regular":8,"Dubai-Bold":8,"Dubai-Medium":8,"Dubai-Light":8,"SegoeUI":9,"SegoeUI-Bold":10};
const WORD_LIG_TABLES = [
  [3962,3963,3964,3965,3966,0,3967,3968,3969,3970,3971,3972,3973,3974,3975,3976,896,897,898,899,900,901,902,903,904,905,906,907,908,909,910,911,912,913,914,915,916,917,918,919,920,921,922,923,924,925,926,927,928,929,930,931,932,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,967,968,969,970,971,972,973,974,975,976,977,978,979,980,981,982,983,984,985,986,987,988,989,990,991,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,3020],
  [3865,3866,3867,3868,3869,0,3870,3871,3872,3873,3874,3875,3876,3877,3878,3879,896,897,898,899,900,901,902,903,904,905,906,907,908,909,910,911,912,913,914,915,916,917,918,919,920,921,922,923,924,925,926,927,928,929,930,931,932,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,967,968,969,970,971,972,973,974,975,976,977,978,979,980,981,982,983,984,985,986,987,988,989,990,991,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,3020],
  [3662,3663,3664,3665,3666,0,3667,3668,3669,3670,3671,3672,3673,3674,3675,3676,896,897,898,899,900,901,902,903,904,905,906,907,908,909,910,911,912,913,914,915,916,917,918,919,920,921,922,923,924,925,926,927,928,929,930,931,932,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,967,968,969,970,971,972,973,974,975,976,977,978,979,980,981,982,983,984,985,986,987,988,989,990,991,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,2927],
  [315,316,317,1308,318,0,319,320,321,322,323,324,325,326,327,328,329,330,331,332,333,334,0,335,336,337,338,339,339,340,341,342,0,343,343,344,345,346,0,347,347,348,0,349,349,350,351,352,352,353,354,355,355,356,357,358,358,359,0,360,0,361,0,362,0,363,0,364,364,365,0,366,366,367,0,368,368,369,0,370,370,371,0,0,0,372,0,0,0,373,374,375,376,377,378,379,380,381,518,382,383,384,0,385,386,387,0,388,295,191,520,389,390,391,0,392,392,393,0,394,394,395,396,397,398,399,0,400,401,402,403,404,404,405,406,407,408,409,410,411,412,498],
  [313,314,315,1306,316,0,317,318,319,320,321,322,323,324,325,326,327,328,329,330,331,332,0,333,334,335,336,337,337,338,339,340,0,341,341,342,343,344,0,345,345,346,0,347,347,348,349,350,350,351,352,353,353,354,355,356,356,357,0,358,0,359,0,360,0,361,0,362,362,363,0,364,364,365,0,366,366,367,0,368,368,369,0,0,0,370,0,0,0,371,372,373,374,375,376,377,378,379,516,380,381,382,0,383,384,385,0,386,293,190,518,387,388,389,0,390,390,391,0,392,392,393,394,395,396,397,0,398,399,400,401,402,402,403,404,405,406,407,408,409,410,496],
  [390,391,392,0,393,0,394,395,396,397,398,399,400,401,402,403,404,405,406,407,408,409,410,411,412,413,414,415,416,417,418,419,420,421,422,423,424,425,426,427,428,429,430,431,432,433,434,435,436,437,438,439,440,441,442,443,444,445,446,447,448,449,450,451,452,453,454,455,456,457,458,459,460,461,462,463,464,465,466,467,468,469,470,471,472,473,474,475,476,477,478,479,480,481,482,483,484,485,486,487,488,489,490,491,492,493,494,495,496,497,498,499,500,501,502,503,504,505,506,507,508,509,510,511,512,513,514,515,516,517,518,519,520,521,522,523,524,525,526,527,528,614],
  [3288,3289,3290,3291,3292,0,3293,3294,3295,3296,3297,3298,3299,3300,3301,3302,0,0,698,0,699,0,700,0,701,0,702,703,706,0,709,0,711,712,715,0,720,0,721,722,725,0,728,729,732,0,735,736,739,0,742,743,745,0,747,748,750,0,752,0,753,0,754,0,756,0,758,759,760,0,761,762,763,0,764,765,766,0,767,768,769,0,770,771,772,0,773,774,775,0,776,777,779,0,780,781,783,0,792,793,794,0,795,796,797,0,798,799,802,0,803,804,807,0,809,810,811,0,812,813,816,819,820,821,822,0,824,0,825,0,826,827,830,1177,1178,1179,1180,1181,1182,1183,1184,2039],
  [2691,2692,2693,2694,2695,0,2696,2697,2698,2699,2700,2701,2702,2703,2704,2705,500,501,502,503,504,505,506,507,508,509,514,510,512,516,518,520,529,521,525,530,531,532,537,533,535,538,543,539,541,544,549,545,547,550,553,551,552,554,557,555,556,558,559,560,561,562,563,564,565,566,569,567,568,570,573,571,572,574,577,575,576,578,581,579,580,582,585,583,584,586,589,587,588,590,593,591,592,594,597,595,596,598,601,599,600,602,605,603,604,606,611,607,609,612,618,614,616,620,623,621,622,624,629,625,627,631,635,1034,633,636,637,638,643,645,654,646,650,1469,1470,1471,1472,1473,1474,1463,1466,1491],
  [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,148,0,144,0,319,0,146,0,330,333,332,0,140,0,158,160,159,0,313,0,168,170,169,0,173,175,174,0,182,184,183,0,190,192,191,0,194,196,195,0,198,0,200,0,205,0,208,0,216,218,217,0,220,222,221,0,224,226,225,0,228,230,229,0,232,234,233,0,236,238,237,0,240,242,241,0,244,246,245,0,248,250,249,0,265,267,266,0,270,272,271,0,282,285,283,0,288,290,289,0,292,294,293,0,299,301,300,0,317,0,321,0,324,327,326,350,351,346,347,348,349,344,345,675],
  [5107,5108,5109,5110,5111,0,5112,5113,5114,5115,5116,5117,5118,5119,5120,5121,2311,2312,2249,2313,2248,2314,3620,2315,2250,2316,2306,2297,3621,2317,2247,2318,3622,2251,3623,2319,2294,2320,3624,2252,3625,2321,3626,2253,3627,2322,2255,2254,3628,2323,2257,2256,3629,2324,2259,2258,3630,2325,3631,2326,3632,2327,2828,2328,2829,2329,3633,2260,3634,2330,3635,2261,3636,2331,3637,2262,3638,2332,3639,2273,3640,2333,3641,3642,3643,2334,3644,3645,3646,2335,2276,2274,2275,2336,2279,2277,2278,2338,3667,2280,2281,2339,3668,2283,2284,2340,3669,2285,3670,2341,2393,2286,2367,2342,3671,2287,3672,2343,3673,2288,3674,2344,2291,3675,3677,2345,3678,2346,2295,2347,2293,2292,3681,2305,2308,2303,2304,2356,2357,2298,2299,2659],
  [5033,5034,5035,5036,5037,0,5038,5039,5040,5041,5042,5043,5044,5045,5046,5047,2311,2312,2249,2313,2248,2314,3629,2315,2250,2316,2306,2297,3630,2317,2247,2318,3631,2251,3632,2319,2294,2320,3633,2252,3634,2321,3635,2253,3636,2322,2255,2254,3637,2323,2257,2256,3638,2324,2259,2258,3639,2325,3640,2326,3641,2327,2828,2328,2829,2329,3642,2260,3643,2330,3644,2261,3645,2331,3646,2262,3647,2332,3648,2273,3649,2333,3650,3651,3652,2334,3653,3654,3655,2335,2276,2274,2275,2336,2279,2277,2278,2338,3676,2280,2281,2339,3677,2283,2284,2340,3678,2285,3679,2341,2393,2286,2367,2342,3680,2287,3681,2343,3682,2288,3683,2344,2291,3684,3686,2345,3687,2346,2295,2347,2293,2292,3690,2305,2308,2303,2304,2356,2357,2298,2299,2659]
];
function wordLigMap(i) {
  const c = wordLigMap.c || (wordLigMap.c = {});
  if (c[i]) return c[i];
  const t = WORD_LIG_TABLES[i], m = new Map(), bad = new Set();
  const put = (g, s) => { if (!g) return; if (m.has(g) && m.get(g) !== s) bad.add(g); else m.set(g, s); };
  for (let k = 0x10; k < t.length - 1; k++) put(t[k], String.fromCharCode(0xFE70 + k).normalize('NFKC'));
  put(t[t.length - 1], String.fromCharCode(0xFDF2).normalize('NFKC'));
  bad.forEach(g => m.delete(g));
  return (c[i] = m);
}
async function repairWordLigatures(ol, content, page) {
  const S = repairWordLigatures.s || (repairWordLigatures.s = { names: {}, trust: {} });
  const isMk = c => (c >= 0x64B && c <= 0x65F) || c === 0x670;
  const letters = t => [...String(t || '').normalize('NFKC')].filter(ch => !isMk(ch.codePointAt(0)) && !/\s/.test(ch)).join('');
  const fontOf = id => new Promise(done => {
    const t = setTimeout(() => done(null), 3000), got = f => { clearTimeout(t); done(f); };
    try { if (page.commonObjs.has(id)) got(page.commonObjs.get(id)); else page.commonObjs.get(id, got); } catch (e) { got(null); }
  });
  const all = pageGlyphs(ol), byFont = {};
  all.forEach((g, i) => { g.i = i; (byFont[g.f] = byFont[g.f] || []).push(g); });
  let changed = 0;
  for (const id of Object.keys(byFont)) {
    if (S.names[id] == null) { const f = await fontOf(id); S.names[id] = f ? String(f.name || '').replace(/^[A-Z]{6}\+/, '') : ''; }
    const k = WORD_LIG_NAMES[S.names[id]];
    if (k == null) continue;
    const M = wordLigMap(k), gl = byFont[id];
    const tr = S.trust[id] || (S.trust[id] = { a: new Set(), d: new Set(), ok: false });
    gl.forEach(g => {
      const want = M.get(g.gid), got = String(g.u || '').normalize('NFKC');
      if (want != null && [...want].length === 1) (got === want ? tr.a : tr.d).add(g.gid);
    });
    if (!tr.ok) { const a = tr.a.size, d = tr.d.size; tr.ok = (a >= 3 && d === 0) || (a >= 5 && a >= (a + d) * 0.8); }
    if (!tr.ok) continue;
    const fix = new Map();
    gl.forEach(g => {
      const got = letters(g.u), want = M.get(g.gid);
      if (!got || want == null || want === got || !want.startsWith(got)) return;
      const add = want.slice(got.length);
      /* a glyph standing on this one (a mark drawn over it) that already writes the missing letters: nothing is missing */
      const over = all.some(h => h !== g && Math.abs(h.y - g.y) < (g.fs || 10) * 0.5 && h.x + h.w / 2 > g.x - 0.5 && h.x + h.w / 2 < g.x + g.w + 0.5 && letters(h.u).includes(add));
      if (!over) fix.set(g, want);
    });
    if (!fix.size) continue;
    const L = noteLigatureFonts.state;                                   /* extract-text and edit-pdf: ask about this font on every page */
    if (L) { L.lig[id] = true; const f = L.files[id.split('_f')[0]]; if (f) f.lig = true; }
    changed += patchWordLigItems(content, id, gl, fix, letters, isMk);
  }
  repairWordLigatures.last = changed;
  return changed;
}
function patchWordLigItems(content, id, gl, fix, letters, isMk) {
  let changed = 0;
  content.items.forEach(it => {
    if (it.fontName !== id || typeof it.str !== 'string' || !arabicIn(it.str) || !it.transform) return;
    const tx = it.transform, x0 = tx[4], x1 = tx[4] + (it.width || 0), fs = Math.hypot(tx[2], tx[3]) || it.height || 10;
    const mine = gl.filter(g => Math.abs(g.y - tx[5]) < fs * 0.35 && g.x + g.w / 2 >= x0 - 0.5 && g.x + g.w / 2 <= x1 + 0.5);
    if (!mine.some(g => fix.has(g))) return;
    const seq = mine.filter(g => letters(g.u) !== '').sort((p, q) => ((q.x + q.w / 2) - (p.x + p.w / 2)) || (q.i - p.i));   /* read from the right */
    /* the piece's letters, one by one (a presentation form counts as the letters it stands for), and where each comes from */
    const s = it.str, pos = [];
    for (let k = 0; k < s.length; k++) {
      const c = s.charCodeAt(k);
      if (isMk(c) || /\s/.test(s[k])) continue;
      for (const ch of s[k].normalize('NFKC')) if (!isMk(ch.codePointAt(0)) && !/\s/.test(ch)) pos.push({ ch, k });
    }
    let p = 0;
    const ins = [];
    for (const g of seq) {
      const t = letters(g.u), here = pos.slice(p, p + t.length).map(e => e.ch).join('');
      if (here !== t && (fix.has(g) || here !== [...t].reverse().join(''))) return;   /* the piece does not match its glyphs */
      if (fix.has(g)) {
        let at = pos[p + t.length - 1].k + 1;
        while (at < s.length && isMk(s.charCodeAt(at))) at++;            /* after the harakat the letter has */
        ins.push([at, fix.get(g).slice(t.length)]);
      }
      p += t.length;
    }
    if (p !== pos.length || !ins.length) return;
    let out = s;
    ins.sort((a, b) => b[0] - a[0]).forEach(([at, add]) => { out = out.slice(0, at) + add + out.slice(at); });
    it.str = out;
    changed += ins.length;
  });
  return changed;
}

/* ── Word + Calibri: letters the file's own character map gets wrong ──────────────────────────────
   Calibri draws many Arabic letter pairs as ONE shape without dots plus separate zero-width dot glyphs
   ("ني" = a shape + a dot above + two dots below; "لى", "مي", "بر" are one shape each). Word's "save as
   PDF" gives every glyph ONE Unicode value, taken from the first word the glyph appeared in, so the
   text of every such file reads wrong in any program ("على" comes out "عل", "التي" comes out "الت").
   The glyph numbers are the font's own and are the same in every file, so the letters can be rebuilt
   from them: a table's "shapes" says which letters a shape stands for with a given set of dots. CALIBRI_AR holds two
   tables, because Calibri (with its Bold and Italics) and Calibri Light number their glyphs differently. Each table
   was learned from PDFs that Word made from known text (test tooling: claude-tools/calibri-ar) and is
   used only for a font named Calibri whose ordinary letters agree with it. */

/* every glyph a page draws, in the order it is drawn: { f: font id, gid, u: the file's text for it, zero: no advance,
   x, y: left end on the baseline (page units), w: its own width, fs: font size on the page, m: the 2x2 part of its matrix,
   sh: how far right of x pdf.js's text content puts the glyph (see fixPieceShift), sh1: the same for what comes right
   after it, run: which text position it continues
   (a new one starts at every Td, Tm, T* and BT), ws: its text is a space for pdf.js, flat: upright, unrotated text } */
function pageGlyphs(ol) {
  const O = pdfjsLib.OPS;
  const mul = (a, b) => [a[0]*b[0] + a[2]*b[1], a[1]*b[0] + a[3]*b[1], a[0]*b[2] + a[2]*b[3], a[1]*b[2] + a[3]*b[3], a[0]*b[4] + a[2]*b[5] + a[4], a[1]*b[4] + a[3]*b[5] + a[5]];
  let g = { ctm: [1, 0, 0, 1, 0, 0], f: '', size: 0, dir: 1, tc: 0, tw: 0, th: 1, tl: 0, rise: 0 };
  const stack = [];
  let tm = [1, 0, 0, 1, 0, 0], tlm = tm, sh = 0, run = 0;
  const out = [];
  const push = () => { stack.push(Object.assign({}, g)); };
  const pop = () => { if (stack.length) g = stack.pop(); };
  const move = (x, y) => { tlm = mul(tlm, [1, 0, 0, 1, x, y]); tm = tlm; sh = 0; run++; };
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i], a = ol.argsArray[i];
    if (fn === O.save) push();
    else if (fn === O.restore) pop();
    else if (fn === O.transform) g.ctm = mul(g.ctm, a);
    else if (fn === O.paintFormXObjectBegin) { push(); if (Array.isArray(a[0]) && a[0].length === 6) g.ctm = mul(g.ctm, a[0]); }
    else if (fn === O.paintFormXObjectEnd) pop();
    else if (fn === O.beginText) { tm = [1, 0, 0, 1, 0, 0]; tlm = tm; sh = 0; run++; }
    else if (fn === O.setFont) { g.f = a[0]; g.size = Math.abs(a[1]); g.dir = a[1] < 0 ? -1 : 1; }
    else if (fn === O.setCharSpacing) g.tc = a[0];
    else if (fn === O.setWordSpacing) g.tw = a[0];
    else if (fn === O.setHScale) g.th = a[0] / 100;
    else if (fn === O.setLeading) g.tl = -a[0];
    else if (fn === O.setTextRise) g.rise = a[0];
    else if (fn === O.moveText) move(a[0], a[1]);
    else if (fn === O.setLeadingMoveText) { g.tl = a[1]; move(a[0], a[1]); }
    else if (fn === O.setTextMatrix) { tm = [a[0], a[1], a[2], a[3], a[4], a[5]]; tlm = tm; sh = 0; run++; }
    else if (fn === O.nextLine) move(0, g.tl);
    else if (fn === O.showText) {
      const list = a[0];
      if (!Array.isArray(list)) continue;
      let last = null;
      for (const c of list) {
        if (typeof c === 'number') {
          const step = -c / 1000 * g.size * g.th * g.dir;
          if (last) last.back -= step * last.kx;           /* how far the pen stepped back right after the glyph */
          tm = mul(tm, [1, 0, 0, 1, step, 0]); continue;
        }
        if (!c || typeof c !== 'object') continue;
        const M = mul(g.ctm, tm), kx = Math.hypot(M[0], M[1]), ky = Math.hypot(M[2], M[3]);
        const own = (c.width || 0) / 1000 * g.size * g.th;
        const adv = (own / g.th + g.tc + (c.isSpace ? g.tw : 0)) * g.th * g.dir;
        const u = typeof c.unicode === 'string' ? c.unicode : '', ws = /^\s/.test(u);
        last = { f: g.f, gid: c.originalCharCode, u: u, zero: !c.width,
          x: M[2] * g.rise + M[4], y: M[3] * g.rise + M[5], w: own * kx, fs: g.size * ky, adv: adv * kx, back: 0, kx: kx,
          m: [M[0] * g.size * g.th, M[1] * g.size * g.th, M[2] * g.size, M[3] * g.size],
          sh: sh, run: run, ws: ws, flat: M[0] > 0 && Math.abs(M[1]) < M[0] * 1e-6 && Math.abs(M[2]) < M[0] * 1e-6 };
        out.push(last);
        /* pdf.js adds the word spacing after a glyph whose text is a space; the page, after the one-byte character 32 */
        if (ws !== !!c.isSpace) sh += (ws ? g.tw : -g.tw) * g.th * M[0];
        last.sh1 = sh;
        tm = mul(tm, [1, 0, 0, 1, adv, 0]);
      }
    }
  }
  return out;
}

/* ── Pieces pdf.js places off the glyphs the page draws (A-031) ─────────────────────────────────────────────
   pdf.js 3.11 works out where a piece of its text content sits from its own pass over the text operators, and adds the
   word spacing (Tw) after every glyph whose text is a space. The PDF rules - and pdf.js's own renderer - add it after the
   one-byte character 32 only. Acrobat's PDFMaker draws the spaces of an Arabic Word file with a two-byte code (3) and
   sets Tw against a negative Tc, so after every such space the rest of the run was placed up to 8 points right of the
   ink: in the Arabic contract "اى رسوم خاصه بسيوا على المالك" came out "اى رسومخاصه ب سيوا" (the piece «خاصه ب» was
   placed from x 431.3 and drawn from 427.2) in all four text tools.
   fixPieceShift(ol, content) moves each piece back to where its first glyph is drawn and ends it where its last glyph
   ends; a piece of spaces only moves with the glyph before it. It returns how many pieces it moved. A file that showed
   such a shift of a twentieth of the font size or more is noted (fixPieceShift.files): extract-text and edit-pdf, which
   fetch the operator list only on some pages, ask for it on every page of that file (mayNeedShiftFix). */
function fixPieceShift(ol, content) {
  const O = pdfjsLib.OPS;
  let any = false;
  for (let i = 0; i < ol.fnArray.length && !any; i++) if (ol.fnArray[i] === O.setWordSpacing && ol.argsArray[i][0]) any = true;
  if (!any) return 0;                                         /* most pages never set the word spacing */
  const gl = pageGlyphs(ol);
  if (!gl.some(g => Math.abs(g.sh) > 0.01)) return 0;
  const files = fixPieceShift.files || (fixPieceShift.files = {});
  gl.forEach(g => { if (Math.abs(g.sh) >= g.fs * 0.05) files[g.f.split('_f')[0]] = true; });   /* font ids are g_d<file>_f<font> */
  const line = new Map();                                     /* glyphs by font and baseline */
  gl.forEach((g, i) => { if (!g.flat) return; const k = g.f + '|' + Math.round(g.y); (line.get(k) || line.set(k, []).get(k)).push(i); });
  /* 1) the glyph each piece starts with: the one pdf.js placed where the piece starts */
  const work = [], first = new Set();
  for (const it of content.items) {
    const t = it.transform;
    if (typeof it.str !== 'string' || !t || !(t[0] > 0) || Math.abs(t[1]) > t[0] * 1e-6 || Math.abs(t[2]) > t[0] * 1e-6) continue;
    const near = line.get(it.fontName + '|' + Math.round(t[5])) || [], tol = 0.02 + Math.abs(t[4]) * 1e-5;
    let s = -1, best = tol, back = -1;
    for (const i of near) {
      const g = gl[i];
      if (Math.abs(g.y - t[5]) > tol) continue;
      const d = Math.abs(g.x + g.sh - t[4]);
      if (!g.ws && (d < best || (s >= 0 && first.has(s) && !first.has(i) && d <= best))) { best = d; s = i; }   /* text drawn twice: one glyph each */
      if (g.x + g.sh <= t[4] + tol && (back < 0 || g.x + g.sh > gl[back].x + gl[back].sh)) back = i;
    }
    if (s >= 0) first.add(s);
    work.push({ it, t, tol, s, back });
  }
  /* 2) where each piece ends: its glyphs follow the first one in drawing order, in its font (pdf.js ends a piece where the
     font changes), up to where pdf.js ends it or another piece starts. pdf.js goes on with a piece into the next run when
     that run starts where the last one stopped; a run that starts further left (Acrobat draws a right-to-left line's runs
     from the right) is another piece. */
  let moved = 0;
  for (const { it, t, tol, s, back } of work) {
    let d0, d1;
    if (s >= 0) {
      const end = t[4] + (it.width || 0), g0 = gl[s];
      let e = s, prev = g0;
      for (let k = s + 1; k < gl.length; k++) {
        const g = gl[k], px = g.x + g.sh;
        if (first.has(k) || g.f !== g0.f || Math.abs(g.y - g0.y) > tol || px >= end - g.fs * 0.02) break;
        if (g.run !== prev.run && px < prev.x + prev.sh - tol) break;
        if (!g.ws) e = k;
        prev = g;
      }
      d0 = g0.sh; d1 = gl[e].sh;
    } else if (!it.str.trim() && back >= 0) {
      d0 = d1 = gl[back].sh1;                                 /* spaces pdf.js put after a glyph move with what follows it */
    } else continue;
    if (Math.abs(d0) < 0.01 && Math.abs(d1) < 0.01) continue;
    it.transform = t.slice(); it.transform[4] = t[4] - d0;
    it.width = (it.width || 0) - (d1 - d0);
    moved++;
  }
  fixPieceShift.last = moved;
  return moved;
}
function mayNeedShiftFix(content) {
  const S = fixPieceShift.files;
  return !!S && content.items.some(it => it.fontName && S[it.fontName.split('_f')[0]]);
}

/* ── Spaces pdf.js puts inside a word (A-029) ─────────────────────────────────────────────────────────────────
   pdf.js 3.11 writes a space inside a piece wherever the pen moves on by more than 0.102 of the font size between two
   glyphs (SPACE_IN_FLOW_MIN_FACTOR), whether or not the page draws a space there. A book whose every letter is placed on
   its own («رواية آخر حجر في الهرم», page 12) leaves 0.12 of the font size after a letter that does not join the next one,
   so «العسكرية» came out «العسكر ية» in all four text tools; the same book draws its word spaces as space characters 0.29
   of the font size wide. PDFium (Chrome's engine) takes such a gap for a space only past half the width of the font's own
   space (CalculateSpaceThreshold in core/fpdftext/cpdf_textpage.cpp).
   dropFakeSpaces(ol, content) takes such a space out of an Arabic piece when the page draws no space glyph there, the
   font draws spaces of its own on the page (3 or more) and the gap is narrower than half of them (their median width).
   Which space of the piece's text sits between which two glyphs is found by matching the text to the piece's glyphs one by
   one (reading order for a right-to-left piece: pdf.js reversed it character by character, then unfoldForms ran); a piece
   whose text does not match its glyphs exactly is left as it is. It runs where fixPieceShift runs and returns how many
   spaces it took out. dropFakeSpaces.fonts notes, per font, 'drop' (spaces taken out) or how many pages were looked at
   without one; extract-text and edit-pdf ask for the operator list when mayNeedSpaceFix says so.
   A-046 (2026-12-07): the same in a piece of any script, not only Arabic - pdf.js wrote «Misso uri», «tä glic h» in Latin
   files (5 of 88 sampled from our corpus, 0 of our usual 48; PDFium reads all of them joined). And a second kind: letters
   spread by character spacing (Tc, set after every glyph alike - TCPDF spreads a justified line so, a LaTeX cover page its
   title): pdf.js counts it as a gap and writes a space between every two letters («T e c h n i s c h e»). The pen never
   moves between two such glyphs, so a space pdf.js wrote where the pen gap is nil, the inks are 0.09 of the font size or
   more apart and both glyphs carry the same spacing is taken out whether or not the font draws spaces; a step of the pen
   there (a word set apart) is not, nor the gap where the spreading ends («Y E A R» then «(FY)» set tight), nor the space
   between two of the same mark (dot leaders of a table of contents spread so stay «. . . .») - PDFium reads those apart.
   A-056 (2026-12-12): a font that draws no space of its own because the spaces between its words come from another font.
   Chrome prints Arabic set in a web font so when the spaces fall to a second font: a bank statement in Tajawal leaves
   0.107 of the font size between reh and yeh, and «التاريخ» came out «التار يخ» on all 14 pages. Such a font is measured by
   the space glyphs that touch its words (3 or more on the page): a gap under 0.7 of them; a font with none is left alone. */
function dropFakeSpaces(ol, content) {
  const st = dropFakeSpaces.fonts || (dropFakeSpaces.fonts = {});
  const arRe = /[؀-ۿﭐ-﷿ﹰ-ﻼ]/;   /* a word written all in letter shapes (U+FE70 on) is Arabic too: «ضريبة» (A-056) */
  const cand = content.items.filter(it => typeof it.str === 'string' && /\S \S/.test(it.str) && it.fontName &&
    it.transform && it.transform[0] > 0 && Math.abs(it.transform[1]) <= it.transform[0] * 1e-6 && Math.abs(it.transform[2]) <= it.transform[0] * 1e-6);
  dropFakeSpaces.last = 0;
  if (!cand.length) return 0;
  const gl = pageGlyphs(ol);
  const drawn = {};
  /* a real space character (Unicode Zs), not any white space: a TeX symbol font draws a glyph pdf.js reads as a form feed
     (0.778 em wide), and its half took out the spaces around «≤» in a formula (A-046, corpus file 0002315) */
  gl.forEach(g => { if (g.ws && /^\p{Zs}+$/u.test(g.u) && g.flat && g.w > 0 && g.fs > 0) (drawn[g.f] || (drawn[g.f] = [])).push(g.w / g.fs); });
  const half = {};
  for (const f in drawn) { const a = drawn[f].sort((x, y) => x - y); if (a.length >= 3) half[f] = a[a.length >> 1] / 2; }
  /* the spaces another font draws right beside the words of a font that has none (A-056) */
  if (cand.some(it => !drawn[it.fontName])) {
    const row = new Map(), touch = {};
    gl.forEach(g => { if (g.flat && g.w > 0 && g.fs > 0) { const k = Math.round(g.y); (row.get(k) || row.set(k, []).get(k)).push(g); } });
    row.forEach(gs => {
      gs.sort((p, q) => p.x - q.x);
      gs.forEach((s, i) => {
        if (!s.ws || !/^\p{Zs}+$/u.test(s.u)) return;
        const near = new Set(), p = gs[i - 1], n = gs[i + 1];
        if (p && !p.ws && Math.abs(s.x - (p.x + p.w)) < s.fs * 0.15) near.add(p.f);
        if (n && !n.ws && Math.abs(n.x - (s.x + s.w)) < s.fs * 0.15) near.add(n.f);
        near.forEach(f => { if (!drawn[f]) (touch[f] || (touch[f] = [])).push(s.w / s.fs); });
      });
    });
    for (const f in touch) { const a = touch[f].sort((x, y) => x - y); if (a.length >= 3) half[f] = a[a.length >> 1] * 0.7; }   /* not half: Chrome rounds where each letter stands, «العربية» has 0.152 where its space is 0.24 */
  }
  const line = new Map();                                     /* glyphs by font and baseline */
  gl.forEach((g, i) => { if (g.flat) { const k = g.f + '|' + Math.round(g.y); (line.get(k) || line.set(k, []).get(k)).push(i); } });
  const rev = s => s.split('').reverse().join('');
  const seen = {};
  let dropped = 0;
  for (const it of cand) {
    const f = it.fontName, h = half[f];
    seen[f] = true;
    const t = it.transform, near = line.get(f + '|' + Math.round(t[5]));
    if (!near) continue;
    const tol = 0.02 + Math.abs(t[4]) * 1e-5;
    let s0 = -1, best = Infinity;                             /* the glyph the piece starts with */
    for (const i of near) {
      const g = gl[i];
      if (g.ws || g.zero || Math.abs(g.y - t[5]) > tol) continue;
      const d = Math.abs(g.x - t[4]);
      if (d < best) { best = d; s0 = i; }
    }
    if (s0 < 0 || best > gl[s0].fs * 0.05) continue;
    /* the piece's glyphs: from that one on, in drawing order, in its font, on its baseline, up to its end */
    const end = t[4] + (it.width || 0), idx = [];
    for (let k = s0; k < gl.length; k++) {
      const g = gl[k];
      if (g.f !== f || Math.abs(g.y - t[5]) > tol || g.x < t[4] - g.fs * 0.05 || g.x > end + g.fs * 0.05) break;
      idx.push(k);
    }
    /* pdf.js can write a space the page draws a glyph or two away from where it is drawn (an Acrobat form draws it between
       «اليها» and «بعلامة»; pdf.js writes it between the beh and the ain): a space found within two glyphs of a drawn space
       that pdf.js did not write where it stands is that drawn space, never one to take out */
    const match = rtl => {
      const order = rtl ? idx.slice().reverse() : idx, s = it.str, spaces = [];
      let p = 0, prev = -1, j = 0, pend = -9;
      for (const k of order) {
        const g = gl[k];
        if (g.ws) {                                             /* a space the page draws */
          if (s[p] === ' ') p++;
          else if (spaces.length && j - spaces[spaces.length - 1].j <= 2) spaces.pop();
          else pend = j;
          prev = -1; continue;
        }
        const tok = unfoldText(rtl ? rev(g.u) : g.u);
        if (!tok) continue;
        if (s.startsWith(tok, p)) { p += tok.length; prev = k; j++; continue; }
        if (prev >= 0 && s[p] === ' ' && s.startsWith(tok, p + 1)) {   /* a space pdf.js wrote between two glyphs */
          if (j - pend <= 2) pend = -9;
          else spaces.push({ at: p, a: rtl ? k : prev, b: rtl ? prev : k, j });
          p += 1 + tok.length; prev = k; j++; continue;
        }
        return null;
      }
      return p === s.length ? spaces : null;
    };
    const spaces = arRe.test(it.str) ? (match(true) || match(false)) : match(false);   /* only Arabic is read right to left */
    if (!spaces || !spaces.length) continue;
    /* a: the glyph drawn before the gap, b: the one after it; the gap runs from the end of the last glyph with a width.
       Only a gap pdf.js could have taken for a space (0.09 of the font size or more) is one it wrote itself. gap: how far
       the pen moved on beyond the glyph's advance (character spacing included); ink: from the end of its ink. */
    const last = idx[idx.length - 1], cut = [];
    for (const sp of spaces) {
      let a = sp.a, b = sp.b;
      while (a > s0 && gl[a].zero) a--;
      while (b < last && gl[b].zero) b++;
      const A = gl[a], B = gl[b];
      if (A.zero || B.zero) continue;
      const gap = (B.x - (A.x + A.adv)) / B.fs, ink = (B.x - (A.x + A.w)) / B.fs;
      /* a leader - the same mark again and again (". . . ." in a table of contents, spread by character spacing) - keeps
         the spaces character spacing makes: the page shows the dots apart, and PDFium reads them so */
      const leader = A.u === B.u && !/[\p{L}\p{N}]/u.test(A.u);
      /* both glyphs spread alike: where the spreading ends («Y E A R» then «(FY)» set tight) the gap is the word's end,
         and PDFium writes a space there too */
      const alike = Math.abs((B.adv - B.w) - (A.adv - A.w)) < 0.02 * B.fs;
      if ((h !== undefined && gap >= 0.09 && gap < h) || (!leader && alike && Math.abs(gap) < 0.02 && ink >= 0.09)) cut.push(sp.at);
    }
    if (!cut.length) continue;
    let str = it.str;
    cut.sort((x, y) => y - x).forEach(i => { str = str.slice(0, i) + str.slice(i + 1); });
    it.str = str;
    dropped += cut.length;
    st[f] = 'drop';
  }
  for (const f in seen) if (st[f] !== 'drop') st[f] = (st[f] || 0) + 1;
  dropFakeSpaces.last = dropped;
  return dropped;
}
/* ask for the operator list when an Arabic piece holds a space between two letters and its font has had such spaces taken
   out, or has not yet been looked at on 3 pages; or (A-046) when another piece holds two single letters in a row - letters
   spread by character spacing look so («T e c h n i s c h e»). The same 3-page rule for every Latin font doubled the time
   of extract-text on 87 English / French / German files (16.4 -> 32.1 s: the operator list decodes the page's pictures)
   for 6 changed files; this one costs 7% there (16.6 -> 17.8 s) and nothing on our usual 45 files. A Latin kerning step («Misso uri») is still taken out on any page whose
   operator list is fetched for another reason, and always in PDF->Word / Excel, which have it anyway. */
function mayNeedSpaceFix(content) {
  const st = dropFakeSpaces.fonts || {};
  return content.items.some(it => it.fontName && typeof it.str === 'string' && /\S \S/.test(it.str) &&
    (/[؀-ۿﭐ-﷿ﹰ-ﻼ]/.test(it.str) ? (st[it.fontName] === 'drop' || !(st[it.fontName] >= 3)) : /(?:^|\s)\p{L} \p{L}(?:\s|$)/u.test(it.str)));
}

/* a zero-width glyph belongs to the letter it is drawn over */
function glyphOver(mark, base) {
  const tol = base.fs * 0.06;
  return Math.abs(mark.y - base.y) < base.fs * 1.2 && mark.x >= base.x - tol && mark.x <= base.x + base.w + tol;
}

/* the letters and marks of a page's glyphs: [{ g: the glyph with an advance, dots: [...], marks: [...] }]. Word draws
   the dots and harakat of a letter just before the letter itself. */
function glyphUnits(glyphs, isDot) {
  const units = []; let wait = [];
  const give = (m, u) => { (isDot(m) ? u.dots : u.marks).push(m); };
  glyphs.forEach(g => {
    if (g.zero) { wait.push(g); return; }
    const u = { g: g, dots: [], marks: [] }, prev = units[units.length - 1];
    wait.forEach(m => { give(m, glyphOver(m, g) ? u : (prev && prev.g.f === m.f && glyphOver(m, prev.g)) ? prev : u); });
    wait = [];
    units.push(u);
  });
  const last = units[units.length - 1];
  if (last) wait.forEach(m => give(m, last));
  return units;
}

/* A blank glyph is not always a gap between words. Word puts a space glyph in front of a run of letters and then steps
   back over it: the pen goes back right after the space, or (in a file another program rewrote) the space starts where
   a letter starts and lies on top of it. Those are left out. A real space may touch the letter next to it, but it does
   not start where that letter starts.
   Word also draws many spaces twice, the second 0.12 pt left of the first and nearly all on top of it (A-032: 30 on
   one page of a test file, «لأدرك  بأني»). One space is kept, the first drawn: two spaces that share most of their
   width are one gap, as pdfplumber's dedupe_chars keeps one of two like characters drawn at the same place. Two real
   spaces in a row lie side by side and do not overlap. */
function ghostSpace(g) { return g.adv > 0 && g.back >= g.adv * 0.7; }
function dropGhostSpaces(units) {
  const sp = u => u.g.u.trim() === '';
  const over = (o, s) => Math.abs(o.g.y - s.g.y) < s.g.fs * 0.3 &&
    Math.min(o.g.x + o.g.w, s.g.x + s.g.w) - Math.max(o.g.x, s.g.x) >= Math.min(o.g.w, s.g.w) * 0.5;
  const kept = units.filter(s => !sp(s) || joinPiece(s.g) || !(ghostSpace(s.g) ||
    units.some(o => !sp(o) && o.g.f === s.g.f && Math.abs(o.g.y - s.g.y) < s.g.fs * 0.3 && Math.abs(o.g.x - s.g.x) < s.g.fs * 0.12 &&
      Math.min(o.g.x + o.g.w, s.g.x + s.g.w) - Math.max(o.g.x, s.g.x) >= s.g.w * 0.5)));
  return kept.filter((s, i) => !sp(s) || joinPiece(s.g) ||
    !kept.some((o, k) => k < i && sp(o) && !joinPiece(o.g) && Math.abs(o.g.fs - s.g.fs) < 0.05 && over(o, s)));
}
/* the hair-thin blank pieces Calibri puts between some joined letters to lengthen the join: part of the word, no text */
function joinPiece(g) { return g.u.trim() === '' && g.w < g.fs * 0.1; }

const CALIBRI_AR = [{"anchors":{"3":" ","4709":"آ","4710":"أ","4711":"إ","4712":"ا","4719":"آ","4720":"أ","4721":"إ","4722":"ا","4729":"ب","4730":"ت","4731":"ث","4750":"ب","4751":"ت","4752":"ث","4771":"ب","4772":"ت","4773":"ث","4792":"ب","4793":"ت","4794":"ث","4813":"ج","4814":"ح","4815":"خ","4831":"ج","4832":"ح","4833":"خ","4849":"ج","4850":"ح","4851":"خ","4867":"ج","4868":"ح","4869":"خ","4885":"د","4886":"ذ","4900":"د","4901":"ذ","4915":"ر","4916":"ز","4933":"ر","4934":"ز","4951":"س","4952":"ش","4962":"س","4963":"ش","4973":"س","4974":"ش","4984":"س","4985":"ش","4995":"ص","4996":"ض","5001":"ص","5002":"ض","5007":"ص","5008":"ض","5013":"ص","5014":"ض","5019":"ط","5020":"ظ","5023":"ط","5024":"ظ","5027":"ط","5028":"ظ","5031":"ط","5032":"ظ","5035":"ع","5036":"غ","5043":"ع","5044":"غ","5051":"ع","5052":"غ","5059":"ع","5060":"غ","5067":"ف","5077":"ف","5087":"ف","5097":"ف","5107":"ق","5112":"ق","5117":"ق","5122":"ق","5127":"ك","5147":"ك","5167":"ك","5187":"ك","5211":"ل","5218":"ل","5225":"ل","5232":"ل","5239":"م","5243":"م","5247":"م","5251":"م","5255":"ن","5264":"ن","5273":"ن","5282":"ن","5291":"ه","5295":"ه","5299":"ه","5303":"ه","5307":"ة","5311":"ه","5312":"ة","5317":"ؤ","5318":"و","5334":"ؤ","5335":"و","5352":"ئ","5356":"ى","5357":"ي","5369":"ئ","5373":"ى","5374":"ي","5386":"ئ","5390":"ى","5391":"ي","5433":"ء","5523":"ؤ","5524":"و","5590":"ب","5611":"ي","5623":"ب","5644":"ي","5656":"ب","5677":"ي","5691":"ت","5692":"ث","5711":"ن","5721":"ئ","5725":"ى","5739":"ب","5740":"ت","5741":"ث","5760":"ن","5770":"ئ","5774":"ى","5775":"ي","5788":"ب","5809":"ي","5821":"ب","5842":"ي","5854":"ب","5875":"ي","5887":"ك","5907":"ك","5927":"ك","5947":"ك","5967":"ك","6043":"إ","6045":"إ"},"dots":{"6247":1,"6248":1,"6251":1,"6261":1,"6269":1,"6292":1,"6293":1,"6301":1},"marks":{"4625":"ً","4626":"ٌ","4627":"ٍ","4628":"َ","4629":"ُ","4630":"ِ","4631":"ّ","4632":"ْ","4695":"ٌّ","4696":"ٍّ","4697":"َّ","4698":"ُّ","4699":"ِّ","4701":"ًّ","6157":"ً","6158":"ٌ","6159":"ٍ","6160":"َ","6161":"ُ","6162":"ِ","6163":"ّ","6164":"ْ","6224":"َّ"},"shapes":{"5458":{"":"لآ"},"5459":{"":"لأ"},"5460":{"":"لإ"},"5461":{"":"لا"},"5462":{"":"لآ"},"5463":{"":"لأ"},"5464":{"":"لإ"},"5465":{"":"لا"},"5466":{"":"الله"},"5467":{"":"لله"},"5469":{"":"لله"},"6330":{"":"لا"},"6331":{"":"لا"},"6334":{"":"لا"},"6335":{"":"لا"},"6338":{"6247":[["نر",[[0.75]],[[0.95]]],["ىز",[[0.4]],[[0.55],[0.6]]]],"6248":"تر","6261":"ثر","6269":"ئر","6292":"بر","6293":"ير","6247,6292":"بز","6247,6248":"تز","6247,6261":"ثز","6247,6247":"نز","6247,6293":"يز","6247,6269":"ئز","":"ىر"},"6339":{"6247":"سز","6251":"شر","":"سر","6247,6251":"شز"},"6340":{"6247":"سز","6251":"شر","":"سر","6247,6251":"شز"},"6341":{"6247":[["صز",[[0.3]],[[0.35]]],["ضر",[[0.7]],[[0.8]]]],"":"صر","6247,6247":"ضز"},"6342":{"6247":[["صز",[[0.25]],[[0.35]]],["ضر",[[0.7]],[[0.75]]]],"":"صر","6247,6247":"ضز"},"6348":{"6247":"ىن","6247,6292":"بن","6247,6248":"تن","6247,6261":"ثن","6247,6247":"نن","6247,6293":"ين","6247,6269":"ئن"},"6349":{"6247":"نى","6248":"تى","6261":"ثى","6269":[["ئى",[[0.7]],[[0.9]]],["ىئ",[[0.2]],[[0.3]]]],"6292":"بى","6301":[["يى",[[0.85]],[[0.75]]],["ىي",[[0.5]],[[0.35]]]],"6269,6292":"بئ","6292,6301":"بي","6248,6269":"تئ","6248,6301":"تي","6261,6269":"ثئ","6261,6301":"ثي","6247,6269":"نئ","6247,6301":"ني","6269,6301":[["يئ",[[0.2,0.85]],[[0.3,0.75]]],["ئي",[[0.7,0.5]],[[0.9,0.35]]]],"6301,6301":"يي","6269,6269":"ئئ","":"ىى"},"6350":{"6247":"نى","6248":"تى","6261":"ثى","6269":[["ئى",[[0.65]],[[0.8]]],["ىئ",[[0.15]],[[0.25]]]],"6292":"بى","6293":"يى","6301":"ىي","6269,6292":"بئ","6292,6301":"بي","6248,6269":"تئ","6248,6301":"تي","6261,6269":"ثئ","6261,6301":"ثي","6247,6269":"نئ","6247,6301":"ني","6269,6293":"يئ","6293,6301":"يي","6269,6269":"ئئ","6269,6301":"ئي","":"ىى"},"6352":{"6247":"خى","6269":"حئ","6292":"جى","6301":"حي","6269,6292":"جئ","6292,6301":"جي","":"حى","6247,6269":"خئ","6247,6301":"خي"},"6353":{"6247":"خى","6269":"حئ","6292":"جى","6301":"حي","6269,6292":"جئ","6292,6301":"جي","":"حى","6247,6269":"خئ","6247,6301":"خي"},"6354":{"6251":"شى","6269":"سئ","6301":"سي","":"سى","6251,6269":"شئ","6251,6301":"شي"},"6355":{"6251":"شى","6269":"سئ","6301":"سي","":"سى","6251,6269":"شئ","6251,6301":"شي"},"6356":{"6247":"ضى","6269":"صئ","6301":"صي","":"صى","6247,6269":"ضئ","6247,6301":"ضي"},"6357":{"6247":"ضى","6269":"صئ","6301":"صي","":"صى","6247,6269":"ضئ","6247,6301":"ضي"},"6358":{"6247":"ظى","6269":"طئ","6301":"طي","":"طى","6247,6269":"ظئ","6247,6301":"ظي"},"6359":{"6247":"ظى","6269":"طئ","6301":"طي","":"طى","6247,6269":"ظئ","6247,6301":"ظي"},"6360":{"6247":"غى","6269":"عئ","6301":"عي","":"عى","6247,6269":"غئ","6247,6301":"غي"},"6361":{"6247":"غى","6269":"عئ","6301":"عي","":"عى","6247,6269":"غئ","6247,6301":"غي"},"6362":{"6247":"فى","6248":"قى","6247,6269":"فئ","6247,6301":"في","6248,6269":"قئ","6248,6301":"قي"},"6363":{"6247":"فى","6248":"قى","6247,6269":"فئ","6247,6301":"في","6248,6269":"قئ","6248,6301":"قي"},"6364":{"6269":"كئ","6301":"كي","":"كى"},"6365":{"6269":"كئ","6301":"كي","":"كى"},"6366":{"6269":"كئ","6301":"كي","":"كى"},"6368":{"6269":"لئ","6301":"لي","":"لى"},"6370":{"6269":"لئ","6301":"لي","":"لى"},"6372":{"6269":"مئ","6301":"مي","":"مى"},"6373":{"6269":"مئ","6301":"مي","":"مى"},"6374":{"6269":"هئ","6301":"هي","":"هى"},"6375":{"6269":"هئ","6301":"هي","":"هى"},"6681":{"":"فلله"},"6682":{"":"فلله"}}},{"anchors":{"3":" ","4814":"آ","4815":"أ","4816":"إ","4817":"ا","4824":"آ","4825":"أ","4826":"إ","4827":"ا","4834":"ب","4835":"ت","4836":"ث","4855":"ب","4856":"ت","4857":"ث","4876":"ب","4877":"ت","4878":"ث","4897":"ب","4898":"ت","4899":"ث","4918":"ج","4919":"ح","4920":"خ","4936":"ج","4937":"ح","4938":"خ","4954":"ج","4955":"ح","4956":"خ","4972":"ج","4973":"ح","4974":"خ","4990":"د","4991":"ذ","5005":"د","5006":"ذ","5020":"ر","5021":"ز","5038":"ر","5039":"ز","5056":"س","5057":"ش","5067":"س","5068":"ش","5078":"س","5079":"ش","5089":"س","5090":"ش","5100":"ص","5101":"ض","5106":"ص","5107":"ض","5112":"ص","5113":"ض","5118":"ص","5119":"ض","5124":"ط","5125":"ظ","5128":"ط","5129":"ظ","5132":"ط","5133":"ظ","5136":"ط","5137":"ظ","5140":"ع","5141":"غ","5148":"ع","5149":"غ","5156":"ع","5157":"غ","5164":"ع","5165":"غ","5172":"ف","5182":"ف","5192":"ف","5202":"ف","5212":"ق","5217":"ق","5222":"ق","5227":"ق","5232":"ك","5252":"ك","5272":"ك","5292":"ك","5316":"ل","5323":"ل","5330":"ل","5337":"ل","5344":"م","5348":"م","5352":"م","5356":"م","5360":"ن","5369":"ن","5378":"ن","5387":"ن","5396":"ه","5400":"ه","5404":"ه","5408":"ه","5412":"ة","5416":"ه","5417":"ة","5422":"ؤ","5423":"و","5439":"ؤ","5440":"و","5457":"ئ","5461":"ى","5462":"ي","5474":"ئ","5478":"ى","5479":"ي","5491":"ئ","5495":"ى","5496":"ي","5538":"ء","5628":"ؤ","5629":"و","5695":"ب","5716":"ي","5728":"ب","5749":"ي","5761":"ب","5782":"ي","5796":"ت","5797":"ث","5816":"ن","5826":"ئ","5830":"ى","5844":"ب","5845":"ت","5846":"ث","5865":"ن","5875":"ئ","5879":"ى","5880":"ي","5893":"ب","5914":"ي","5926":"ب","5947":"ي","5959":"ب","5980":"ي","5992":"ك","6012":"ك","6032":"ك","6052":"ك","6072":"ك","6148":"إ","6150":"إ"},"dots":{"6352":1,"6353":1,"6356":1,"6366":1,"6374":1,"6397":1,"6398":1,"6406":1},"marks":{"4730":"ً","4731":"ٌ","4732":"ٍ","4733":"َ","4734":"ُ","4735":"ِ","4736":"ّ","4737":"ْ","4800":"ٌّ","4801":"ٍّ","4802":"َّ","4803":"ُّ","4804":"ِّ","4806":"ًّ","6262":"ً","6263":"ٌ","6264":"ٍ","6265":"َ","6266":"ُ","6267":"ِ","6268":"ّ","6269":"ْ","6329":"َّ"},"shapes":{"5563":{"":"لآ"},"5564":{"":"لأ"},"5565":{"":"لإ"},"5566":{"":"لا"},"5567":{"":"لآ"},"5568":{"":"لأ"},"5569":{"":"لإ"},"5570":{"":"لا"},"5571":{"":"الله"},"5572":{"":"لله"},"5574":{"":"لله"},"6435":{"":"لا"},"6436":{"":"لا"},"6439":{"":"لا"},"6440":{"":"لا"},"6443":{"6352":[["نر",[[0.75]],[[1]]],["ىز",[[0.4],[0.45]],[[0.55],[0.6]]]],"6353":"تر","6366":"ثر","6374":"ئر","6397":"بر","6398":"ير","6352,6397":"بز","6352,6353":"تز","6352,6366":"ثز","6352,6352":"نز","6352,6398":"يز","6352,6374":"ئز","":"ىر"},"6444":{"6352":"سز","6356":"شر","":"سر","6352,6356":"شز"},"6445":{"6352":"سز","6356":"شر","":"سر","6352,6356":"شز"},"6446":{"6352":[["صز",[[0.3]],[[0.35]]],["ضر",[[0.7]],[[0.8]]]],"":"صر","6352,6352":"ضز"},"6447":{"6352":[["صز",[[0.3]],[[0.35]]],["ضر",[[0.7]],[[0.8]]]],"":"صر","6352,6352":"ضز"},"6453":{"6352":"ىن","6352,6397":"بن","6352,6353":"تن","6352,6366":"ثن","6352,6352":"نن","6352,6398":"ين","6352,6374":"ئن"},"6454":{"6352":"نى","6353":"تى","6366":"ثى","6374":[["ئى",[[0.7]],[[0.9]]],["ىئ",[[0.2]],[[0.3]]]],"6397":"بى","6406":[["يى",[[0.85]],[[0.75]]],["ىي",[[0.5]],[[0.35]]]],"6374,6397":"بئ","6397,6406":"بي","6353,6374":"تئ","6353,6406":"تي","6366,6374":"ثئ","6366,6406":"ثي","6352,6374":"نئ","6352,6406":"ني","6374,6406":[["يئ",[[0.2,0.85]],[[0.3,0.75]]],["ئي",[[0.7,0.5]],[[0.9,0.35]]]],"6406,6406":"يي","6374,6374":"ئئ","":"ىى"},"6455":{"6352":"نى","6353":"تى","6366":"ثى","6374":[["ئى",[[0.65]],[[0.8]]],["ىئ",[[0.2]],[[0.25]]]],"6397":"بى","6398":"يى","6406":"ىي","6374,6397":"بئ","6397,6406":"بي","6353,6374":"تئ","6353,6406":"تي","6366,6374":"ثئ","6366,6406":"ثي","6352,6374":"نئ","6352,6406":"ني","6374,6398":"يئ","6398,6406":"يي","6374,6374":"ئئ","6374,6406":"ئي","":"ىى"},"6457":{"6352":"خى","6374":"حئ","6397":"جى","6406":"حي","6374,6397":"جئ","6397,6406":"جي","":"حى","6352,6374":"خئ","6352,6406":"خي"},"6458":{"6352":"خى","6374":"حئ","6397":"جى","6406":"حي","6374,6397":"جئ","6397,6406":"جي","":"حى","6352,6374":"خئ","6352,6406":"خي"},"6459":{"6356":"شى","6374":"سئ","6406":"سي","":"سى","6356,6374":"شئ","6356,6406":"شي"},"6460":{"6356":"شى","6374":"سئ","6406":"سي","":"سى","6356,6374":"شئ","6356,6406":"شي"},"6461":{"6352":"ضى","6374":"صئ","6406":"صي","":"صى","6352,6374":"ضئ","6352,6406":"ضي"},"6462":{"6352":"ضى","6374":"صئ","6406":"صي","":"صى","6352,6374":"ضئ","6352,6406":"ضي"},"6463":{"6352":"ظى","6374":"طئ","6406":"طي","":"طى","6352,6374":"ظئ","6352,6406":"ظي"},"6464":{"6352":"ظى","6374":"طئ","6406":"طي","":"طى","6352,6374":"ظئ","6352,6406":"ظي"},"6465":{"6352":"غى","6374":"عئ","6406":"عي","":"عى","6352,6374":"غئ","6352,6406":"غي"},"6466":{"6352":"غى","6374":"عئ","6406":"عي","":"عى","6352,6374":"غئ","6352,6406":"غي"},"6467":{"6352":"فى","6353":"قى","6352,6374":"فئ","6352,6406":"في","6353,6374":"قئ","6353,6406":"قي"},"6468":{"6352":"فى","6353":"قى","6352,6374":"فئ","6352,6406":"في","6353,6374":"قئ","6353,6406":"قي"},"6469":{"6374":"كئ","6406":"كي","":"كى"},"6470":{"6374":"كئ","6406":"كي","":"كى"},"6471":{"6374":"كئ","6406":"كي","":"كى"},"6473":{"6374":"لئ","6406":"لي","":"لى"},"6475":{"6374":"لئ","6406":"لي","":"لى"},"6477":{"6374":"مئ","6406":"مي","":"مى"},"6478":{"6374":"مئ","6406":"مي","":"مى"},"6479":{"6374":"هئ","6406":"هي","":"هى"},"6480":{"6374":"هئ","6406":"هي","":"هى"},"6786":{"":"فلله"},"6787":{"":"فلله"}}}];

/* Asked before paying for a page's operator list (it can double the time a page takes): does the page use a font that may
   be such a Calibri? pdf.js gives every Calibri the same pair of heights (0.75 above the line, 0.25 below - measured on
   Regular, Bold and Light, from Word 365, Word 2019 and two files other programs had rewritten); Arial, Times and the
   rest have other pairs. A font with that pair that turns out to be something else is remembered and not asked about again. */
function arabicIn(t) {
  for (const ch of t) { const c = ch.codePointAt(0); if ((c >= 0x600 && c <= 0x6FF) || (c >= 0xFB50 && c <= 0xFEFF)) return true; }
  return false;
}
function mayNeedCalibriRepair(content) {
  const other = repairCalibriText.other || {}, latin = repairCalibriText.latin || {}, seen = repairCalibriText.seen || {}, styles = content.styles || {};
  return content.items.some(it => {
    if (!it.fontName || other[it.fontName]) return false;
    const file = seen[it.fontName.split('_f')[0]];
    if (file && !file.calibri && file.without >= 3) return false;      /* three pages asked, no Calibri: this file has none */
    /* a Calibri that was seen writing only Latin, digits or spaces (a book set in another font uses it for its page
       numbers) is asked about again only where it writes Arabic */
    if (latin[it.fontName] && !arabicIn(it.str || '')) return false;
    const s = styles[it.fontName];
    return !s || (Math.abs(s.ascent - 0.75) < 0.006 && Math.abs(s.descent + 0.25) < 0.006);
  });
}

/* A-025: Word pulls the space before a word that starts with kaf back under the letters (kerning): the space glyph is
   drawn, but the pen steps back over most of it (2.71 pt wide, -1.2 pt of advance at 12 pt), so the gap between the inks
   of the two words is 0.097 of the font size in Calibri Bold, against 0.2 between other words. pdf.js writes no space for a
   space glyph that does not move the pen on, and the line builders take no gap that narrow for a space (wordGapFactor:
   0.10 at the least; a page with many such gaps keeps 0.18), so «سكبد كتد» came out «سكبدكتد». Counts the spaces a
   page's Calibri runs draw between two letters where the gap between the inks is too narrow for the line builders; units
   as the repair makes them (glyphUnits, dropGhostSpaces: the spaces Word draws in front of a run and steps back over
   are not counted). */
function lostCalibriSpaces(units, content) {
  const f = wordGapFactor(content);
  const blank = u => u.g.u.trim() === '';
  const rows = [];                                                    /* lines: the same size on the same baseline */
  units.slice().sort((p, q) => (q.g.y - p.g.y) || (p.g.x - q.g.x)).forEach(u => {
    const row = rows.find(r => Math.abs(r.fs - u.g.fs) < 0.05 && Math.abs(r.y - u.g.y) < r.fs * 0.3);
    if (row) row.units.push(u); else rows.push({ fs: u.g.fs, y: u.g.y, units: [u] });
  });
  let n = 0;
  rows.forEach(row => {
    const us = row.units.sort((p, q) => p.g.x - q.g.x);
    for (let i = 1; i < us.length - 1; i++) {
      if (!blank(us[i]) || joinPiece(us[i].g)) continue;
      let a = i - 1; while (a >= 0 && blank(us[a])) a--;
      let b = i + 1; while (b < us.length && blank(us[b])) b++;
      if (a < 0 || b >= us.length) continue;
      const A = us[a].g, B = us[b].g, mid = us[i].g.x + us[i].g.w / 2;
      if (mid < A.x + A.w / 2 || mid > B.x + B.w / 2) continue;     /* the space lies between the two letters */
      if ((B.x - (A.x + A.w)) / row.fs <= f) n++;
      i = b - 1;
    }
  });
  return n;
}

/* Rebuilds the text of a page's Calibri runs from the glyphs themselves. Returns how many glyphs it read differently
   from the file, plus the spaces it put back (lostCalibriSpaces; 0 = the file's text was right and nothing was touched).
   The page's other fonts keep the items pdf.js made.
   repairCalibriText.last = { read: shapes read, missed: shapes with a set of dots the table does not know, changed,
   spaces: lost spaces that made the page be rebuilt (counted only on a page that needed no other repair) }. */
async function repairCalibriText(ol, content, page) {
  const nf = t => (t && t.normalize) ? t.normalize('NFKC') : (t || '');
  const all = pageGlyphs(ol);
  const byFont = {};
  all.forEach(g => { (byFont[g.f] = byFont[g.f] || []).push(g); });
  /* A Calibri font is trusted - its glyph numbers are those of one of the tables - when its ordinary glyphs agree with it: every
     one of them when few are seen, four in five otherwise (in a file with harakat Word gets a few ordinary glyphs wrong
     as well, even the space). Trust, once given, holds for the rest of the file. A page is rebuilt only when a trusted
     font's text is wrong on it, and then all the page's Calibri fonts are rebuilt together, because Word draws some
     spaces and the Latin words of an Arabic line with a second Calibri font; that font's file text is used as it is. */
  const trusted = repairCalibriText.trusted || (repairCalibriText.trusted = {});
  const other = repairCalibriText.other || (repairCalibriText.other = {});      /* fonts known not to be this Calibri */
  const names = repairCalibriText.names || (repairCalibriText.names = {});
  const wrong = (g, T) => { T = T || trusted[g.f]; return !!T && T.anchors[g.gid] != null && nf(g.u) !== T.anchors[g.gid]; };
  const family = {};                                                             /* this page's Calibri fonts: id -> style */
  let need = false;
  /* pdf.js may still be loading a font when the operator list is ready: wait for it (three seconds at most) */
  const fontOf = id => new Promise(done => {
    const t = setTimeout(() => done(null), 3000), got = f => { clearTimeout(t); done(f); };
    try { if (page.commonObjs.has(id)) got(page.commonObjs.get(id)); else page.commonObjs.get(id, got); } catch (e) { got(null); }
  });
  for (const id of Object.keys(byFont)) {
    if (other[id]) continue;
    if (names[id] == null) {
      const font = await fontOf(id);
      if (!font) continue;
      names[id] = String(font.name || '');
    }
    if (!/calibri/i.test(names[id])) { other[id] = true; continue; }
    const gl = byFont[id];
    if (!trusted[id]) {
      /* Calibri and Calibri Light number their glyphs differently: the table whose ordinary glyphs agree is the font's */
      let best = 0, seen = 0;
      CALIBRI_AR.forEach(T => {
        const ok = {}, no = {};
        gl.forEach(g => { if (T.anchors[g.gid] != null) (wrong(g, T) ? no : ok)[g.gid] = 1; });
        const a = Object.keys(ok).length, b = Object.keys(no).length;
        seen = Math.max(seen, a + b);
        if (((a >= 3 && b === 0) || (a >= 5 && a >= (a + b) * 0.8)) && a > best) { best = a; trusted[id] = T; }
      });
      if (!trusted[id] && seen >= 20) { other[id] = true; continue; }              /* a Calibri with other glyph numbers */
    }
    family[id] = names[id].replace(/^[A-Z]{6}\+/, '');
    if (!trusted[id] && !gl.some(g => arabicIn(g.u))) (repairCalibriText.latin || (repairCalibriText.latin = {}))[id] = true;      /* see mayNeedCalibriRepair */
    const T = trusted[id];
    if (T && gl.some(g => T.shapes[g.gid] || T.dots[g.gid] || T.marks[g.gid] || wrong(g, T))) need = true;
  }
  /* a file whose first pages were asked about and had no Calibri at all is not asked again (see mayNeedCalibriRepair):
     some files give every page fonts of its own, and each question costs that page's operator list */
  const seen = repairCalibriText.seen || (repairCalibriText.seen = {});
  const file = (Object.keys(byFont)[0] || '').split('_f')[0];        /* font ids are g_d<file>_f<font> */
  if (file) { const e = seen[file] || (seen[file] = { calibri: false, without: 0 }); if (Object.keys(family).length) e.calibri = true; else e.without++; }
  /* a font that wrote text on the page but drew no glyph cannot be repaired either */
  content.items.forEach(it => { if (it.fontName && !byFont[it.fontName]) other[it.fontName] = true; });
  const level = g => Math.abs(g.m[1]) < Math.abs(g.m[0]) * 0.02;      /* text that is not turned */
  /* a page whose letters the file names right is rebuilt all the same when it draws a space the line builders would lose
     (lostCalibriSpaces, A-025): the rebuild below writes a space wherever the page draws one */
  const lost = (need || !Object.keys(family).some(id => trusted[id])) ? 0 :
    lostCalibriSpaces(dropGhostSpaces(glyphUnits(all.filter(g => family[g.f] && level(g)), m => !!(trusted[m.f] && trusted[m.f].dots[m.gid]))), content);
  if (!need && !lost) return 0;

  const isHaraka = t => { for (const ch of t) { const c = ch.charCodeAt(0); if (!((c >= 0x64B && c <= 0x655) || c === 0x670)) return false; } return t !== ''; };
  const st = repairCalibriText.last = { read: 0, missed: 0, changed: 0, spaces: lost };
  const mine = all.filter(g => family[g.f] && level(g));
  mine.forEach(g => { if (wrong(g)) { g.u = trusted[g.f].anchors[g.gid]; st.changed++; } });      /* the table knows these glyphs better than the file */
  const units = dropGhostSpaces(glyphUnits(mine, m => !!(trusted[m.f] && trusted[m.f].dots[m.gid])));
  units.forEach(u => {
    const sh = trusted[u.g.f] ? trusted[u.g.f].shapes[u.g.gid] : null;
    let s = joinPiece(u.g) ? '' : u.g.u;
    if (sh) {
      /* the dots in a fixed order (glyph number, then left to right) and where each sits along the shape */
      const ds = u.dots.map(d => ({ gid: d.gid, dx: (d.x - u.g.x) / u.g.w })).sort((p, q) => (p.gid - q.gid) || (p.dx - q.dx));
      let hit = sh[ds.map(d => d.gid).join(',')];
      if (Array.isArray(hit)) {               /* the same dots can mean different letters: the place of each dot decides */
        /* the slant of the italics moves the dots to the right. Word also makes an italic of its own by leaning the
           upright font (the font is then named plain Calibri), so the lean of the glyph counts as well as the name. */
        const places = (/italic|oblique/i.test(names[u.g.f] || '') || Math.abs(u.g.m[2]) > Math.abs(u.g.m[3]) * 0.15) ? 2 : 1;
        /* a reading lists every place its dots were seen in: the nearest one counts */
        const far = alt => Math.min.apply(null, (alt[places] || alt[1]).map(seen => seen.reduce((sum, dx, i) => sum + Math.abs(dx - ds[i].dx), 0)));
        hit = hit.slice().sort((p, q) => far(p) - far(q))[0][0];
      }
      /* a glyph of several letters counts as wrong even when the file names the right letters: pdf.js hands them over in
         reverse ("الله" comes out "هللا"). Lam-alef is left to the older fix (fixRtlLigatures), as before. */
      if (hit != null) { if (hit !== s || ds.length || ([...hit].length > 1 && !/^ل[اأإآ]$/.test(hit))) st.changed++; s = hit; st.read++; } else st.missed++;
    } else if (u.dots.length) st.changed++;
    /* harakat: each goes after the letter it sits over (a shape of several letters is read right to left along its width) */
    const letters = [...s], after = letters.map(() => '');
    u.marks.forEach(m => {
      const t = (trusted[m.f] && trusted[m.f].marks[m.gid]) || (isHaraka(m.u) ? m.u : '');
      if (t !== m.u) st.changed++;
      if (!t || !letters.length) return;
      const dx = Math.min(0.999, Math.max(0, (m.x - u.g.x) / (u.g.w || 1)));
      after[Math.floor((1 - dx) * letters.length)] += t;
    });
    u.t = letters.map((ch, i) => ch + after[i]).join('');
  });
  if (!st.changed && !lost) return 0;        /* the file's own text is right on this page: it stays exactly as pdf.js gave it */

  /* R = Arabic or Hebrew letters, L = Latin letters and digits of either kind (numbers always run left to right), N = the rest */
  const cls = t => { let r = false, l = false;
    for (const ch of t) { const c = ch.codePointAt(0);
      if ((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 0x660 && c <= 0x669) || (c >= 0x6F0 && c <= 0x6F9)) l = true;
      else if (c >= 0x590 && c <= 0x8FF && c !== 0x60C && c !== 0x61B && c !== 0x61F && !(c >= 0x64B && c <= 0x655)) r = true; }
    return r ? 'R' : l ? 'L' : 'N'; };
  /* lines: the same size on the same baseline */
  const rows = [];
  units.slice().sort((p, q) => (q.g.y - p.g.y) || (p.g.x - q.g.x)).forEach(u => {
    const row = rows.find(r => Math.abs(r.fs - u.g.fs) < 0.05 && Math.abs(r.y - u.g.y) < r.fs * 0.3);
    if (row) row.units.push(u); else rows.push({ fs: u.g.fs, y: u.g.y, units: [u] });
  });
  const items = [];
  /* the middle of everything else written on the page - the other fonts' items and the letters of this repair - to see
     whether a blank at the end of a row has anything past it on its baseline */
  const marks = [], gaps = [];
  content.items.forEach(it => { if (!family[it.fontName] && it.transform && (it.str || '').trim() !== '') marks.push({ x: it.transform[4] + (it.width || 0) / 2, y: it.transform[5] }); });
  /* the spaces pdf.js wrote in another font (the font of the piece before the gap): a blank of this repair over one of
     them is the same gap, written twice («بات  AB») */
  content.items.forEach(it => { if (!family[it.fontName] && it.transform && it.str && it.str.trim() === '') gaps.push({ x0: it.transform[4], x1: it.transform[4] + (it.width || 0), y: it.transform[5] }); });
  units.forEach(u => { if (u.t.trim() !== '') marks.push({ x: u.g.x + u.g.w / 2, y: u.g.y, u: u }); });
  rows.forEach(row => {
    const us = row.units.sort((p, q) => p.g.x - q.g.x);
    const own = new Set(us);
    const c = us.map(u => cls(u.t));
    const base = c.filter(k => k === 'R').length >= c.filter(k => k === 'L').length ? 'R' : 'L';
    for (let i = 0; i < c.length; i++) {
      if (c[i] !== 'N') continue;
      let p = i - 1; while (p >= 0 && c[p] === 'N') p--;
      let n = i + 1; while (n < c.length && c[n] === 'N') n++;
      const before = p >= 0 ? c[p] : base, after = n < c.length ? c[n] : base;
      for (let k = i; k < n; k++) c[k] = before === after ? before : base;
      i = n - 1;
    }
    /* the style of a blank is the style of the letter before it, so a space does not cut a bold run in two */
    const style = us.map(u => family[u.g.f]);
    us.forEach((u, i) => { if (u.t.trim() === '' && i > 0) style[i] = style[i - 1]; });
    /* one item per stretch of the same direction and style; a gap inside it is a space, a wide gap starts a new item.
       Wide = more than 0.6 em from the last letter of the stretch to the next letter (a space glyph between does not close
       it), where pdf.js itself starts a new item (SPACE_IN_FLOW_MAX_FACTOR, pdf.js 3.11); it was 1.5 em between any two
       glyphs, which joined two cells of a table row into one piece («AED 3,000.00 BENDING», A-042). And the spaces at the
       ends of an item are a piece of their own (" ", as wide as they are), as pdf.js gives a gap (pushWhitespace): inside
       the item a number carried its two spaces up to the cell beside it, and turned round with the right-to-left line they
       landed on the wrong side («تسليم2914»); left out, a real space narrower than the line builders' gap went with them
       («في ٤ سنوات» read «في٤سنوات»: a 2.9 pt space glyph, 2.2 pt between the inks).
       But blanks at an end of the row with nothing written past them on that baseline are no gap between anything: in
       the test file Word ended each line with a space (4.4 pt past the last letter, often in its second Calibri font),
       and it came out as a space at the end of every line (A-032: 13 lines of 13). They are left out, as
       pdf.js leaves out a space that nothing follows (it writes a space only when the next glyph comes). */
    const gapAfter = k => us[k + 1].g.x - (us[k].g.x + us[k].g.w);
    const ink = us.map(u => u.t.trim() !== ''), endOf = u => u.g.x + u.g.w;
    const lone = (k0, k1) => {
      const left = k0 === 0, right = k1 === us.length - 1;
      if (!left && !right) return false;
      const x0 = us[k0].g.x, x1 = us[k1].g.x + us[k1].g.w;
      const past = side => marks.some(m => !own.has(m.u) && Math.abs(m.y - row.y) < row.fs * 0.3 && (side < 0 ? m.x < x0 : m.x > x1));
      return (left && !past(-1)) || (right && !past(1));
    };
    const twice = (x0, x1) => gaps.some(s => Math.abs(s.y - row.y) < row.fs * 0.3 && Math.min(s.x1, x1) - Math.max(s.x0, x0) >= Math.min(s.x1 - s.x0, x1 - x0) * 0.5);
    let blank = null;                                       /* spaces waiting to be a piece: [first unit, last unit] */
    const flushBlank = () => {
      if (!blank) return;
      const a = us[blank[0]].g, z = us[blank[1]].g;
      if (!lone(blank[0], blank[1]) && !twice(a.x, z.x + z.w)) items.push({ str: ' ', dir: 'ltr', width: Math.max(0, z.x + z.w - a.x), height: row.fs,
        transform: [a.m[0], a.m[1], a.m[2], a.m[3], a.x, row.y], fontName: a.f, hasEOL: false });
      blank = null;
    };
    const addBlank = (k0, k1) => { if (k0 > k1) return; if (blank && blank[1] === k0 - 1) blank[1] = k1; else { flushBlank(); blank = [k0, k1]; } };
    let from = 0, end = ink[0] ? endOf(us[0]) : null;
    for (let i = 1; i <= us.length; i++) {
      const gap = i < us.length ? gapAfter(i - 1) : 0;
      const wide = i < us.length && ink[i] && end != null && us[i].g.x - end > row.fs * 0.6;
      if (i < us.length && c[i] === c[from] && style[i] === style[from] && gap < row.fs * 1.5 && gap > -row.fs * 0.5 && !wide) {
        if (ink[i]) end = end == null ? endOf(us[i]) : Math.max(end, endOf(us[i]));
        continue;
      }
      if (!ink.slice(from, i).some(Boolean)) { addBlank(from, i - 1); from = i; end = i < us.length && ink[i] ? endOf(us[i]) : null; continue; }
      let a0 = from, z0 = i - 1;
      while (!ink[a0]) a0++;
      while (!ink[z0]) z0--;
      addBlank(from, a0 - 1);
      flushBlank();
      const seg = us.slice(a0, z0 + 1), a = seg[0].g, z = seg[seg.length - 1].g;
      const parts = [];
      seg.forEach((u, k) => {
        parts.push(u.t);
        if (k < seg.length - 1 && gapAfter(a0 + k) > row.fs * 0.1 && u.t.trim() !== '' && seg[k + 1].t.trim() !== '') parts.push(' ');
      });
      const str = (c[from] === 'R' ? parts.reverse() : parts).join('');
      const lead = seg.find(u => u.t.trim() !== '') || seg[0];
      items.push({ str: str, dir: c[from] === 'R' ? 'rtl' : 'ltr', width: z.x + z.w - a.x, height: row.fs,
        transform: [a.m[0], a.m[1], a.m[2], a.m[3], a.x, row.y], fontName: lead.g.f, hasEOL: false });
      addBlank(z0 + 1, i - 1);
      from = i; end = i < us.length && ink[i] ? endOf(us[i]) : null;
    }
    flushBlank();
  });
  const turned = it => it.transform && Math.abs(it.transform[1]) >= Math.abs(it.transform[0]) * 0.02;
  content.items = content.items.filter(it => !family[it.fontName] || turned(it)).concat(items);
  return st.changed + lost;
}
