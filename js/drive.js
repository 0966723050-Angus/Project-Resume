// drive.js
// Google 登入 + 雲端硬碟檔案存取(支援共用雲端硬碟 ATK,所有呼叫都帶 supportsAllDrives=true)
(function () {
  const CFG = window.APP_CONFIG;
  const LS_HINT = 'pr_login_hint';   // 此裝置曾登入的帳號(下次免選帳號)
  const LS_TOKEN = 'pr_token';       // 存取權杖(約 1 小時有效),重新開啟 App 時免再登入
  const LS_RT = 'pr_rt';             // 長效登入憑證(refresh token):未登出就一直有效,過期的存取權杖由 Apps Script 自動換新
  // 長效登入:Google 授權碼由 Apps Script(SHARE_URL)以用戶端密鑰換成 refresh token;CFG.OFFLINE_LOGIN = true 才啟用
  const OFFLINE = () => !!(CFG.OFFLINE_LOGIN && CFG.SHARE_URL);
  const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const FOLDER_MIME = 'application/vnd.google-apps.folder';
  const API = 'https://www.googleapis.com/drive/v3/files';
  const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
  const META_FIELDS = 'id,name,version,modifiedTime,lastModifyingUser(displayName,emailAddress),capabilities(canEdit),webViewLink,parents,driveId,owners(emailAddress),mimeType';

  let tokenClient = null;
  let accessToken = null;
  let tokenExpiry = 0;
  let reauth = null;      // 權杖過期且無法自動更新時,由 App 顯示「繼續」對話框重新取得
  let refreshing = null;

  function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
  function lsSet(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} }

  // 還原上次的權杖(未過期才用)
  try {
    const saved = JSON.parse(lsGet(LS_TOKEN) || 'null');
    if (saved && saved.t && saved.exp > Date.now() + 60000) { accessToken = saved.t; tokenExpiry = saved.exp; }
  } catch {}

  // 手機(含釘釘等 App 內建瀏覽器、加到主畫面的 App):Google 彈出視窗登入完常無法把結果傳回原頁面而卡住,
  // 改用整頁導向登入 → 回到本頁網址並在 # 後面帶回權杖
  const LS_REDIRECT = 'pr_oauth_redirect';
  const IS_MOBILE = /Android|iPhone|iPad|iPod|Mobile|DingTalk/i.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  // 一律用資料夾網址(去掉 index.html;主畫面 App 的 start_url 是 ./index.html),須與 OAuth 用戶端登記的完全相同
  // App 內建瀏覽器(釘釘、LINE、FB…):Google 不允許在這類瀏覽器中登入,需改用 Chrome/Safari 開啟
  const IN_APP = /DingTalk|AliApp|Line\/|FBAN|FBAV|Instagram|MicroMessenger|; wv\)/i.test(navigator.userAgent);
  const IS_ANDROID = /Android/i.test(navigator.userAgent);
  const redirectUri = () => location.origin + location.pathname.replace(/[^/]*$/, '');
  let redirectError = '';
  let ready = Promise.resolve();
  function setToken(t, expiresIn) {
    accessToken = t;
    tokenExpiry = Date.now() + (Number(expiresIn) || 3600) * 1000 - 60000;
    lsSet(LS_TOKEN, JSON.stringify({ t: accessToken, exp: tokenExpiry }));
  }
  // 呼叫 Apps Script 換發權杖(text/plain POST,不需 CORS 預檢)
  async function broker(body) {
    const resp = await fetch(CFG.SHARE_URL, { method: 'POST', body: JSON.stringify(body) });
    const j = await resp.json();
    if (!j.ok) { const e = new Error(j.error || '換發權杖失敗'); e.code = j.error; throw e; }
    return j;
  }
  async function exchangeCode(code, redirect) {
    const j = await broker({ a: 'tok', code, redirect });
    if (j.refresh_token) lsSet(LS_RT, j.refresh_token);
    setToken(j.access_token, j.expires_in);
    return accessToken;
  }
  // 以長效憑證靜默換新存取權杖;憑證失效(被撤銷/過期)時清除,改回一般登入
  let rtBusy = null;
  function refreshSilently() {
    const rt = lsGet(LS_RT);
    if (!rt || !CFG.SHARE_URL) return Promise.resolve(null);
    if (!rtBusy) {
      rtBusy = broker({ a: 'tok', rt }).then((j) => { setToken(j.access_token, j.expires_in); return accessToken; }, (e) => {
        if (/invalid_grant|unauthorized_client|invalid_client/.test(e.code || e.message)) lsSet(LS_RT, null);
        return null;
      }).finally(() => { rtBusy = null; });
    }
    return rtBusy;
  }
  (function handleCodeReturn() {
    const sp = new URLSearchParams(location.search);
    if (!sp.has('code') && !(sp.has('error') && sp.has('state'))) return;
    let saved = null;
    try { saved = JSON.parse(lsGet(LS_REDIRECT) || 'null'); } catch {}
    lsSet(LS_REDIRECT, null);
    const code = sp.get('code'), err = sp.get('error'), ok = saved && sp.get('state') === saved.state;
    history.replaceState(null, '', location.pathname + ((saved && saved.hash) || '#/'));
    if (!ok) { redirectError = '登入驗證失敗,請重新登入'; return; }
    if (err) { redirectError = err === 'access_denied' ? '已取消登入' : '登入失敗:' + err; return; }
    ready = exchangeCode(code, redirectUri()).catch((e) => { redirectError = '登入失敗:' + e.message; });
  })();
  (function handleRedirectReturn() {
    const hs = location.hash.replace(/^#/, '');
    if (!/(^|&)(access_token|error)=/.test(hs)) return;
    const p = new URLSearchParams(hs);
    let saved = null;
    try { saved = JSON.parse(lsGet(LS_REDIRECT) || 'null'); } catch {}
    lsSet(LS_REDIRECT, null);
    if (!saved || p.get('state') !== saved.state) redirectError = '登入驗證失敗,請重新登入';
    else if (p.get('error')) redirectError = p.get('error') === 'access_denied' ? '已取消登入' : '登入失敗:' + p.get('error');
    else {
      accessToken = p.get('access_token');
      tokenExpiry = Date.now() + (Number(p.get('expires_in')) || 3600) * 1000 - 60000;
      lsSet(LS_TOKEN, JSON.stringify({ t: accessToken, exp: tokenExpiry }));
    }
    history.replaceState(null, '', location.pathname + location.search + ((saved && saved.hash) || '#/'));
  })();
  function redirectLogin(prompt) {
    const state = Math.random().toString(36).slice(2) + Date.now().toString(36);
    lsSet(LS_REDIRECT, JSON.stringify({ state, hash: location.hash }));
    const u = new URLSearchParams({
      client_id: CFG.GOOGLE_CLIENT_ID, redirect_uri: redirectUri(), response_type: OFFLINE() ? 'code' : 'token',
      scope: CFG.DRIVE_SCOPE, include_granted_scopes: 'true', state,
    });
    const hint = lsGet(LS_HINT);
    if (hint) u.set('login_hint', hint);
    if (OFFLINE()) { u.set('access_type', 'offline'); u.set('prompt', hint ? 'consent' : 'select_account consent'); } // consent:確保拿到長效憑證
    else if (prompt === undefined && !hint) u.set('prompt', 'select_account');
    location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + u;
    // 頁面即將離開;App 內建瀏覽器(如 Android 釘釘)可能擋下導向而停在原頁,逾時就回報讓 App 提示改用瀏覽器開啟
    return new Promise((_, reject) => setTimeout(() => {
      if (document.visibilityState === 'hidden') return;
      const e = new Error('無法開啟 Google 登入頁');
      e.type = 'redirect_stuck';
      reject(e);
    }, 12000));
  }

  function requestToken(prompt) {
    if (IS_MOBILE) return redirectLogin(prompt);
    if (OFFLINE()) return codePopup();
    return new Promise((resolve, reject) => {
      if (!window.google || !google.accounts || !google.accounts.oauth2) {
        reject(new Error('Google 登入元件尚未載入,請確認網路後重試'));
        return;
      }
      if (!tokenClient) {
        tokenClient = google.accounts.oauth2.initTokenClient({ client_id: CFG.GOOGLE_CLIENT_ID, scope: CFG.DRIVE_SCOPE, callback: () => {} });
      }
      tokenClient.callback = (resp) => {
        if (resp.error) { reject(new Error(resp.error_description || resp.error)); return; }
        accessToken = resp.access_token;
        tokenExpiry = Date.now() + (Number(resp.expires_in) || 3600) * 1000 - 60000;
        lsSet(LS_TOKEN, JSON.stringify({ t: accessToken, exp: tokenExpiry }));
        resolve(accessToken);
      };
      tokenClient.error_callback = (err) => {
        const e = new Error(err && err.type === 'popup_closed' ? '已關閉登入視窗' : err && err.type === 'popup_failed_to_open' ? '登入視窗被瀏覽器擋住' : '登入失敗');
        e.type = err && err.type;
        reject(e);
      };
      const opts = { prompt: prompt ?? '' };
      const hint = lsGet(LS_HINT);
      if (hint) opts.login_hint = hint;
      tokenClient.requestAccessToken(opts);
    });
  }

  // 電腦版長效登入:彈出視窗取得授權碼 → Apps Script 換成權杖與長效憑證
  function codePopup() {
    return new Promise((resolve, reject) => {
      if (!window.google || !google.accounts || !google.accounts.oauth2) {
        reject(new Error('Google 登入元件尚未載入,請確認網路後重試'));
        return;
      }
      const hint = lsGet(LS_HINT);
      const client = google.accounts.oauth2.initCodeClient({
        client_id: CFG.GOOGLE_CLIENT_ID, scope: CFG.DRIVE_SCOPE, ux_mode: 'popup',
        ...(hint ? { login_hint: hint } : { select_account: true }),
        callback: (resp) => {
          if (resp.error) { reject(new Error(resp.error_description || resp.error)); return; }
          exchangeCode(resp.code, 'postmessage').then(resolve, reject);
        },
        error_callback: (err) => {
          const e = new Error(err && err.type === 'popup_closed' ? '已關閉登入視窗' : err && err.type === 'popup_failed_to_open' ? '登入視窗被瀏覽器擋住' : '登入失敗');
          e.type = err && err.type;
          reject(e);
        },
      });
      client.requestCode();
    });
  }

  async function ensureToken() {
    if (accessToken && Date.now() < tokenExpiry) return accessToken;
    if (await refreshSilently()) return accessToken;
    // 已登入過的裝置:在非點擊情境下開不了登入視窗,改由 App 顯示「繼續」鍵(點擊後自動完成,不需再選帳號)
    if (reauth && lsGet(LS_HINT)) return reauth();
    return requestToken(lsGet(LS_HINT) ? '' : undefined);
  }

  // 使用中若權杖快到期,趁使用者點擊時自動更新(Google 視窗會自動關閉),避免操作到一半要重新登入
  function refreshOnGesture() {
    if (lsGet(LS_RT)) { if (accessToken && tokenExpiry - Date.now() < 10 * 60000) refreshSilently(); return; } // 有長效憑證:背景換新
    if (IS_MOBILE) return; // 手機是整頁導向,不能在操作中途自動更新
    if (refreshing || !accessToken || !lsGet(LS_HINT) || tokenExpiry - Date.now() > 10 * 60000) return;
    refreshing = requestToken('').catch(() => {}).finally(() => { refreshing = null; });
  }

  const isSignedIn = () => !!accessToken && Date.now() < tokenExpiry;
  const hasRefresh = () => !!lsGet(LS_RT);
  // 開啟網頁時:權杖過期但有長效憑證 → 靜默換新(不需按任何鍵)
  async function resume() {
    await ready;
    if (isSignedIn()) return true;
    return !!(await refreshSilently());
  }
  const savedAccount = () => lsGet(LS_HINT);
  const setReauth = (fn) => { reauth = fn; };

  async function api(url, opts = {}, retry = true) {
    await ensureToken();
    const resp = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: 'Bearer ' + accessToken } });
    if (resp.status === 401 && retry) {
      accessToken = null;
      tokenExpiry = 0;
      await ensureToken();
      return api(url, opts, false);
    }
    return resp;
  }

  async function apiError(resp, what) {
    let msg = '';
    try { msg = (await resp.json()).error.message; } catch {}
    const e = new Error(`${what}失敗(${resp.status})${msg ? ':' + msg : ''}`);
    e.status = resp.status;
    return e;
  }
  const q = (s) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

  async function listFiles(query, pageSize = 20) {
    const resp = await api(`${API}?supportsAllDrives=true&includeItemsFromAllDrives=true&corpora=allDrives&orderBy=modifiedTime desc&pageSize=${pageSize}` +
      `&fields=${encodeURIComponent('files(' + META_FIELDS + ')')}&q=${encodeURIComponent(query)}`);
    if (!resp.ok) throw await apiError(resp, '搜尋檔案');
    return (await resp.json()).files || [];
  }
  const listFolder = (parentId) => listFiles(`'${q(parentId)}' in parents and trashed = false`, 500);
  // Apps Script 每日備份(「專案履歷備份/yyyy-MM-dd」)的副本與正本同名,且建立時間較新;
  // 依檔名找檔時一律排除這些資料夾裡的檔案,否則會開到備份檔、存到備份檔
  let backupDirs = null;
  async function backupFolderIds() {
    if (backupDirs) return backupDirs;
    const ids = new Set();
    try {
      const roots = await listFiles(`name = '${q(CFG.BACKUP_FOLDER || '專案履歷備份')}' and mimeType = '${FOLDER_MIME}' and trashed = false`);
      roots.forEach((f) => ids.add(f.id));
      if (roots.length) {
        const days = await listFiles(`mimeType = '${FOLDER_MIME}' and (${roots.map((f) => `'${f.id}' in parents`).join(' or ')})`, 200);
        days.forEach((f) => ids.add(f.id));
      }
      backupDirs = ids;
    } catch { /* 查不到就不排除,下次再試 */ }
    return ids;
  }
  // 公司內的檔案:在共用雲端硬碟內,或擁有者都是公司網域帳號。
  // 別人(包含公司外)分享進來的同名檔不算(Claude Security F2/F3/F5:否則可用同名檔取代正本)
  const orgOwned = (f) => {
    if (f.driveId) return true;
    const dom = '@' + String(CFG.ORG_DOMAIN || '').toLowerCase();
    const owners = f.owners || [];
    return CFG.ORG_DOMAIN ? owners.length > 0 && owners.every((o) => String(o.emailAddress || '').toLowerCase().endsWith(dom)) : true;
  };
  // 同名檔案全部列出(新到舊,已排除備份副本與公司外的檔案),供挑出正確的那一份
  async function findAllByName(name) {
    const files = (await listFiles(`name = '${q(name)}' and trashed = false`)).filter(orgOwned);
    if (files.length < 2) return files;
    const skip = await backupFolderIds();
    return files.filter((f) => !(f.parents || []).some((p) => skip.has(p)));
  }
  // 依完整檔名找檔案(最近修改的優先,不含備份副本),找不到回傳 null
  async function findByName(name) {
    return (await findAllByName(name))[0] || null;
  }

  // 在指定資料夾內依檔名找檔(最近修改的優先),找不到回傳 null
  async function findIn(name, parentId) {
    return (await listFiles(`name = '${q(name)}' and '${q(parentId)}' in parents and trashed = false`, 5))[0] || null;
  }
  // 給 Apps Script 驗證身分用(日曆同步、發佈到釘釘):目前的存取權杖
  async function currentToken() {
    await ensureToken();
    return accessToken;
  }

  async function getMeta(fileId) {
    const resp = await api(`${API}/${fileId}?supportsAllDrives=true&fields=${encodeURIComponent(META_FIELDS)}`);
    if (!resp.ok) throw await apiError(resp, '讀取檔案資訊');
    return resp.json();
  }

  async function download(fileId) {
    // 檔案資訊與內容同時請求(原本先後等待,多一次網路往返;每次儲存前的下載也一樣快一次)
    const [meta, resp] = await Promise.all([
      getMeta(fileId),
      api(`${API}/${fileId}?alt=media&supportsAllDrives=true`, { cache: 'no-store' }),
    ]);
    if (!resp.ok) throw await apiError(resp, '下載檔案');
    return { meta, bytes: await resp.arrayBuffer() };
  }

  async function upload(fileId, bytes, mime = XLSX_MIME) {
    const resp = await api(`${UPLOAD}/${fileId}?uploadType=media&supportsAllDrives=true&fields=${encodeURIComponent(META_FIELDS)}`,
      { method: 'PATCH', headers: { 'Content-Type': mime }, body: bytes });
    if (!resp.ok) throw await apiError(resp, '儲存檔案');
    return resp.json();
  }

  // 在資料夾建立新檔案(圖片/附件)
  async function createFile(name, blob, mime, parents) {
    const boundary = 'pr' + Math.random().toString(36).slice(2);
    const head = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify({ name, mimeType: mime, parents }) + `\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`;
    const body = new Blob([head, blob, `\r\n--${boundary}--`]);
    const resp = await api(`${UPLOAD}?uploadType=multipart&supportsAllDrives=true&fields=${encodeURIComponent('id,name,webViewLink,mimeType')}`,
      { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
    if (!resp.ok) throw await apiError(resp, '上傳檔案');
    return resp.json();
  }

  // 找/建立 parent 底下的子資料夾
  async function ensureFolder(name, parentId) {
    const query = encodeURIComponent(`name = '${q(name)}' and mimeType = '${FOLDER_MIME}' and '${parentId}' in parents and trashed = false`);
    const resp = await api(`${API}?supportsAllDrives=true&includeItemsFromAllDrives=true&corpora=allDrives&pageSize=5&fields=files(id)&q=${query}`);
    if (!resp.ok) throw await apiError(resp, '尋找附件資料夾');
    const { files = [] } = await resp.json();
    if (files[0]) return files[0].id;
    const created = await api(`${API}?supportsAllDrives=true&fields=id`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parentId] }),
    });
    if (!created.ok) throw await apiError(created, '建立附件資料夾');
    return (await created.json()).id;
  }

  // 讀取檔案內容(顯示圖片縮圖用)
  async function media(fileId) {
    const resp = await api(`${API}/${fileId}?alt=media&supportsAllDrives=true`);
    if (!resp.ok) throw await apiError(resp, '讀取圖片');
    return resp.blob();
  }

  // 移到垃圾桶(取消編輯時清掉剛上傳但未儲存的檔案;非永久刪除)
  async function trash(fileId) {
    const resp = await api(`${API}/${fileId}?supportsAllDrives=true`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }),
    });
    return resp.ok;
  }

  // 檔案的共用人員(設定頁「編輯免密碼」名單)
  async function permissions(fileId) {
    const resp = await api(`${API}/${fileId}/permissions?supportsAllDrives=true&pageSize=100&fields=${encodeURIComponent('permissions(emailAddress,role,type)')}`);
    if (!resp.ok) throw await apiError(resp, '讀取共用名單');
    return (await resp.json()).permissions || [];
  }

  async function whoAmI() {
    const resp = await api('https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)');
    if (!resp.ok) return null;
    const { user } = await resp.json();
    if (user && user.emailAddress) lsSet(LS_HINT, user.emailAddress);
    return user;
  }

  function signOut() {
    const rt = lsGet(LS_RT);
    if (rt) fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', mode: 'no-cors', body: new URLSearchParams({ token: rt }) }).catch(() => {});
    else if (accessToken && window.google && google.accounts) google.accounts.oauth2.revoke(accessToken, () => {});
    lsSet(LS_RT, null);
    accessToken = null;
    tokenExpiry = 0;
    lsSet(LS_HINT, null);
    lsSet(LS_TOKEN, null);
  }

  const viewLink = (id) => `https://drive.google.com/file/d/${id}/view`;

  window.Drive = { IS_MOBILE, IN_APP, IS_ANDROID, redirectError: () => redirectError, requestToken, isSignedIn, hasRefresh, resume, savedAccount, setReauth, refreshOnGesture, ensureToken, currentToken, findByName, findAllByName, findIn, listFolder, getMeta, download, upload, createFile, ensureFolder, media, trash, permissions, whoAmI, signOut, viewLink };
})();
