// gantt.js — 專案 Schedule 長條圖
// 先把整張圖排成一組基本圖形(矩形/線/文字),再分別畫成 SVG(畫面)與 PDF(pdf-lib,真正的文字與向量圖形,可在 Acrobat 編輯),
// 兩者版面完全一致。頁面為 A3 橫式,表格依項目數自動放大以佈滿頁面。
(function () {
  const DAY = 86400000;
  const W = 1191, H = 842;          // A3 橫式(pt)
  const FRAME = 18;                 // 外框與紙張邊緣距離
  const PAD = 22;                   // 外框內留白
  const LABEL_W = 215;              // 工作項目欄寬
  const MONTH_H = 24, DATE_H = 22;  // 表頭:月份列、週一日期列
  const PDF_LIB = 'https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js';
  const FONTKIT = 'https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js';
  // 靜態 Noto Sans TC 粗體(OTF):只嵌入用到的字也能正確顯示。
  // (Google Fonts 的可變字型 NotoSansTC[wght].ttf 子集化後會掉字,不可用)
  const FONT_URL = 'https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@main/Sans/SubsetOTF/TC/NotoSansTC-Bold.otf';
  const PALETTE = ['#ED7D31', '#00C9B1', '#4472C4', '#F4C430', '#00B050', '#5B9BD5', '#8E9AAF', '#FF66CC', '#7030A0', '#C00000', '#70AD47', '#FFA000', '#264478'];
  const C = {
    // 文字一律接近黑色(深色才清楚)
    frame: '#374151', border: '#9CA3AF', title: '#000000', sub: '#1F2937', text: '#000000', muted: '#1F2937',
    head: '#E8EDF5', headText: '#000000', zebra: '#F7F9FC', day: '#BCC4D0', week: '#8E98A8', month: '#5F6B7D', row: '#CBD2DC',
  };

  const utc = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null; };
  const iso = (t) => new Date(t).toISOString().slice(0, 10);
  const mondayOf = (t) => t - (((new Date(t).getUTCDay() + 6) % 7) * DAY);
  // 假日出勤:opt.sat / opt.sun 勾選時週六/週日算上班日,否則該天不畫長條、也不計入工期
  const isWork = (t, opt) => { const w = new Date(t).getUTCDay(); return w === 6 ? !!(opt && opt.sat) : w === 0 ? !!(opt && opt.sun) : true; };
  const firstWork = (t, opt) => { while (!isWork(t, opt)) t += DAY; return t; };
  // 結束日 = 從起始日起算第 days 個上班日
  const endOf = (it, opt) => {
    const s = utc(it.start); const d = Math.round(Number(it.days));
    if (s == null || !(d > 0)) return null;
    let t = firstWork(s, opt);
    for (let n = 1; n < d; n++) t = firstWork(t + DAY, opt);
    return t;
  };
  // 起始~結束(含)之間的上班日數
  const workCount = (a, b, opt) => { let n = 0; for (let t = a; t <= b; t += DAY) if (isWork(t, opt)) n++; return n; };
  const ymd = (t) => { const d = new Date(t); return `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}`; };
  // 顏色依工作項目名稱決定(未設定時:預設清單的順序;其他項目依名稱雜湊),各專案一致
  // 只接受 #RRGGBB(Project Schedule.json 可被直接改寫,其他字串一律改用預設色,避免被插入 SVG/HTML)
  const isColor = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
  function colorFor(name, colors) {
    if (colors && isColor(colors[name])) return colors[name];
    const defs = ((window.APP_CONFIG.CHOICE_DEFAULTS || {}).schedItem) || [];
    let i = defs.indexOf(name);
    if (i < 0) { i = 0; for (const ch of String(name)) i = (i * 31 + ch.charCodeAt(0)) >>> 0; }
    return PALETTE[i % PALETTE.length];
  }
  const titleOf = (data) => `${data.title || ''} Project Schedule`.trim();

  // ---------- 版面:產生基本圖形(座標以左上為原點,文字 y 為基線) ----------
  // measure(text, size) 用來估算文字寬度(PDF 用字型實際寬度,SVG 用估算)
  function build(data, colors, measure) {
    const items = (data.items || []).filter((it) => it.name || it.start);
    let s = utc(data.start), e = utc(data.end);
    const starts = items.map((it) => utc(it.start)).filter((x) => x != null);
    const ends = items.map((it) => endOf(it, data)).filter((x) => x != null);
    if (s == null) s = starts.length ? Math.min(...starts) : Date.now();
    if (e == null) e = ends.length ? Math.max(...ends) : s + 27 * DAY;
    if (e < s) e = s;
    const t0 = mondayOf(s);                 // 從起始日所在週的週一
    const t1 = mondayOf(e) + 6 * DAY;       // 到結束日所在週的週日
    const days = Math.round((t1 - t0) / DAY) + 1;

    const out = [];
    const rect = (x, y, w, h, o) => out.push({ t: 'rect', x, y, w, h, ...o });
    const line = (x1, y1, x2, y2, color, w) => out.push({ t: 'line', x1, y1, x2, y2, color, w });
    const text = (x, y, s2, size, o) => out.push({ t: 'text', x, y, s: s2, size, color: C.text, anchor: 'start', ...o });

    // 外框
    rect(FRAME, FRAME, W - FRAME * 2, H - FRAME * 2, { stroke: C.frame, sw: 1.6 });
    const L = FRAME + PAD, R = W - FRAME - PAD;
    // 標題 + 期間
    text(W / 2, FRAME + PAD + 24, titleOf(data), 26, { anchor: 'middle', color: C.title });
    // 期間:長條圖實際的起點(最早的長條)~終點(最晚的長條)
    const barS = items.map((it) => (utc(it.start) == null || endOf(it, data) == null ? null : firstWork(utc(it.start), data))).filter((x) => x != null);
    const rs = barS.length ? Math.min(...barS) : s, re = ends.length ? Math.max(...ends) : e;
    text(W / 2, FRAME + PAD + 46, `${ymd(rs)}  ~  ${ymd(re)}`, 11.5, { anchor: 'middle', color: C.sub });

    // 表格
    const top = FRAME + PAD + 64;
    const bottom = H - FRAME - PAD;
    const chartX = L + LABEL_W, chartW = R - chartX;
    const dayW = chartW / days;
    const rowsTop = top + MONTH_H + DATE_H;
    const n = Math.max(items.length, 1);
    const rowH = Math.min(200, (bottom - rowsTop) / n);  // 佈滿頁面
    const tableBottom = rowsTop + rowH * n;
    const xOf = (t) => chartX + (t - t0) / DAY * dayW;

    // 表頭底色、斑馬紋
    rect(L, top, R - L, MONTH_H + DATE_H, { fill: C.head });
    for (let i = 0; i < n; i++) if (i % 2 === 1) rect(L, rowsTop + i * rowH, R - L, rowH, { fill: C.zebra });
    // 每日細格線
    if (dayW >= 2.4) for (let d = 1; d < days; d++) if (d % 7) line(chartX + d * dayW, rowsTop, chartX + d * dayW, tableBottom, C.day, 0.6);
    // 每週線 + 週一日期(置中對齊週一那一天)
    const weeks = [];
    for (let t = t0; t <= t1; t += 7 * DAY) weeks.push(t);
    const dateSize = Math.max(7, Math.min(9, dayW * 7 * 0.26)); // 日期字較小
    const step = Math.max(1, Math.ceil((measure('12/31', dateSize) + 6) / (dayW * 7)));
    weeks.forEach((t, k) => {
      const x = xOf(t);
      if (k > 0) line(x, rowsTop, x, tableBottom, C.week, 0.7); // 週線只在表身,不進日期列
      if (k % step === 0) {
        const d = new Date(t);
        // 日期置中於週一(每週的起點),週線貫穿日期列
        text(x + dayW / 2, top + MONTH_H + DATE_H / 2 + dateSize * 0.36, `${d.getUTCMonth() + 1}/${d.getUTCDate()}`, dateSize, { anchor: 'middle', color: C.headText });
      }
    });
    // 月份列:依週分組(每週算在它的週一所在的月份),月份線一定落在週一的週線上,
    // 每一格都維持 7 天;月份範圍只是大概
    const groups = [];
    for (const t of weeks) {
      const d = new Date(t);
      const key = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      if (groups.length && groups[groups.length - 1].key === key) groups[groups.length - 1].last = t;
      else groups.push({ key, first: t, last: t });
    }
    groups.forEach((g, i) => {
      const xa = xOf(g.first), xb = xOf(g.last) + 7 * dayW;
      if (i > 0) line(xa, top, xa, tableBottom, C.month, 0.9); // 月份線貫穿月份列、日期列與表身
      const ms = 11;
      if (xb - xa > measure(g.key, ms) + 8) text((xa + xb) / 2, top + MONTH_H / 2 + ms * 0.36, g.key, ms, { anchor: 'middle', color: C.headText });
    });
    line(L, rowsTop, R, rowsTop, C.month, 0.9);
    // 工作項目欄
    text(L + LABEL_W / 2, top + (MONTH_H + DATE_H) / 2 + 13 * 0.36, '工作項目', 13, { anchor: 'middle', color: C.headText });
    const labelSize = Math.max(9, Math.min(16, rowH * 0.36));
    const barH = Math.max(6, Math.min(34, rowH * 0.46));
    items.forEach((it, i) => {
      const y = rowsTop + i * rowH;
      line(L, y + rowH, R, y + rowH, C.row, 0.5);
      // 項目名稱(太長時縮小字)
      let ls = labelSize;
      const name = it.name || '';
      while (ls > 7 && measure(name, ls) > LABEL_W - 24) ls -= 0.5;
      text(L + 12, y + rowH / 2 + ls * 0.36, name, ls, { color: C.text });
      // 長條(圓角)+ 工期
      const a0 = utc(it.start), b = endOf(it, data);
      if (a0 == null || b == null) return;
      const a = firstWork(a0, data);
      if (b < t0 || a > t1) return;
      const segs = [];
      for (let t = Math.max(a, t0); t <= Math.min(b, t1); t += DAY) {
        if (!isWork(t, data)) continue;
        const last = segs[segs.length - 1];
        if (last && last.b === t - DAY) last.b = t; else segs.push({ a: t, b: t });
      }
      if (!segs.length) return;
      for (const g of segs) {
        const sx = xOf(g.a), sw = Math.max(2, xOf(g.b) + dayW - sx);
        rect(sx, y + (rowH - barH) / 2, sw, barH, { fill: colorFor(name, colors), r: Math.min(4, barH / 2, sw / 2) });
      }
      const x0 = xOf(segs[0].a), x1 = xOf(segs[segs.length - 1].b) + dayW;
      const dur = `${Math.round(Number(it.days))}天`;
      const ds = Math.max(8, Math.min(10.5, barH * 0.55));
      const dw = measure(dur, ds);
      const ty = y + rowH / 2 + ds * 0.36;
      if (x1 + 6 + dw <= R - 2) text(x1 + 5, ty, dur, ds, { color: C.muted });
      else if (x0 - 6 - dw >= chartX + 2) text(x0 - 5, ty, dur, ds, { color: C.muted, anchor: 'end' });
    });
    // 表格外框與欄位分隔
    line(chartX, top, chartX, tableBottom, C.month, 0.9);
    rect(L, top, R - L, tableBottom - top, { stroke: C.border, sw: 1 });
    return { items: out, height: H };
  }

  // ---------- SVG ----------
  // SVG 中以字數估算文字寬度(中文 1 字寬、英數約 0.56)
  const estimate = (s, size) => { let w = 0; for (const ch of String(s)) w += ch.charCodeAt(0) > 0x2e80 ? 1 : 0.58; return w * size; };
  function svg(data, colors) {
    const { items } = build(data, colors, estimate);
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="'Noto Sans TC','Microsoft JhengHei','PingFang TC',sans-serif" font-weight="700">`,
      `<rect width="${W}" height="${H}" fill="#fff"/>`];
    // 屬性值一律跳脫(Claude Security F1:顏色等值來自可被改寫的 Project Schedule.json)
    const a = (v) => esc(v == null ? '' : v);
    for (const p of items) {
      if (p.t === 'rect') out.push(`<rect x="${a(p.x)}" y="${a(p.y)}" width="${a(p.w)}" height="${a(p.h)}"${p.r ? ` rx="${a(p.r)}"` : ''} fill="${a(p.fill || 'none')}"${p.stroke ? ` stroke="${a(p.stroke)}" stroke-width="${a(p.sw)}"` : ''}/>`);
      else if (p.t === 'line') out.push(`<line x1="${a(p.x1)}" y1="${a(p.y1)}" x2="${a(p.x2)}" y2="${a(p.y2)}" stroke="${a(p.color)}" stroke-width="${a(p.w)}"/>`);
      else out.push(`<text x="${a(p.x)}" y="${a(p.y)}" font-size="${a(p.size)}" font-weight="700" fill="${a(p.color)}" text-anchor="${a(p.anchor)}">${esc(p.s)}</text>`);
    }
    out.push('</svg>');
    return out.join('');
  }

  // ---------- PDF ----------
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if (document.querySelector(`script[src="${src}"]`)) return resolve();
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error('無法載入 PDF 元件,請確認網路'));
      document.head.appendChild(s);
    });
  }
  // 中文字型約 6MB:第一次下載後存入瀏覽器快取
  let fontPromise = null;
  function loadFont() {
    if (!fontPromise) {
      fontPromise = (async () => {
        let cache = null;
        try { cache = await caches.open('pr-fonts-v3'); } catch { /* 不支援時直接下載 */ }
        const hit = cache && await cache.match(FONT_URL);
        if (hit) return hit.arrayBuffer();
        const r = await fetch(FONT_URL);
        if (!r.ok) throw new Error('無法下載中文字型');
        if (cache) await cache.put(FONT_URL, r.clone()).catch(() => {});
        return r.arrayBuffer();
      })().catch((e) => { fontPromise = null; throw e; });
    }
    return fontPromise;
  }
  // 修正 @pdf-lib/fontkit 1.1.1 的 CFF 子集化錯誤:CID 字型(Noto CJK)的英文與中文在不同的 FD(字型字典),
  // 原程式把每個字都記到「最後新增的 FD」,中英交錯時英文字被配到錯的 FD/副程式而變空白(P、I、T、o…)。
  // 這裡改成依各字實際所屬的 FD 記錄
  function patchCffSubset(fkFont) {
    let P;
    try { P = Object.getPrototypeOf(fkFont.createSubset()); } catch { return; }
    if (!P || typeof P.subsetFontdict !== 'function' || P.__fdFixed) return;
    P.subsetFontdict = function (top) {
      top.FDArray = [];
      top.FDSelect = { version: 0, fds: [] };
      const idx = {}, used = [];
      for (const g of this.glyphs) {
        const fd = this.cff.fdForGlyph(g);
        if (fd == null) continue;
        if (!(fd in idx)) {
          idx[fd] = top.FDArray.length;
          top.FDArray.push(Object.assign({}, this.cff.topDict.FDArray[fd]));
          used.push({});
        }
        top.FDSelect.fds.push(idx[fd]);
        const glyph = this.font.getGlyph(g);
        void glyph.path; // 解析字形,取得用到的副程式
        for (const k in glyph._usedSubrs) used[idx[fd]][k] = true;
      }
      top.FDArray.forEach((d, i) => {
        delete d.FontName;
        if (d.Private && d.Private.Subrs) {
          d.Private = Object.assign({}, d.Private);
          d.Private.Subrs = this.subsetSubrs(d.Private.Subrs, used[i]);
        }
      });
    };
    P.__fdFixed = true;
  }
  function prefetch() { loadFont().catch(() => {}); loadScript(PDF_LIB).catch(() => {}); loadScript(FONTKIT).catch(() => {}); }

  async function pdf(data, colors) {
    await loadScript(PDF_LIB);
    await loadScript(FONTKIT);
    const { PDFDocument, rgb } = window.PDFLib;
    const doc = await PDFDocument.create();
    doc.registerFontkit(window.fontkit);
    // 關閉連字(ff 等),避免字母被合併成一個字;字型名稱每次不同,
    // 避免同時開多個匯出檔時,檢視程式把不同檔案的同名子集字型混用而顯示亂碼
    const font = await doc.embedFont((await loadFont()).slice(0), {
      subset: true, customName: 'NotoSansTC-Bold-' + Date.now().toString(36), features: { liga: false, clig: false, dlig: false },
    });
    patchCffSubset(font.embedder && font.embedder.font);
    const title = titleOf(data);
    doc.setTitle(title);
    doc.setCreator('ATK專案履歷');
    doc.setLanguage('zh-TW');
    const page = doc.addPage([W, H]);
    const Y = (y) => H - y; // 版面座標(上→下) → PDF 座標(下→上)
    const col = (c) => { const m = /^#?([0-9a-f]{6})$/i.exec(c || ''); const v = m ? parseInt(m[1], 16) : 0; return rgb((v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255); };
    const { items } = build(data, colors, (t, size) => font.widthOfTextAtSize(String(t), size));
    for (const p of items) {
      if (p.t === 'rect') {
        if (p.r && p.fill) {
          // 圓角長條:以 SVG 路徑繪製(原點在左上角,y 向下)
          const { w, h, r } = p;
          const path = `M ${r} 0 H ${w - r} Q ${w} 0 ${w} ${r} V ${h - r} Q ${w} ${h} ${w - r} ${h} H ${r} Q 0 ${h} 0 ${h - r} V ${r} Q 0 0 ${r} 0 Z`;
          page.drawSvgPath(path, { x: p.x, y: Y(p.y), color: col(p.fill) });
        } else {
          page.drawRectangle({
            x: p.x, y: Y(p.y + p.h), width: p.w, height: p.h,
            color: p.fill ? col(p.fill) : undefined, borderColor: p.stroke ? col(p.stroke) : undefined, borderWidth: p.stroke ? p.sw : 0,
          });
        }
      } else if (p.t === 'line') {
        page.drawLine({ start: { x: p.x1, y: Y(p.y1) }, end: { x: p.x2, y: Y(p.y2) }, color: col(p.color), thickness: p.w });
      } else {
        const tw = font.widthOfTextAtSize(p.s, p.size);
        const x = p.anchor === 'middle' ? p.x - tw / 2 : p.anchor === 'end' ? p.x - tw : p.x;
        page.drawText(p.s, { x, y: Y(p.y), size: p.size, font, color: col(p.color) });
      }
    }
    return doc.save({ useObjectStreams: false });
  }

  window.Gantt = {
    svg, pdf, prefetch, colorFor, isColor, PALETTE, titleOf,
    endOf: (it, opt) => { const e = endOf(it, opt); return e == null ? '' : iso(e); },
    // 起始~結束日期(yyyy-mm-dd)之間的上班日數
    workDays: (a, b, opt) => { const x = utc(a), y = utc(b); return x == null || y == null || y < x ? 0 : workCount(x, y, opt); },
    // 該日(或之後)的第一個上班日
    nextWork: (d, opt) => { const t = utc(d); return t == null ? '' : iso(firstWork(t, opt)); },
  };
})();
