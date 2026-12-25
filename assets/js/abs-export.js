/* Anbioscan Export Module (.docx & Print/PDF A4) — v10.9.12 */
/* Đặt file này trong thư mục assets/js/abs-export.js cùng cấp thư mục assets/ trên GitHub */

// ==================== EXPORT EXAM SET (.DOCX & PRINT/PDF A4) ====================
let _exportTargetSet = null;

function closeExportCountMenu() {
  const m = document.getElementById('menu-export-set-count');
  if (m) m.classList.add('hidden');
}

function setExportCountVal(val) {
  const n = Math.min(48, Math.max(1, parseInt(val, 10) || 1));
  const inp = document.getElementById('inp-export-set-count');
  const lbl = document.getElementById('lbl-export-set-count');
  const menu = document.getElementById('menu-export-set-count');
  if (inp) inp.value = String(n);
  if (lbl) lbl.textContent = String(n);
  if (menu) {
    menu.querySelectorAll('button[data-v]').forEach(b => {
      const act = Number(b.dataset.v) === n;
      b.classList.toggle('bg-emerald-600', act);
      b.classList.toggle('text-white', act);
      b.classList.toggle('font-extrabold', act);
    });
  }
  syncExportModalUI();
}

function syncExportModalUI() {
  const mode = document.querySelector('input[name="export-set-mode"]:checked')?.value || 'student';
  const sec3 = document.getElementById('export-set-section-3');
  const btnCount = document.getElementById('btn-export-set-count');
  const inpCount = document.getElementById('inp-export-set-count');
  const lblCount = document.getElementById('lbl-export-set-count');
  const chkShuffle = document.getElementById('chk-export-set-shuffle');
  const shuffleWrap = document.getElementById('export-set-shuffle-wrap');
  const isKey = mode === 'key';

  if (isKey) {
    closeExportCountMenu();
    if (inpCount) inpCount.value = '1';
    if (lblCount) lblCount.textContent = '1';
    if (chkShuffle) { chkShuffle.checked = false; chkShuffle.disabled = true; }
    if (btnCount) btnCount.disabled = true;
    if (sec3) sec3.classList.add('opacity-45', 'pointer-events-none');
    if (shuffleWrap) shuffleWrap.classList.remove('opacity-50', 'pointer-events-none');
    return;
  }

  if (sec3) sec3.classList.remove('opacity-45', 'pointer-events-none');
  if (btnCount) btnCount.disabled = false;
  const count = Math.min(48, Math.max(1, parseInt(inpCount?.value || '1', 10) || 1));
  if (count >= 2) {
    if (chkShuffle) { chkShuffle.checked = true; chkShuffle.disabled = true; }
    if (shuffleWrap) shuffleWrap.classList.add('opacity-50', 'pointer-events-none');
  } else {
    if (chkShuffle) chkShuffle.disabled = false;
    if (shuffleWrap) shuffleWrap.classList.remove('opacity-50', 'pointer-events-none');
  }
}

function resetExportModalDefaults() {
  closeExportCountMenu();
  const fmtDocx = document.querySelector('input[name="export-set-fmt"][value="docx"]');
  if (fmtDocx) fmtDocx.checked = true;
  const modeStudent = document.querySelector('input[name="export-set-mode"][value="student"]');
  if (modeStudent) modeStudent.checked = true;
  const chkShuffle = document.getElementById('chk-export-set-shuffle');
  if (chkShuffle) { chkShuffle.checked = false; chkShuffle.disabled = false; }
  setExportCountVal(1);
}

function openExportSetModal(setObj) {
  if (!setObj) {
    showToast('Vui lòng chọn một đề trước khi xuất file!', 'warn');
    return;
  }
  if (!Array.isArray(setObj.questions) || !setObj.questions.length) {
    showToast('Đề này chưa có câu hỏi nào để xuất!', 'warn');
    return;
  }
  _exportTargetSet = setObj;
  resetExportModalDefaults();
  const modal = document.getElementById('modal-export-set');
  const sub = document.getElementById('export-set-subtitle');
  if (sub) sub.textContent = `${setObj.name || 'Đề kiểm tra'} • ${formatQuestionCountLabel(setObj.questions)}`;
  if (modal) modal.classList.remove('hidden');
}

