// dev.js - 裝置構成表頁面:清單(每個專案一個 xlsx)、匯入、編輯、匯出
// 檔案都放在雲端硬碟「裝置構成表」資料夾,檔名「專案代號 專案名稱.xlsx」
(function () {
  const CFG = window.APP_CONFIG;
  const FOLDER_MIME = 'application/vnd.google-apps.folder';
  const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const $ = (id) => document.getElementById(id);
  let ctx = null;
  let folderId = null;
  let files = [];       // [{ id, code, name }]
  let current = null;   // { file, changes, meta }

  async function folder() {
    if (folderId) return folderId;
    let id = CFG.DEV.FOLDER_ID;
    if (!id) {
      const hit = (await Drive.findAllByName(CFG.DEV.FOLDER_NAME)).find((f) => !f.mimeType || f.mimeType === FOLDER_MIME);
      if (hit) id = hit.id;
    }
    if (!id) {
      // 只讓管理者建立,避免同仁各自建出一個看不到彼此檔案的資料夾
      if (!ctx.isAdmin()) throw new Error(`找不到雲端資料夾「${CFG.DEV.FOLDER_NAME}」,請聯絡管理者共用`);
      id = await Drive.ensureFolder(CFG.DEV.FOLDER_NAME, 'root');
    }
    return (folderId = id);
  }

  async function loadList() {
    const list = await Drive.listFolder(await folder());
    files = [];
    for (const f of list) { // 已依修改時間新到舊:同代號只取最新
      const m = /^([A-Z]{2}-\d{7})\s*(.*)\.xlsx$/i.exec(f.name);
      if (m && !files.some((x) => x.code === m[1])) files.push({ id: f.id, code: m[1], name: m[2] });
    }
    files.sort((a, b) => Store.compareCode(b.code, a.code));
  }

  function renderList() {
    const kw = $('devCode').value.trim().toLowerCase();
    const items = files.filter((f) => !kw || `${f.code} ${f.name}`.toLowerCase().includes(kw));
    const sel = $('devCodeSel');
    sel.innerHTML = '';
    sel.append(ctx.h('option', { value: '' }, '選擇專案…'), ...files.map((f) => ctx.h('option', { value: `${f.code} ${f.name}`.trim() }, `${f.code} ${f.name}`.trim())));
    $('devList').innerHTML = '';
    $('devList').append(...items.map((f) => ctx.h('a', { class: 'card', href: '#/dev/' + encodeURIComponent(f.code) },
      ctx.h('div', { class: 'card-title' }, ctx.h('span', { class: 'code' }, f.code), ' ', f.name))));
    $('devEmpty').hidden = items.length > 0;
  }

  async function showList() {
    ctx.showView('devView', { title: '裝置構成表' });
    ctx.busy('讀取清單…');
    try { await loadList(); renderList(); } catch (e) { ctx.toast(ctx.errMsg(e), 6000); } finally { ctx.busy(''); }
  }

  // ---------- 匯入 ----------
  async function importFile(file) {
    try {
      ctx.busy('匯入中…');
      const bytes = await file.arrayBuffer();
      const sheets = DevStore.parse(bytes);
      if (!sheets.length) throw new Error('這個檔案沒有裝置構成表(第 6 列需為「項次」標題)');
      const code = sheets[0].code.toUpperCase();
      if (!/^[A-Z]{2}-\d{7}$/.test(code)) throw new Error(`B4 的專案代號格式不對:「${code}」`);
      const warns = [];
      const fromName = file.name.slice(0, 10).toUpperCase();
      if (fromName !== code) warns.push(`檔名前 10 碼「${fromName}」與 B4「${code}」不同,以 B4 為準。`);
      if (sheets.some((s) => s.code.toUpperCase() !== code)) warns.push('各工作表的 B4 專案代號不一致。');
      const title = sheets[0].title.replace(/[\\/:*?"<>|]/g, '_');
      await loadList();
      const old = files.find((f) => f.code === code);
      if (old) warns.push(`${code} 已匯入過,新檔會取代網站上的內容(含網站上做過的修改)。`);
      ctx.busy('');
      if (warns.length && !(await ctx.confirmYes('確認匯入', warns.join('\n'), '匯入'))) return;
      ctx.busy('上傳中…');
      const name = `${code} ${title}`.trim() + '.xlsx';
      if (old && old.name === title) await Drive.upload(old.id, bytes); // 同檔更新,雲端保留版本紀錄
      else {
        await Drive.createFile(name, new Blob([bytes], { type: XLSX_MIME }), XLSX_MIME, [await folder()]);
        if (old) await Drive.trash(old.id); // 名稱改了:舊檔移到垃圾桶(可還原)
      }
      await loadList();
      renderList();
      ctx.toast(`已匯入 ${code}(${sheets.length} 張構成表)`);
    } catch (e) { ctx.toast(ctx.errMsg(e), 6000); } finally { ctx.busy(''); }
  }

  // ---------- 編輯 ----------
  async function open(code) {
    ctx.showView('devEditView', { title: code, back: '#/dev' });
    $('devSheets').innerHTML = '';
    current = null;
    ctx.busy('下載資料…');
    try {
      let file = files.find((f) => f.code === code);
      if (!file) { await loadList(); file = files.find((f) => f.code === code); }
      if (!file) throw new Error(`沒有 ${code} 的裝置構成表`);
      const { meta, bytes } = await Drive.download(file.id);
      render(file, meta, DevStore.parse(bytes));
    } catch (e) { ctx.toast(ctx.errMsg(e), 6000); } finally { ctx.busy(''); }
  }

  function render(file, meta, sheets) {
    const editable = !meta.capabilities || meta.capabilities.canEdit !== false;
    current = { file, changes: {} };
    ctx.showView('devEditView', { title: '裝置構成表', sub: `${file.code} ${file.name}`, back: '#/dev', save: editable });
    ctx.setEditing(current.changes);
    const box = $('devSheets');
    box.innerHTML = '';
    for (const s of sheets) {
      const tbody = ctx.h('tbody', {});
      const addRow = (r, v) => tbody.append(ctx.h('tr', {}, DevStore.COLS.map((col, i) => {
        const old = v[col] || '';
        // 期限用日期選單;原本填的不是日期(文字)時保留文字框,避免內容被清掉
        const isDate = col === DevStore.DATE_COL && (old === '' || /^\d{4}-\d{2}-\d{2}$/.test(old));
        const input = ctx.h('input', { type: isDate ? 'date' : 'text', 'aria-label': `${s.headers[i]} 第 ${r - 6} 列`, readonly: !editable });
        input.value = old;
        input.addEventListener('input', () => {
          const cells = current.changes[s.name] || (current.changes[s.name] = {});
          if (input.value === old) delete cells[col + r]; else cells[col + r] = input.value;
          if (!Object.keys(cells).length) delete current.changes[s.name];
          ctx.markDirty();
        });
        return ctx.h('td', { class: 'dc-' + col, 'data-label': s.headers[i] }, input);
      })));
      s.rows.forEach((row) => addRow(row.r, row.v));
      const free = s.free.slice(); // Excel 預先畫好格線的空白列
      const more = ctx.h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { addRow(free.shift(), {}); more.hidden = !free.length; } }, '＋ 新增列');
      more.hidden = !editable || !free.length;
      box.append(ctx.h('div', { class: 'dev-sheet' },
        ctx.h('div', { class: 'dev-head' },
          sheets.length > 1 ? ctx.h('span', { class: 'chip' }, s.name) : null,
          ctx.h('span', {}, '專案代號 ', ctx.h('b', {}, s.code)),
          ctx.h('span', {}, '專案名稱 ', ctx.h('b', {}, s.title)),
          ctx.h('span', {}, '數量 ', ctx.h('b', {}, s.qty))),
        ctx.h('div', { class: 'dev-scroll' }, ctx.h('table', { class: 'dev-table' },
          ctx.h('thead', {}, ctx.h('tr', {}, s.headers.map((t, i) => ctx.h('th', { class: 'dc-' + DevStore.COLS[i] }, t)))),
          tbody)),
        more));
    }
  }

  // 下載最新檔、只套用這次改過的儲存格再存回
  async function save() {
    if (!current) return false;
    if (!ctx.isDirty()) { ctx.toast('沒有修改'); return true; }
    ctx.busy('儲存中…');
    try {
      const { bytes } = await Drive.download(current.file.id);
      const out = DevStore.apply(bytes, current.changes);
      const meta = await Drive.upload(current.file.id, out);
      render(current.file, meta, DevStore.parse(out));
      ctx.toast('已儲存');
      return true;
    } catch (e) { ctx.toast(ctx.errMsg(e), 6000); return false; } finally { ctx.busy(''); }
  }

  // 匯出:最新檔 + 畫面上尚未儲存的修改
  async function exportFile() {
    if (!current) return;
    ctx.busy('匯出中…');
    try {
      const { bytes } = await Drive.download(current.file.id);
      const out = ctx.isDirty() ? DevStore.apply(bytes, current.changes) : bytes;
      const name = `${current.file.code} ${current.file.name}-${ctx.todayISO()}.xlsx`;
      const a = ctx.h('a', { href: URL.createObjectURL(new Blob([out], { type: XLSX_MIME })), download: name });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch (e) { ctx.toast(ctx.errMsg(e), 6000); } finally { ctx.busy(''); }
  }

  function init(c) {
    ctx = c;
    $('devImport').onclick = () => $('devFile').click();
    $('devFile').onchange = () => { const f = $('devFile').files[0]; $('devFile').value = ''; if (f) importFile(f); };
    $('devCode').oninput = renderList;
    $('devCodeSel').onchange = () => { $('devCode').value = $('devCodeSel').value; $('devCodeSel').value = ''; renderList(); };
    $('devClear').onclick = () => { $('devCode').value = ''; renderList(); };
    $('devExport').onclick = exportFile;
  }

  window.Dev = { init, showList, open, save };
})();
