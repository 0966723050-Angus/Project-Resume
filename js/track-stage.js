// track-stage.js - 追蹤事項暫存(存在 Project Resume.xlsx 的「追蹤暫存」工作表,一列一則)
// 一般同仁在追蹤/殘件頁修改追蹤事項時先存到這裡;管理者按「儲存」後才回存到 Project Management.xlsx
// 欄位:時間 | 暫存人 | 專案代號 | 列 | 序號 | 原內容(JSON) | 新內容(JSON)
(function () {
  const SHEET = '追蹤暫存';
  const FIELDS = [
    { key: 'time', label: '時間' },
    { key: 'by', label: '暫存人' },
    { key: 'code', label: '專案代號' },
    { key: 'row', label: '列' },
    { key: 'ti', label: '序號' },
    { key: 'base', label: '原內容' },
    { key: 'data', label: '新內容' },
  ];
  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const COLS = 'ABCDEFG';
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const cell = (ref, text) => (text !== '' && text != null ? `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>` : '');
  const parse = (s) => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };

  function read(book) {
    const g = WorkIO.grid(book, SHEET);
    if (!g) return [];
    const out = [];
    for (let r = 2; r <= g.lastRow; r++) {
      const p = {};
      FIELDS.forEach((f, i) => { p[f.key] = String(g.get(COLS[i] + r) ?? '').trim(); });
      if (!p.row || !p.data) continue;
      out.push({ time: p.time, by: p.by, code: p.code, row: Number(p.row), ti: Number(p.ti), base: parse(p.base), data: parse(p.data) });
    }
    return out;
  }

  // 整張重寫(不存在時新增)
  function write(book, list) {
    const head = `<row r="1">${FIELDS.map((f, i) => cell(COLS[i] + 1, f.label)).join('')}</row>`;
    const val = (e, k) => (k === 'base' || k === 'data' ? JSON.stringify(e[k] || {}) : e[k] ?? '');
    const body = list.map((e, i) => `<row r="${i + 2}">${FIELDS.map((f, j) => cell(COLS[j] + (i + 2), String(val(e, f.key)))).join('')}</row>`).join('');
    const cols = [18, 12, 14, 6, 6, 40, 40].map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="${NS}">` +
      `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
      `<sheetFormatPr defaultRowHeight="20"/><cols>${cols}</cols><sheetData>${head}${body}</sheetData></worksheet>`;
    const isNew = !book.sheets[SHEET];
    book.files[WorkIO.ensureSheetPath(book.files, SHEET)] = new TextEncoder().encode(xml);
    // 新增工作表時改了 workbook.xml 等檔案:清掉 Book 的解析快取,同次寫入的履歷才不會蓋回舊版
    if (isNew) for (const p of ['xl/workbook.xml', 'xl/_rels/workbook.xml.rels', '[Content_Types].xml']) { delete book.docs[p]; book.touched.delete(p); }
  }

  window.TrackStage = { read, write };
})();
