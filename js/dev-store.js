// dev-store.js - 裝置構成表 Excel 的讀取與逐格寫入(版面、圖片、隱藏工作表原樣保留)
// 版面:B4 專案代號、D4 專案名稱、G4 數量;第 6 列標題;第 7 列起 A~M 資料。A6 = 項次 的工作表才算一張構成表
(function () {
  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const COLS = 'ABCDEFGHIJKLM'.split('');
  const DATE_COL = 'H';                  // 期限
  const NUM_COLS = ['A', 'F', 'G'];      // 項次、數量、出圖順序

  const els = (el, name) => Array.from(el.childNodes).filter((n) => n.nodeType === 1 && n.localName === name);
  const colNo = (ref) => { let n = 0; for (const ch of /^[A-Z]+/.exec(ref)[0]) n = n * 26 + ch.charCodeAt(0) - 64; return n; };

  function parse(bytes) {
    const book = new Store.Book(bytes);
    const sheets = [];
    for (const name of Object.keys(book.sheets)) {
      const grid = new Map(); // 列號 → { 欄: 值 }
      for (const row of book.rowsOf(name).rows) {
        const v = {};
        for (const c of row.cells.values()) v[c.getAttribute('r').replace(/\d+$/, '')] = book.cellValue(c);
        grid.set(row.r, v);
      }
      const at = (r, c) => (grid.get(r) || {})[c] ?? '';
      if (String(at(6, 'A')).trim() !== '項次') continue;
      const rows = [], free = [];
      for (const [r, v] of [...grid].sort((a, b) => a[0] - b[0])) {
        if (r < 7) continue;
        const vals = {};
        for (const c of COLS) {
          const x = v[c] ?? '';
          vals[c] = c === DATE_COL && x !== '' ? Store.normDT(x, false) : String(x);
        }
        if (COLS.some((c) => vals[c] !== '')) rows.push({ r, v: vals }); else free.push(r);
      }
      sheets.push({
        name, rows, free,
        code: String(at(4, 'B')).trim(), title: String(at(4, 'D')).trim(), qty: String(at(4, 'G')),
        headers: COLS.map((c) => String(at(6, c))),
      });
    }
    return sheets;
  }

  // changes:{ 工作表名: { 'H7': '2026-12-31', … } };只改這些儲存格,保留原儲存格樣式
  function apply(bytes, changes) {
    const book = new Store.Book(bytes);
    for (const [name, cells] of Object.entries(changes)) {
      const { doc, rows } = book.rowsOf(name);
      for (const [ref, value] of Object.entries(cells)) {
        const col = ref.replace(/\d+$/, ''), r = +ref.slice(col.length);
        const row = rows.find((x) => x.r === r);
        if (!row) throw new Error(`工作表「${name}」找不到第 ${r} 列`);
        let c = els(row.el, 'c').find((x) => x.getAttribute('r') === ref);
        if (!c) {
          c = doc.createElementNS(NS, 'c');
          c.setAttribute('r', ref);
          row.el.insertBefore(c, els(row.el, 'c').find((x) => colNo(x.getAttribute('r')) > colNo(ref)) || null);
        }
        while (c.firstChild) c.removeChild(c.firstChild);
        c.removeAttribute('t');
        const text = String(value ?? '');
        if (text === '') continue;
        const serial = col === DATE_COL && /^\d{4}-\d{2}-\d{2}$/.test(text) ? Store.dtToSerial(text) : null;
        const num = serial ?? (NUM_COLS.includes(col) && /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : null);
        const node = (tag, t) => { const e = doc.createElementNS(NS, tag); if (t != null) e.textContent = t; return e; };
        if (serial != null) {
          c.setAttribute('s', book.fmtStyle(c.getAttribute('s'), 'yyyy/m/d'));
          book.ensureWidth(doc, colNo(ref), 11.5); // 原欄寬放不下日期會顯示 ####
        }
        if (num != null) c.appendChild(node('v', String(num)));
        else {
          c.setAttribute('t', 'inlineStr');
          const is = node('is'), t = node('t', text);
          t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
          is.appendChild(t);
          c.appendChild(is);
        }
      }
      book.touched.add(book.sheets[name].path);
    }
    return book.toBytes();
  }

  window.DevStore = { parse, apply, COLS, DATE_COL };
})();