function escapeXmlDocx(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildExportQuestionItems(setObj, shuffle, seedOffset = 0) {
  const qs = Array.isArray(setObj.questions) ? setObj.questions : [];
  const hasSections = qs.some(q => q && String(q.sectionTitle || '').trim() !== '');
  const hiddenSections = (setObj.hiddenSections && typeof setObj.hiddenSections === 'object') ? setObj.hiddenSections : {};
  const groups = [];
  const tfMap = new Map();
  const psgMap = new Map();
  qs.forEach((q, idx) => {
    const rawSec = String(q.sectionTitle || '').trim();
    const secTitle = (rawSec && !hiddenSections[rawSec]) ? rawSec : '';
    if (q.type === 'tf' && q.tfGroupId) {
      if (!tfMap.has(q.tfGroupId)) {
        const g = { kind: 'tf_group', sectionGroup: rawSec, sectionTitle: secTitle, tfGroupId: q.tfGroupId, context: q.context || '', images: Array.isArray(q.images) ? [...q.images] : [], table: q.table || null, items: [] };
        tfMap.set(q.tfGroupId, g);
        groups.push(g);
      }
      tfMap.get(q.tfGroupId).items.push({ ...q });
    } else if (q.passageGroupId && q.context) {
      if (!psgMap.has(q.passageGroupId)) {
        const g = { kind: 'passage_group', sectionGroup: rawSec, sectionTitle: secTitle, passageGroupId: q.passageGroupId, context: q.context || '', images: Array.isArray(q.images) ? [...q.images] : [], table: q.table || null, items: [] };
        psgMap.set(q.passageGroupId, g);
        groups.push(g);
      }
      psgMap.get(q.passageGroupId).items.push({ ...q, options: q.options ? { ...q.options } : {}, origIdx: idx });
    } else {
      groups.push({ kind: q.type === 'short' ? 'short' : 'mcq', sectionGroup: rawSec, sectionTitle: secTitle, q: { ...q, options: q.options ? { ...q.options } : {} }, origIdx: idx });
    }
  });
  const baseSeed = (((Date.now() & 0x7fffffff) ^ Math.imul((seedOffset + 1), 2654435761)) >>> 0) || (seedOffset + 101);
  let out = groups;
  if (shuffle && typeof window.spShuffleArr === 'function' && typeof window.spMakeRng === 'function') {
    const grpRng = window.spMakeRng(baseSeed);
    if (hasSections) {
      const secBuckets = [];
      const secMap = new Map();
      groups.forEach(g => {
        const sKey = g.sectionGroup || '';
        if (!secMap.has(sKey)) {
          const arr = [];
          secMap.set(sKey, arr);
          secBuckets.push(arr);
        }
        secMap.get(sKey).push(g);
      });
      out = [];
      secBuckets.forEach(bucket => {
        window.spShuffleArr(bucket, grpRng).forEach(g => out.push(g));
      });
    } else {
      out = window.spShuffleArr(groups, grpRng);
    }
  }
  if (shuffle && typeof window.spShuffleArr === 'function' && typeof window.spMakeRng === 'function') {
    const optSeed = ((baseSeed ^ 0x5a5a5a5a ^ Math.imul((seedOffset + 7), 40503)) >>> 0) || (seedOffset + 307);
    const rng = window.spMakeRng(optSeed);
    const shuffleMcqOpts = (qObj) => {
      if (!qObj || !qObj.options) return;
      const keys = ['A', 'B', 'C', 'D'].filter(k => qObj.options[k]);
      if (keys.length === 4) {
        const perm = window.spShuffleArr(keys, rng);
        const newOpts = {};
        let newAns = qObj.answer;
        ['A', 'B', 'C', 'D'].forEach((slot, i) => {
          newOpts[slot] = qObj.options[perm[i]];
          if (perm[i] === String(qObj.answer || 'A').toUpperCase()) newAns = slot;
        });
        qObj.options = newOpts;
        qObj.answer = newAns;
      }
    };
    out.forEach(item => {
      if (item.kind === 'mcq') shuffleMcqOpts(item.q);
      else if (item.kind === 'passage_group') {
        item.items.forEach(sub => { if ((sub.type || 'mcq') === 'mcq') shuffleMcqOpts(sub); });
      }
    });
  }
  return out;
}

async function dataUrlToPngBytes(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const maxW = 1000;
        const scale = img.naturalWidth > maxW ? (maxW / img.naturalWidth) : 1;
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const pngUrl = cv.toDataURL('image/png');
        const b64 = pngUrl.split(',')[1] || '';
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        resolve({ bytes, w, h });
      } catch (e) { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

async function exportSetToDocx(setObj, opts = {}) {
  if (typeof JSZip === 'undefined') {
    showToast('Chưa tải được thư viện xuất Word (.docx). Hãy kiểm tra kết nối mạng.', 'error');
    return;
  }
  const withKey = !!opts.withKey;
  const shuffle = !withKey && !!opts.shuffle;
  const variantCount = shuffle ? Math.min(48, Math.max(1, parseInt(opts.variantCount, 10) || 1)) : 1;
  const zip = new JSZip();
  const mediaRels = [];
  const imgCache = new Map();
  let imgSeq = 0;
  let docPrSeq = 0;

  const makeRun = (text, { bold = false, italic = false, underline = false, color = '', bg = '', vert = '', size = 26 } = {}) => {
    if (text === '' || text == null) return '';
    const rPrParts = [
      '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/>',
      `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`
    ];
    if (bold) rPrParts.push('<w:b/>');
    if (italic) rPrParts.push('<w:i/>');
    if (underline) rPrParts.push('<w:u w:val="single"/>');
    if (color) rPrParts.push(`<w:color w:val="${String(color).replace(/^#/, '').toUpperCase()}"/>`);
    if (bg) rPrParts.push(`<w:shd w:val="clear" w:color="auto" w:fill="${String(bg).replace(/^#/, '').toUpperCase()}"/>`);
    if (vert === 'sup') rPrParts.push('<w:vertAlign w:val="superscript"/>');
    else if (vert === 'sub') rPrParts.push('<w:vertAlign w:val="subscript"/>');
    return `<w:r><w:rPr>${rPrParts.join('')}</w:rPr><w:t xml:space="preserve">${escapeXmlDocx(text)}</w:t></w:r>`;
  };
  const makeMathRun = (txt, st) => {
    const rPrParts = [
      '<w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math" w:cs="Cambria Math"/>',
      `<w:sz w:val="${st.size || 26}"/><w:szCs w:val="${st.size || 26}"/>`
    ];
    if (st.bold) rPrParts.push('<w:b/>');
    if (st.color) rPrParts.push(`<w:color w:val="${String(st.color).replace(/^#/, '').toUpperCase()}"/>`);
    return `<m:r><w:rPr>${rPrParts.join('')}</w:rPr><m:t xml:space="preserve">${escapeXmlDocx(txt)}</m:t></m:r>`;
  };
  const cleanLatexPlain = (s) => String(s || '')
    .replace(/\\(?:text|mathrm|mathbf|mathit|operatorname)\{([^{}]*)\}/g, '$1')
    .replace(/\\times\b/g, '×').replace(/\\cdot\b/g, '·')
    .replace(/\\rightleftharpoons\b/g, '⇌').replace(/\\(?:rightarrow|to)\b/g, '→')
    .replace(/\\leftarrow\b/g, '←').replace(/\\leftrightarrow\b/g, '↔')
    .replace(/\\le(?:q)?\b/g, '≤').replace(/\\ge(?:q)?\b/g, '≥').replace(/\\neq\b/g, '≠')
    .replace(/\\pm\b/g, '±').replace(/\\approx\b/g, '≈').replace(/\\infty\b/g, '∞')
    .replace(/\^\s*\{\\circ\}|\^\\circ|\\degree\b/g, '°')
    .replace(/\\alpha\b/g, 'α').replace(/\\beta\b/g, 'β').replace(/\\gamma\b/g, 'γ')
    .replace(/\\Delta\b/g, 'Δ').replace(/\\pi\b/g, 'π').replace(/\\mu\b/g, 'μ')
    .replace(/\\sqrt\{([^{}]*)\}/g, '√($1)')
    .replace(/\\[,;! ]/g, ' ');
  const emitLatexToDocx = (expr, st) => {
    let out = '';
    let s = cleanLatexPlain(expr);
    const fracRe = /\\(?:d|t)?frac\{([^{}]*)\}\{([^{}]*)\}/g;
    let last = 0, fm;
    const emitFlat = (part) => {
      let r = '', idx = 0;
      const scRe = /([_^])(?:\{([^{}]+)\}|([A-Za-z0-9+\-]))/g;
      let sm;
      while ((sm = scRe.exec(part)) !== null) {
        if (sm.index > idx) r += makeRun(part.slice(idx, sm.index).replace(/[{}]/g, ''), st);
        r += makeRun(sm[2] || sm[3], { ...st, vert: sm[1] === '^' ? 'sup' : 'sub' });
        idx = sm.index + sm[0].length;
      }
      if (idx < part.length) r += makeRun(part.slice(idx).replace(/[{}]/g, ''), st);
      return r;
    };
    while ((fm = fracRe.exec(s)) !== null) {
      if (fm.index > last) out += emitFlat(s.slice(last, fm.index));
      out += `<m:oMath><m:f><m:num>${makeMathRun(fm[1], st)}</m:num><m:den>${makeMathRun(fm[2], st)}</m:den></m:f></m:oMath>`;
      last = fm.index + fm[0].length;
    }
    if (last < s.length) out += emitFlat(s.slice(last));
    return out;
  };
  const makeRichRuns = (raw, baseStyle = {}) => {
    const str = String(raw || '');
    if (!str) return '';
    const tokRe = /\[(b|i|u|sup|sub|\/b|\/i|\/u|\/sup|\/sub|\/c|\/bg|\/sz|\/f|\/align|c:#[0-9a-fA-F]{6}|bg:#[0-9a-fA-F]{6}|sz:(?:sm|lg)|f:(?:serif|sans|mono)|align:(?:center|right|justify))\]|\$\$([^$]+)\$\$|\$([^$]+)\$/g;
    const cur = {
      bold: !!baseStyle.bold, italic: !!baseStyle.italic, underline: !!baseStyle.underline,
      color: baseStyle.color || '', bg: baseStyle.bg || '', vert: baseStyle.vert || '', size: baseStyle.size || 26
    };
    const stack = { b: 0, i: 0, u: 0, sup: 0, sub: 0, c: [], bg: [] };
    const syncStyle = () => ({
      bold: cur.bold || stack.b > 0,
      italic: cur.italic || stack.i > 0,
      underline: cur.underline || stack.u > 0,
      color: cur.color || (stack.c.length ? stack.c[stack.c.length - 1] : ''),
      bg: stack.bg.length ? stack.bg[stack.bg.length - 1] : cur.bg,
      vert: stack.sup > 0 ? 'sup' : (stack.sub > 0 ? 'sub' : cur.vert),
      size: cur.size
    });
    let out = '', last = 0, m;
    while ((m = tokRe.exec(str)) !== null) {
      if (m.index > last) out += makeRun(str.slice(last, m.index), syncStyle());
      if (m[1]) {
        const t = m[1];
        if (t === 'b') stack.b++;
        else if (t === '/b') stack.b = Math.max(0, stack.b - 1);
        else if (t === 'i') stack.i++;
        else if (t === '/i') stack.i = Math.max(0, stack.i - 1);
        else if (t === 'u') stack.u++;
        else if (t === '/u') stack.u = Math.max(0, stack.u - 1);
        else if (t === 'sup') stack.sup++;
        else if (t === '/sup') stack.sup = Math.max(0, stack.sup - 1);
        else if (t === 'sub') stack.sub++;
        else if (t === '/sub') stack.sub = Math.max(0, stack.sub - 1);
        else if (t.startsWith('c:')) stack.c.push(t.slice(2));
        else if (t === '/c') stack.c.pop();
        else if (t.startsWith('bg:')) stack.bg.push(t.slice(3));
        else if (t === '/bg') stack.bg.pop();
      } else {
        out += emitLatexToDocx(m[2] || m[3] || '', syncStyle());
      }
      last = m.index + m[0].length;
    }
    if (last < str.length) out += makeRun(str.slice(last), syncStyle());
    return out;
  };
  const makePara = (runsXml, { align = '', spaceAfter = 100, spaceBefore = 0, leftIndent = 0 } = {}) => {
    const pPr = [];
    if (align) pPr.push(`<w:jc w:val="${align}"/>`);
    pPr.push(`<w:spacing w:before="${spaceBefore}" w:after="${spaceAfter}" w:line="276" w:lineRule="auto"/>`);
    if (leftIndent) pPr.push(`<w:ind w:left="${leftIndent}"/>`);
    return `<w:p><w:pPr>${pPr.join('')}</w:pPr>${runsXml}</w:p>`;
  };
  const makePageBreakXml = () => '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
  const makeTableXml = (rows) => {
    if (!Array.isArray(rows) || !rows.length) return '';
    const trs = rows.map((row, rIdx) => {
      const cells = (Array.isArray(row) ? row : []).map(cell => {
        const shd = rIdx === 0 ? '<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>' : '';
        return `<w:tc><w:tcPr>${shd}<w:tcMar><w:top w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tcMar></w:tcPr>${makePara(makeRichRuns(cell, { bold: rIdx === 0, size: 26 }), { spaceAfter: 40 })}</w:tc>`;
      }).join('');
      return `<w:tr>${cells}</w:tr>`;
    }).join('');
    return `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/><w:left w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/><w:right w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/></w:tblBorders></w:tblPr>${trs}</w:tbl>`;
  };
  const appendImagesXml = async (imgs, bodyArr) => {
    if (!Array.isArray(imgs) || !imgs.length) return;
    for (const src of imgs) {
      let cached = imgCache.get(src);
      if (cached === undefined) {
        const png = await dataUrlToPngBytes(src);
        if (!png) { imgCache.set(src, null); continue; }
        imgSeq++;
        const rId = `rIdImg${imgSeq}`;
        const fname = `media/img_${imgSeq}.png`;
        zip.file(`word/${fname}`, png.bytes);
        mediaRels.push({ rId, target: fname });
        const maxEmuW = 5200000;
        const maxEmuH = 3200000;
        let cx = png.w * 9525;
        let cy = png.h * 9525;
        if (cx > maxEmuW) { const r = maxEmuW / cx; cx = maxEmuW; cy = Math.round(cy * r); }
        if (cy > maxEmuH) { const r = maxEmuH / cy; cy = maxEmuH; cx = Math.round(cx * r); }
        cached = { rId, cx, cy };
        imgCache.set(src, cached);
      }
      if (!cached) continue;
      docPrSeq++;
      const drawing = `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cached.cx}" cy="${cached.cy}"/><wp:docPr id="${docPrSeq}" name="Img${docPrSeq}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${docPrSeq}" name="Img${docPrSeq}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${cached.rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cached.cx}" cy="${cached.cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
      bodyArr.push(makePara(drawing, { align: 'center', spaceAfter: 100 }));
    }
  };

  const bodyParts = [];
  const allVariantKeys = [];

  for (let vIdx = 0; vIdx < variantCount; vIdx++) {
    if (vIdx > 0) bodyParts.push(makePageBreakXml());
    const examCode = shuffle ? String(101 + vIdx) : '';
    const items = buildExportQuestionItems(setObj, shuffle, vIdx);

    bodyParts.push(makePara(makeRun((setObj.name || 'ĐỀ KIỂM TRA').toUpperCase(), { bold: true, size: 26, color: '0F172A' }), { align: 'center', spaceAfter: 60 }));
    const subText = `${formatQuestionCountLabel(setObj.questions)}${withKey ? ' • BẢN KÈM ĐÁP ÁN' : ''}${examCode ? ` • MÃ ĐỀ ${examCode}` : ''}`;
    bodyParts.push(makePara(makeRun(subText, { bold: !!examCode, italic: !examCode, size: 26, color: examCode ? '0F172A' : '475569' }), { align: 'center', spaceAfter: 180 }));

    const answerKeySummary = [];
    let qNum = 0;
    let lastSecTitle = '';
    for (const item of items) {
      if (item.sectionTitle && item.sectionTitle !== lastSecTitle) {
        lastSecTitle = item.sectionTitle;
        bodyParts.push(makePara(makeRun(item.sectionTitle, { bold: true, size: 26, color: '0F172A' }), { spaceBefore: qNum > 0 ? 180 : 60, spaceAfter: 80 }));
      }
      if (item.kind === 'passage_group') {
        const ctxLines = String(item.context || '').split(/\n+/).map(s => s.trim()).filter(Boolean);
        ctxLines.forEach((line, lIdx) => {
          bodyParts.push(makePara(makeRichRuns(line, { italic: lIdx === 0 }), { spaceBefore: lIdx === 0 ? 140 : 40, spaceAfter: 60 }));
        });
        await appendImagesXml(item.images, bodyParts);
        if (item.table) bodyParts.push(makeTableXml(item.table));
        for (const sub of item.items) {
          qNum++;
          if (sub.type === 'short') {
            bodyParts.push(makePara(makeRun(`Câu ${qNum}. `, { bold: true }) + makeRichRuns(sub.question || ''), { spaceBefore: 60, spaceAfter: 50 }));
            if (withKey) bodyParts.push(makePara(makeRun(`Đáp án: ${sub.answer || ''}`, { bold: true, color: 'DC2626' }), { leftIndent: 360, spaceAfter: 70 }));
            else bodyParts.push(makePara(makeRun('Trả lời: ......................................................', { italic: true, color: '64748B' }), { leftIndent: 360, spaceAfter: 70 }));
            answerKeySummary.push(`Câu ${qNum}: ${sub.answer || ''}`);
          } else {
            const correctLetter = String(sub.answer || 'A').toUpperCase();
            bodyParts.push(makePara(makeRun(`Câu ${qNum}. `, { bold: true }) + makeRichRuns(sub.question || ''), { spaceBefore: 60, spaceAfter: 50 }));
            ['A', 'B', 'C', 'D'].forEach(k => {
              const optVal = String((sub.options && sub.options[k]) || '').trim();
              if (!optVal) return;
              const isRight = withKey && k === correctLetter;
              bodyParts.push(makePara(
                makeRun(`${k}. `, { bold: true, color: isRight ? 'DC2626' : '' }) +
                makeRichRuns(optVal, { bold: isRight, color: isRight ? 'DC2626' : '' }),
                { leftIndent: 360, spaceAfter: 40 }
              ));
            });
            answerKeySummary.push(`Câu ${qNum}: ${correctLetter}`);
          }
        }
        continue;
      }
      qNum++;
      if (item.kind === 'tf_group') {
        const ctxText = String(item.context || 'Cho các nhận định sau:');
        bodyParts.push(makePara(makeRun(`Câu ${qNum}. `, { bold: true }) + makeRichRuns(ctxText), { spaceBefore: 80, spaceAfter: 60 }));
        await appendImagesXml(item.images, bodyParts);
        if (item.table) bodyParts.push(makeTableXml(item.table));
        const tfAnsParts = [];
        item.items.forEach((sub, sIdx) => {
          const lbl = (sub.tfLabel || ['a', 'b', 'c', 'd'][sIdx] || 'a').toLowerCase();
          const isTrue = String(sub.answer || '').toUpperCase() === 'A';
          const rawStmt = String(sub.question || '').replace(/^[a-d]\s*[.)]\s*/i, '');
          const redKey = withKey && isTrue;
          bodyParts.push(makePara(
            makeRun(`${lbl}) `, { bold: true, color: redKey ? 'DC2626' : '' }) +
            makeRichRuns(rawStmt, { bold: redKey, color: redKey ? 'DC2626' : '' }) +
            (withKey ? makeRun(isTrue ? ' (Đúng)' : ' (Sai)', { bold: true, color: isTrue ? 'DC2626' : '64748B', size: 26 }) : ''),
            { leftIndent: 360, spaceAfter: 50 }
          ));
          tfAnsParts.push(`${lbl}-${isTrue ? 'Đ' : 'S'}`);
        });
        answerKeySummary.push(`Câu ${qNum}: ${tfAnsParts.join(', ')}`);
      } else if (item.kind === 'short') {
        const q = item.q;
        bodyParts.push(makePara(makeRun(`Câu ${qNum}. `, { bold: true }) + makeRichRuns(q.question || ''), { spaceBefore: 80, spaceAfter: 60 }));
        await appendImagesXml(q.images, bodyParts);
        if (q.table) bodyParts.push(makeTableXml(q.table));
        if (withKey) {
          bodyParts.push(makePara(makeRun(`Đáp án: ${q.answer || ''}`, { bold: true, color: 'DC2626' }), { leftIndent: 360, spaceAfter: 80 }));
        } else {
          bodyParts.push(makePara(makeRun('Trả lời: ......................................................', { italic: true, color: '64748B' }), { leftIndent: 360, spaceAfter: 80 }));
        }
        answerKeySummary.push(`Câu ${qNum}: ${q.answer || ''}`);
      } else {
        const q = item.q;
        const correctLetter = String(q.answer || 'A').toUpperCase();
        bodyParts.push(makePara(makeRun(`Câu ${qNum}. `, { bold: true }) + makeRichRuns(q.question || ''), { spaceBefore: 80, spaceAfter: 60 }));
        await appendImagesXml(q.images, bodyParts);
        if (q.table) bodyParts.push(makeTableXml(q.table));
        ['A', 'B', 'C', 'D'].forEach(k => {
          const optVal = String((q.options && q.options[k]) || '').trim();
          if (!optVal) return;
          const isRight = withKey && k === correctLetter;
          bodyParts.push(makePara(
            makeRun(`${k}. `, { bold: true, color: isRight ? 'DC2626' : '' }) +
            makeRichRuns(optVal, { bold: isRight, color: isRight ? 'DC2626' : '' }),
            { leftIndent: 360, spaceAfter: 45 }
          ));
        });
        answerKeySummary.push(`Câu ${qNum}: ${correctLetter}`);
      }
    }
    allVariantKeys.push({ examCode, answers: answerKeySummary });
  }

  // Render Answer Key section: always for withKey mode, AND combined answer key for shuffled student mode
  if ((withKey || shuffle) && allVariantKeys.length) {
    if (shuffle) bodyParts.push(makePageBreakXml());
    const keyHeading = shuffle && variantCount > 1
      ? `BẢNG ĐÁP ÁN TỔNG HỢP (${variantCount} MÃ ĐỀ)`
      : 'BẢNG ĐÁP ÁN';
    bodyParts.push(makePara(makeRun(keyHeading, { bold: true, size: 26, color: 'DC2626' }), { align: 'center', spaceBefore: shuffle ? 40 : 240, spaceAfter: 120 }));
    const chunkSize = 4;
    allVariantKeys.forEach((vk, idx) => {
      if (vk.examCode) {
        bodyParts.push(makePara(makeRun(`MÃ ĐỀ ${vk.examCode}`, { bold: true, size: 26, color: '0F172A' }), { spaceBefore: idx > 0 ? 160 : 60, spaceAfter: 60 }));
      }
      for (let i = 0; i < vk.answers.length; i += chunkSize) {
        bodyParts.push(makePara(makeRun(vk.answers.slice(i, i + chunkSize).join('     |     '), { size: 26 }), { spaceAfter: 50 }));
      }
    });
  }

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;
  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  ${mediaRels.map(m => `<Relationship Id="${m.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${m.target}"/>`).join('\n  ')}
</Relationships>`;
  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr></w:rPrDefault></w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr></w:style>
</w:styles>`;
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
  <w:body>
${bodyParts.join('\n    ')}
<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1417"/></w:sectPr>
  </w:body>
</w:document>`;

  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', rootRelsXml);
  zip.file('word/_rels/document.xml.rels', docRelsXml);
  zip.file('word/styles.xml', stylesXml);
  zip.file('word/document.xml', documentXml);

  const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  const safeName = String(setObj.name || 'De_thi').replace(/[\\/:*?"<>|]+/g, '_').trim();
  const suffix = withKey
    ? '_DapAn'
    : (shuffle ? (variantCount > 1 ? `_DeHS_${variantCount}MaDe` : '_DeHS_Ma101') : '_DeHS');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${safeName}${suffix}.docx`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  showToast(`✅ Đã xuất file Word (.docx): ${a.download}`, 'success');
}

function exportSetToPrintPdf(setObj, opts = {}) {
  const withKey = !!opts.withKey;
  const shuffle = !withKey && !!opts.shuffle;
  const variantCount = shuffle ? Math.min(48, Math.max(1, parseInt(opts.variantCount, 10) || 1)) : 1;

  const variantHtmlParts = [];
  const allVariantKeys = [];

  for (let vIdx = 0; vIdx < variantCount; vIdx++) {
    const examCode = shuffle ? String(101 + vIdx) : '';
    const items = buildExportQuestionItems(setObj, shuffle, vIdx);
    const ansSummary = [];
    let qNum = 0;
    let lastPdfSec = '';
    const blocks = items.map(item => {
      let secHdrHtml = '';
      if (item.sectionTitle && item.sectionTitle !== lastPdfSec) {
        lastPdfSec = item.sectionTitle;
        secHdrHtml = `<div style="font-weight:700;font-size:13pt;margin:${qNum > 0 ? '14px' : '4px'} 0 6px;page-break-after:avoid">${escapeHtml(item.sectionTitle)}</div>`;
      }
      if (item.kind === 'passage_group') {
        const imgsHtml = (item.images || []).map(s => `<img src="${s}" class="q-img"/>`).join('');
        const tblHtml = item.table ? buildRichTableHtml(item.table, false) : '';
        const passageHtml = `<div class="q-block" style="background:#f8fafc;border-left:4px solid #059669;padding:10px 14px;border-radius:6px;margin-bottom:10px;white-space:pre-line;line-height:1.5">${renderMathHtml(item.context || '')}${imgsHtml}${tblHtml}</div>`;
        const subBlocks = item.items.map(sub => {
          qNum++;
          if (sub.type === 'short') {
            ansSummary.push(`<strong>Câu ${qNum}:</strong> ${escapeHtml(sub.answer || '')}`);
            return secHdrHtml + `<div class="q-block"><div class="q-stem"><strong>Câu ${qNum}.</strong> ${renderMathHtml(sub.question || '')}</div>${withKey ? `<div class="opt ans-red"><strong>Đáp án:</strong> ${escapeHtml(sub.answer || '')}</div>` : '<div class="opt muted">Trả lời: ......................................................</div>'}</div>`;
          }
          const correctLetter = String(sub.answer || 'A').toUpperCase();
          const optsHtml = ['A', 'B', 'C', 'D'].filter(k => sub.options && sub.options[k]).map(k => {
            const isRight = withKey && k === correctLetter;
            return `<div class="opt ${isRight ? 'ans-red' : ''}"><strong>${k}.</strong> ${renderMathHtml(sub.options[k])}</div>`;
          }).join('');
          ansSummary.push(`<strong>Câu ${qNum}:</strong> ${correctLetter}`);
          return secHdrHtml + `<div class="q-block"><div class="q-stem"><strong>Câu ${qNum}.</strong> ${renderMathHtml(sub.question || '')}</div><div class="opts">${optsHtml}</div></div>`;
        }).join('');
        return passageHtml + subBlocks;
      }
      qNum++;
      if (item.kind === 'tf_group') {
        const imgsHtml = (item.images || []).map(s => `<img src="${s}" class="q-img"/>`).join('');
        const tblHtml = item.table ? buildRichTableHtml(item.table, false) : '';
        const tfAns = [];
        const subHtml = item.items.map((sub, sIdx) => {
          const lbl = (sub.tfLabel || ['a', 'b', 'c', 'd'][sIdx] || 'a').toLowerCase();
          const isTrue = String(sub.answer || '').toUpperCase() === 'A';
          const cleanQ = String(sub.question || '').replace(/^[a-d]\s*[.)]\s*/i, '');
          tfAns.push(`${lbl}-${isTrue ? 'Đ' : 'S'}`);
          return `<div class="opt ${withKey && isTrue ? 'ans-red' : ''}"><strong>${lbl})</strong> ${renderMathHtml(cleanQ)}${withKey ? ` <span class="tag">${isTrue ? '(Đúng)' : '(Sai)'}</span>` : ''}</div>`;
        }).join('');
        ansSummary.push(`<strong>Câu ${qNum}:</strong> ${tfAns.join(', ')}`);
        return secHdrHtml + `<div class="q-block"><div class="q-stem"><strong>Câu ${qNum}.</strong> ${renderMathHtml(item.context || 'Cho các nhận định sau:')}</div>${imgsHtml}${tblHtml}<div class="opts">${subHtml}</div></div>`;
      } else if (item.kind === 'short') {
        const q = item.q;
        const imgsHtml = (q.images || []).map(s => `<img src="${s}" class="q-img"/>`).join('');
        const tblHtml = q.table ? buildRichTableHtml(q.table, false) : '';
        ansSummary.push(`<strong>Câu ${qNum}:</strong> ${escapeHtml(q.answer || '')}`);
        return secHdrHtml + `<div class="q-block"><div class="q-stem"><strong>Câu ${qNum}.</strong> ${renderMathHtml(q.question || '')}</div>${imgsHtml}${tblHtml}${withKey ? `<div class="opt ans-red"><strong>Đáp án:</strong> ${escapeHtml(q.answer || '')}</div>` : '<div class="opt muted">Trả lời: ......................................................</div>'}</div>`;
      } else {
        const q = item.q;
        const correctLetter = String(q.answer || 'A').toUpperCase();
        const imgsHtml = (q.images || []).map(s => `<img src="${s}" class="q-img"/>`).join('');
        const tblHtml = q.table ? buildRichTableHtml(q.table, false) : '';
        const optsHtml = ['A', 'B', 'C', 'D'].filter(k => q.options && q.options[k]).map(k => {
          const isRight = withKey && k === correctLetter;
          return `<div class="opt ${isRight ? 'ans-red' : ''}"><strong>${k}.</strong> ${renderMathHtml(q.options[k])}</div>`;
        }).join('');
        ansSummary.push(`<strong>Câu ${qNum}:</strong> ${correctLetter}`);
        return secHdrHtml + `<div class="q-block"><div class="q-stem"><strong>Câu ${qNum}.</strong> ${renderMathHtml(q.question || '')}</div>${imgsHtml}${tblHtml}<div class="opts">${optsHtml}</div></div>`;
      }
    }).join('');
    const subLine = `${escapeHtml(formatQuestionCountLabel(setObj.questions))}${withKey ? ' • BẢN KÈM ĐÁP ÁN' : ''}${examCode ? ` • <strong>MÃ ĐỀ ${examCode}</strong>` : ''}`;
    variantHtmlParts.push(
      `${vIdx > 0 ? '<div class="page-break"></div>' : ''}<h1>${escapeHtml(setObj.name || 'ĐỀ KIỂM TRA')}</h1><div class="sub">${subLine}</div>${blocks}`
    );
    allVariantKeys.push({ examCode, answers: ansSummary });
  }

  let keyHtml = '';
  if ((withKey || shuffle) && allVariantKeys.length) {
    const keyHeading = shuffle && variantCount > 1
      ? `BẢNG ĐÁP ÁN TỔNG HỢP (${variantCount} MÃ ĐỀ)`
      : 'BẢNG ĐÁP ÁN';
    const keySections = allVariantKeys.map(vk => `
      <div class="key-variant">
        ${vk.examCode ? `<h4>MÃ ĐỀ ${vk.examCode}</h4>` : ''}
        <div class="key-grid">${vk.answers.map(x => `<div>${x}</div>`).join('')}</div>
      </div>
    `).join('');
    keyHtml = `${shuffle ? '<div class="page-break"></div>' : ''}<div class="key-box"><h3>${keyHeading}</h3>${keySections}</div>`;
  }

  const katexCss = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(l => l.href).filter(h => h.includes('katex')).map(h => `<link rel="stylesheet" href="${h}">`).join('');
  const win = window.open('', '_blank', 'width=900,height=780');
  if (!win) { showToast('Trình duyệt đang chặn cửa sổ in. Hãy cho phép bật popup rồi thử lại!', 'warn'); return; }
  win.document.write(`<!DOCTYPE html><html lang="vi"><head><meta charset="UTF-8"><title>${escapeHtml(setObj.name || 'Đề kiểm tra')}</title>${katexCss}<style>
    @page { size: A4; margin: 16mm 16mm 16mm 20mm; }
    body { font-family: "Times New Roman", Times, serif; font-size: 13pt; line-height: 1.45; color: #0f172a; margin: 0; padding: 18px 24px; }
    h1 { text-align: center; font-size: 13pt; margin: 0 0 4px; text-transform: uppercase; }
    .sub { text-align: center; font-size: 13pt; color: #475569; font-style: italic; margin-bottom: 16px; }
    .sub strong { font-style: normal; color: #0f172a; }
    .page-break { page-break-before: always; break-before: page; height: 0; }
    .q-block { margin-bottom: 12px; page-break-inside: avoid; }
    .q-stem { margin-bottom: 4px; }
    .opts { padding-left: 18px; }
    .opt { margin: 2px 0; }
    .ans-red { color: #dc2626; font-weight: bold; }
    .muted { color: #64748b; font-style: italic; }
    .tag { font-size: 13pt; }
    .q-img { display: block; max-width: 85%; max-height: 240px; margin: 6px auto; object-fit: contain; }
    table { border-collapse: collapse; margin: 6px 0; font-size: 13pt; width: 100%; }
    th, td { border: 1px solid #94a3b8; padding: 4px 8px; }
    .key-box { margin-top: 22px; padding-top: 12px; border-top: 2px solid #0f172a; }
    .key-box h3 { text-align: center; color: #dc2626; margin: 0 0 12px; font-size: 13pt; }
    .key-variant { margin-bottom: 14px; page-break-inside: avoid; }
    .key-variant h4 { margin: 0 0 6px; font-size: 13pt; color: #0f172a; }
    .key-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px 12px; font-size: 13pt; }
  </style></head><body>
    ${variantHtmlParts.join('')}${keyHtml}
    <script>window.onload = function(){ setTimeout(function(){ window.print(); }, 250); };<\/script>
  </body></html>`);
  win.document.close();
}

function wireExportSetModal() {
  const modal = document.getElementById('modal-export-set');
  const closeModal = () => { if (modal) modal.classList.add('hidden'); resetExportModalDefaults(); };
  document.getElementById('btn-close-export-set')?.addEventListener('click', closeModal);
  document.getElementById('btn-cancel-export-set')?.addEventListener('click', closeModal);
  modal?.addEventListener('click', (e) => {
    closeExportCountMenu();
    if (e.target === modal) closeModal();
  });
  document.querySelectorAll('input[name="export-set-mode"]').forEach(r => {
    r.addEventListener('change', syncExportModalUI);
  });
  document.getElementById('chk-export-set-shuffle')?.addEventListener('change', syncExportModalUI);

  const btnCount = document.getElementById('btn-export-set-count');
  const menuCount = document.getElementById('menu-export-set-count');
  if (menuCount && menuCount.children.length === 0) {
    for (let n = 1; n <= 48; n++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.v = String(n);
      b.className = 'w-full py-1.5 text-center text-xs font-semibold hover:bg-slate-100 transition cursor-pointer';
      b.textContent = String(n);
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        setExportCountVal(n);
        closeExportCountMenu();
      });
      menuCount.appendChild(b);
    }
  }
  if (btnCount && menuCount) {
    btnCount.addEventListener('click', (e) => {
      e.stopPropagation();
      if (btnCount.disabled) return;
      const opening = menuCount.classList.contains('hidden');
      closeExportCountMenu();
      if (opening) {
        menuCount.classList.remove('hidden');
        const curV = document.getElementById('inp-export-set-count')?.value || '1';
        const act = menuCount.querySelector(`button[data-v="${curV}"]`);
        if (act) act.scrollIntoView({ block: 'nearest' });
      }
    });
    menuCount.addEventListener('click', (e) => e.stopPropagation());
  }

  document.getElementById('btn-export-current-set')?.addEventListener('click', () => {
    const setObj = state.questionSets.find(s => s.id === state.editingSetId) || getActiveSet();
    openExportSetModal(setObj);
  });
  document.getElementById('btn-confirm-export-set')?.addEventListener('click', async () => {
    if (!_exportTargetSet) return;
    const fmt = document.querySelector('input[name="export-set-fmt"]:checked')?.value || 'docx';
    const mode = document.querySelector('input[name="export-set-mode"]:checked')?.value || 'student';
    const withKey = mode === 'key';
    const rawCount = Math.min(48, Math.max(1, parseInt(document.getElementById('inp-export-set-count')?.value || '1', 10) || 1));
    const variantCount = withKey ? 1 : rawCount;
    const shuffle = !withKey && (variantCount >= 2 || !!(document.getElementById('chk-export-set-shuffle')?.checked));
    const btn = document.getElementById('btn-confirm-export-set');
    if (btn) { btn.disabled = true; btn.textContent = variantCount > 1 ? `⏳ Đang tạo ${variantCount} mã đề...` : '⏳ Đang xuất...'; }
    try {
      if (fmt === 'pdf') exportSetToPrintPdf(_exportTargetSet, { withKey, shuffle, variantCount });
      else await exportSetToDocx(_exportTargetSet, { withKey, shuffle, variantCount });
      closeModal();
    } catch (err) {
      console.error('Export set error:', err);
      showToast('Lỗi xuất file đề: ' + (err.message || err), 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '📥 Xuất file'; }
    }
  });
}

(function initAbsExportModule() {
  wireExportSetModal();
})();