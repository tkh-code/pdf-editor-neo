// ===== アカウント（Google アカウントでログインし、ノートを本人の Google ドライブに保存する）=====
// ・この端末の IndexedDB はそのまま使い（すぐ開ける控え）、変わったデータをドライブの「very goodnote neo」フォルダへ送る
// ・ドライブ側で増えた・変わった・消えたデータは、この端末にも取り込む（別の端末で書いたノートも一覧に出る）
// ・データ 1 件（doc:/meta:/file:/audio:/folders）＝ドライブのファイル 1 つ
//   - 書き込みごとの PDF（out:）だけ「very goodnote neo」フォルダに「ノート名.pdf」で置く（キーは appProperties.vgnk）
//     v1.0.57 までは元の PDF（file:）をフォルダに置いていた → 書き込みが見えないので、out: ができたノートから元の PDF を隠し場所へ移す
//   - 書き込み・一覧用・録音・画像などはアプリ専用の隠し場所（appDataFolder、ファイル名＝キー）に置き、ドライブの画面には出さない
//   - v1.0.43 でフォルダにキー名のまま置いたファイルは、取り込んでから新しい置き方で送り直し、ごみ箱へ移す
// ・権限は drive.file（このアプリが作ったファイルだけ読み書きできる。ほかのドライブのファイルは見えない）
// ・ログインの有効期限は約 1 時間。切れたら一覧や上段の「再接続」を押すとつなぎ直す（その間の変更は端末に貯めて後で送る）
(() => {
'use strict';
const X = window.NBX; if (!X) return;
const {IDB, AS, LIB} = X;

// Google Cloud で作った OAuth クライアント ID（README「アカウント（Google ドライブ保存）の準備」）
const CLIENT_ID = '1081100500842-jau5lt8i3b9ur15l1e01opo39l1bs0lk.apps.googleusercontent.com';
const SCOPE = 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.appdata openid email';
const FOLDER = 'very goodnote neo';
const AP = 'neo~';   // neo：元の very goodnote neo と同じ Google のアプリ（隠し場所も同じ）なので、隠し場所のファイル名に付けて分ける
const DRV = 'https://www.googleapis.com/drive/v3/', UP = 'https://www.googleapis.com/upload/drive/v3/files';
const SYNC_RE = /^(doc|meta|file|audio|out):|^folders$/;

const lg = k => { try { return localStorage.getItem('cloud.' + k); } catch(e){ return null; } };
const ls = (k, v) => { try { v == null ? localStorage.removeItem('cloud.' + k) : localStorage.setItem('cloud.' + k, v); } catch(e){} };
const jg = (k, d) => { try { const v = JSON.parse(lg(k)); return v == null ? d : v; } catch(e){ return d; } };
const clientId = () => lg('clientId') || CLIENT_ID;
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
const toast = m => (window.toast ? window.toast(m) : console.log(m));

const tok0 = jg('tok', null);
const C = {
  email: lg('email') || '',
  token: tok0 && tok0.exp > Date.now() + 60000 ? tok0.t : '', exp: tok0 ? tok0.exp : 0,
  folder: lg('folder') || '',
  remote: jg('remote', {}),             // キー → {id, v}：ドライブのファイルと、最後に合わせた版
  pending: new Set(jg('pending', [])),  // ドライブへまだ送っていないキー
  dels: new Set(jg('dels', [])),        // ドライブでも消すキー
  oldTrash: jg('oldTrash', []),         // 送り直しが済んだら、ごみ箱へ移す旧い置き方のファイル ID
  rename: true,                         // PDF のファイル名をノート名に合わせ直す
  state: 'off', err: '', at: +lg('at') || 0, n: 0, total: 0,
  scopeBad: lg('scopeBad') === '1',     // 隠し場所（appDataFolder）の許可が足りない（v1.0.43・44 のログインのまま、または許可の画面でチェックを外した）
};
const saveQ = () => { ls('oldTrash', JSON.stringify(C.oldTrash)); ls('remote', JSON.stringify(C.remote)); ls('pending', JSON.stringify([...C.pending])); ls('dels', JSON.stringify([...C.dels])); };
const tokOK = () => C.token && C.exp > Date.now() + 30000;
const on = () => !!C.email;

// ---- IndexedDB の書き込みを見張る（ここで変わったキーを送る列に入れる）----
const raw = {put:IDB.put, del:IDB.del, get:IDB.get, keys:IDB.keys};
// 中身が前にドライブと合わせたときと同じなら送らない（開き直し・一覧へ戻るときの保存し直しなど）
const SIG = new Map();
// 保存した時刻・表示位置や、開くたびに変わるファイルの番号（src）は比べない
function sigOf(k, v){
  if (v instanceof Blob) return 'b' + v.size + v.type;
  if (String(k).startsWith('doc:') && v && typeof v.state === 'string'){
    let st = v.state;
    for (const f of v.files || []) st = st.split('"src":' + JSON.stringify(f.src)).join('"src":' + JSON.stringify(f.key + '#' + (f.k || 0)));
    v = {st, n:v.fileName, d:v.dirty, f:(v.files || []).map(f => f.key + '#' + (f.k || 0) + f.name), im:(v.imgs || []).length};
  }
  let s; try { s = JSON.stringify(v, (kk, x) => x instanceof Blob ? 'b' + x.size + x.type : kk === 'savedAt' ? undefined : x); } catch(e){ return Math.random() + ''; }
  let h = 2166136261; for (let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return s.length + ':' + (h >>> 0);
}
// v1.0.75：保存のたびにドライブへ送る・中身を比べるのをやめた（書いている間の負担になる）。送る列に入れるだけにして、
// 「ドライブへ送る」を押したときと一覧へ戻ったときにまとめて送る。中身が前に送ったものと同じかは送る直前に比べる
IDB.put = async (k, v) => {
  const r = await raw.put(k, v);
  if (on() && SYNC_RE.test(k)){
    const was = C.pending.has(k);
    C.dels.delete(k); C.pending.add(k); if (!was){ saveQ(); paintLbl(); } if (k.startsWith('meta:') || k.startsWith('file:') || k.startsWith('out:')) NAMES = null;
    if (!docOpen() && C.email && tokOK()) kick(1500, true);   // 一覧での名前変更・フォルダ移動などは、書いていないのですぐ送る（ドライブの PDF 名も合わせる）
  }
  return r;
};
IDB.del = async k => { const r = await raw.del(k); if (on() && SYNC_RE.test(k)){ C.pending.delete(k); if (C.remote[k]) C.dels.add(k); saveQ(); paintLbl(); if (!docOpen() && C.email && tokOK()) kick(1500, true); } return r; };

// ---- Google のログイン（GIS のトークン）----
let tc = null, tokWait = null, gisP = null;
function loadGIS(){
  if (!clientId()) return Promise.reject(new Error('noid'));
  return gisP || (gisP = new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = () => {
      tc = google.accounts.oauth2.initTokenClient({client_id:clientId(), scope:SCOPE,
        callback: r => { const w = tokWait; tokWait = null; if (!w) return; r && r.access_token ? w.res(r) : w.rej(new Error((r && r.error) || 'ログインできませんでした')); },
        error_callback: e => { const w = tokWait; tokWait = null; if (w) w.rej(new Error(e && e.type === 'popup_closed' ? 'closed' : (e && e.type) || 'popup')); }});
      res();
    };
    s.onerror = () => { gisP = null; rej(new Error('Google のログイン画面を読み込めません（ネットにつながっているか確かめてください）')); };
    document.head.appendChild(s);
  }));
}
// ボタンを押したその場で呼ぶ（Safari は押した直後でないとログインの窓を開けない）
function askToken(select){
  if (!tc){ loadGIS().catch(() => {}); return Promise.reject(new Error(clientId() ? '準備中です。もう一度押してください' : 'noid')); }
  return new Promise((res, rej) => {
    tokWait = {res, rej};
    tc.requestAccessToken({prompt: select ? 'select_account' : C.scopeBad ? 'consent' : '', login_hint: select ? undefined : (C.email || undefined)});
  }).then(r => {
    // 許可の画面で項目のチェックを外すと、隠し場所に書けないトークンが来る → 送れないまま止まるので、はっきり知らせる
    const oa = window.google && google.accounts && google.accounts.oauth2;
    if (oa && oa.hasGrantedAllScopes && !oa.hasGrantedAllScopes(r, ...SCOPE.split(' ').filter(x => /drive/.test(x)))){ C.scopeBad = true; ls('scopeBad', '1'); throw new Error('scope'); }
    C.scopeBad = false; ls('scopeBad', null);
    C.token = r.access_token; C.exp = Date.now() + (+r.expires_in || 3600) * 1000; ls('tok', JSON.stringify({t:C.token, exp:C.exp})); return r; });
}
async function login(select){
  try {
    await askToken(select);
    const u = await (await fetch('https://openidconnect.googleapis.com/v1/userinfo', {headers:{Authorization:'Bearer ' + C.token}})).json();
    const email = String(u.email || '').toLowerCase(); if (!email) throw new Error('メールアドレスを読めませんでした');
    if (email !== C.email){
      // 別のアカウントに切り替え：ドライブ側の記録をやり直す（この端末のノートはそのアカウントにも保存される）
      C.remote = {}; C.pending = new Set(); C.dels = new Set(); C.folder = ''; ls('folder', null); saveQ();
      C.email = email; ls('email', email);
    }
    setState('sync'); toast(email + ' でログインしました'); kick(0, true);
  } catch(e){ fail(e); }
}
async function reconnect(){ try { await askToken(false); setState('sync'); kick(0, true); } catch(e){ fail(e); } }
function logout(){
  if (!confirm(C.email + ' からログアウトしますか？\nこの端末のノートは残ります。ドライブのノートも消えません。')) return;
  try { if (C.token && window.google) google.accounts.oauth2.revoke(C.token, () => {}); } catch(e){}
  C.email = ''; C.token = ''; C.exp = 0; C.folder = ''; C.remote = {}; C.pending = new Set(); C.dels = new Set();
  ['email', 'tok', 'folder', 'at'].forEach(k => ls(k, null)); saveQ(); setState('off'); LIB.renderLib();
}
function fail(e){
  const m = String(e && e.message || e);
  if (m === 'closed') return setState(tokOK() ? 'ok' : C.email ? 'need' : 'off');
  if (m === 'scope'){ setState(C.email ? 'need' : 'off'); alert('Google の許可の画面で、表示された項目すべてにチェックを入れてください。\n（「Google ドライブのファイル」と「アプリの設定データ」の両方が要ります。片方だけだとドライブに保存できません）\n\n「再接続」を押すと、許可の画面をもう一度出します。'); return; }
  if (m === 'noid'){ alert('ログインの準備（Google Cloud の設定）がまだです。README の「アカウント（Google ドライブ保存）の準備」を行ってください。'); return; }
  C.err = m; setState(C.email ? (tokOK() ? 'err' : 'need') : 'off'); if (m !== 'auth') toast('ログイン・保存できませんでした: ' + m);
}

// ---- ドライブ API ----
async function api(url, opt = {}){
  if (!tokOK()) throw new Error('auth');
  const r = await fetch(url.startsWith('http') ? url : DRV + url, {...opt, headers:{...(opt.headers || {}), Authorization:'Bearer ' + C.token}});
  if (r.status === 401){ C.token = ''; C.exp = 0; ls('tok', null); throw new Error('auth'); }
  if (!r.ok){ const t = await r.text().catch(() => '');
    if (r.status === 403 && /insufficient|SCOPE/i.test(t)){ C.token = ''; C.exp = 0; ls('tok', null); if (!C.scopeBad) toast('ドライブに保存する許可が足りません。上段の「再接続」を押して、許可の画面で項目すべてにチェックを入れてください'); C.scopeBad = true; ls('scopeBad', '1'); throw new Error('auth'); }   // 前の版のログイン（隠し場所の権限なし）
    const e = new Error('ドライブ ' + r.status + ' ' + t.slice(0, 160)); e.status = r.status; throw e; }
  return r;
}
const qs = o => Object.entries(o).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
async function ensureFolder(){
  if (C.folder) return C.folder;
  const q = `mimeType='application/vnd.google-apps.folder' and name='${FOLDER}' and trashed=false and appProperties has { key='vgn' and value='neoroot' }`;
  const j = await (await api('files?' + qs({q, fields:'files(id)', spaces:'drive'}))).json();
  let id = j.files && j.files[0] && j.files[0].id;
  if (!id){
    const r = await api('files?fields=id', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({name:FOLDER, mimeType:'application/vnd.google-apps.folder', appProperties:{vgn:'neoroot'}})});
    id = (await r.json()).id;
  }
  C.folder = id; ls('folder', id); return id;
}
async function listIn(q, space){
  const out = []; let pt = '';
  do {
    const p = {q, fields:'nextPageToken,files(id,name,version,mimeType,appProperties)', pageSize:1000, spaces:space}; if (pt) p.pageToken = pt;
    const j = await (await api('files?' + qs(p))).json();
    out.push(...(j.files || [])); pt = j.nextPageToken;
  } while (pt);
  return out;
}
async function listRemote(){
  const rem = {}, old = {}, legacy = {};
  const add = (o, k, f, sp) => { if (!o[k] || +f.version > +o[k].v) o[k] = {id:f.id, v:String(f.version), type:f.mimeType, name:f.name, sp}; };
  for (const f of await listIn(`'appDataFolder' in parents and trashed=false`, 'appDataFolder')) if (f.name.startsWith(AP) && SYNC_RE.test(f.name.slice(AP.length))) add(rem, f.name.slice(AP.length), f, 'app');
  for (const f of await listIn(`'${C.folder}' in parents and trashed=false`, 'drive')){
    const k = f.appProperties && f.appProperties.vgnk;
    if (k && k.startsWith('file:')) add(legacy, k, f, 'pdf');   // 前の版でフォルダに置いた元の PDF
    else if (k && SYNC_RE.test(k)) add(rem, k, f, 'pdf');
    else if (SYNC_RE.test(f.name) && f.appProperties && f.appProperties.vgn) add(old, f.name, f, 'old');
  }
  for (const [k, f] of Object.entries(legacy)) if (!rem[k]) rem[k] = f;   // 隠し場所にまだ無ければ、フォルダのものを使う
  return {rem, old, legacy};
}
// PDF のファイル名：ノート名.pdf（1 冊に PDF が複数あれば 2 つ目から「 (2)」）
const isPdf = (k, v) => k.startsWith('out:') && v instanceof Blob && /pdf/i.test(v.type || '');
const clean = t => String(t || '無題').replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 120) || '無題';
let NAMES = null;
async function pdfNames(){
  if (NAMES) return NAMES;
  const mp = new Map(), metas = [], used = new Map();
  for (const k of await raw.keys()) if (String(k).startsWith('meta:')){ const m = await raw.get(k); if (m && m.id) metas.push(m); }
  metas.sort((a, b) => (a.created || 0) - (b.created || 0));
  for (const m of metas){   // 同じ名前のノートが複数あれば 2 つ目から「 (2)」
    const b = clean(m.title || m.fileName), n = (used.get(b) || 0) + 1; used.set(b, n);
    mp.set('out:' + m.id, b + (n > 1 ? ' (' + n + ')' : '') + '.pdf');
  }
  return (NAMES = mp);
}
// v1.0.76：名前を変えた直後の 1 回だけでなく、送るたびにドライブの今の名前と比べて合わせる（途中で失敗しても次の回に直る）
async function fixNames(){
  if (C.rename){ C.rename = false; NAMES = null; }
  const mp = await pdfNames();
  for (const [k, r] of Object.entries(C.remote)){
    if (r.sp !== 'pdf' || !mp.has(k) || r.name === mp.get(k) || C.pending.has(k)) continue;
    const j = await (await api('files/' + r.id + '?fields=id,version,name', {method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify({name:mp.get(k)})})).json();
    C.remote[k] = {...r, name:j.name || mp.get(k), v:String(j.version)}; saveQ();
  }
}
// 値 ⇔ ドライブのファイル。オブジェクトは JSON（中の Blob は base64 にして入れる）、Blob はそのまま
const b2b64 = b => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || ''); fr.onerror = () => rej(fr.error); fr.readAsDataURL(b); });
function b642blob(d, t){ const s = atob(d), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new Blob([u], {type:t || ''}); }
async function encode(v){
  if (v instanceof Blob) return {body:v, type:v.type || 'application/octet-stream'};
  const list = [], find = o => { if (o instanceof Blob){ if (!list.includes(o)) list.push(o); return; } if (o && typeof o === 'object') for (const x of Object.values(o)) find(x); };
  find(v);
  const blobs = []; for (const b of list) blobs.push({t:b.type, d:await b2b64(b)});
  const txt = JSON.stringify({vgn:1, blobs, v}, (k, x) => x instanceof Blob ? {__blob:list.indexOf(x)} : x);
  return {body:new Blob([txt], {type:'application/json'}), type:'application/json'};
}
async function decode(res, k, r){
  if (/^(file|audio|out):/.test(k)) return new Blob([await res.arrayBuffer()], {type:r.type || res.headers.get('content-type') || ''});
  const o = JSON.parse(await res.text());
  if (!o || o.vgn !== 1) return o;
  const bl = (o.blobs || []).map(b => b642blob(b.d, b.t));
  const rev = x => { if (x && typeof x === 'object'){ if (typeof x.__blob === 'number' && Object.keys(x).length === 1) return bl[x.__blob]; for (const kk of Object.keys(x)) x[kk] = rev(x[kk]); } return x; };
  return rev(o.v);
}
async function upload(k){
  const v = await raw.get(k);
  if (v === undefined) return;
  if (C.remote[k] && SIG.has(k) && SIG.get(k) === sigOf(k, v)) return;   // 前に送った中身と同じ
  const {body, type} = await encode(v), r = C.remote[k], pdf = isPdf(k, v);
  const nm = pdf ? ((await pdfNames()).get(k) || '無題.pdf') : k;
  const meta = r ? (pdf && r.name !== nm ? {name:nm} : {})
    : pdf ? {name:nm, parents:[C.folder], mimeType:type, appProperties:{vgn:'1', vgnk:k}}
    : {name:AP + k, parents:['appDataFolder'], mimeType:type, appProperties:{vgn:'1'}};
  let res;
  if (body.size < 4.5e6){
    const bd = 'vgn' + Math.random().toString(36).slice(2);
    const mp = new Blob([`--${bd}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${bd}\r\nContent-Type: ${type}\r\n\r\n`, body, `\r\n--${bd}--`]);
    res = await api(UP + (r ? '/' + r.id : '') + '?uploadType=multipart&fields=id,version', {method:r ? 'PATCH' : 'POST', headers:{'Content-Type':'multipart/related; boundary=' + bd}, body:mp});
  } else {
    const init = await api(UP + (r ? '/' + r.id : '') + '?uploadType=resumable&fields=id,version', {method:r ? 'PATCH' : 'POST', headers:{'Content-Type':'application/json; charset=UTF-8', 'X-Upload-Content-Type':type}, body:JSON.stringify(meta)});
    const loc = init.headers.get('Location'); if (!loc) throw new Error('大きなファイルを送れませんでした');
    res = await api(loc, {method:'PUT', headers:{'Content-Type':type}, body});
  }
  const j = await res.json(); C.remote[k] = {id:j.id, v:String(j.version), type, name:nm, sp:pdf ? 'pdf' : 'app'}; SIG.set(k, sigOf(k, v));
  if (k.startsWith('meta:')) C.rename = true;
}

// ---- 合わせる（取り込み → 送る → 消す）----
let timer = 0, running = null, again = false, runAt = 0;
function kick(ms = 4000, now){
  if (!on()) return;
  if (now){ clearTimeout(timer); timer = 0; }
  if (timer) return;
  timer = setTimeout(() => { timer = 0; run(); }, ms);
}
function busyNow(){ const NB = X.NB || {}; return !!(NB.stroke || NB.pinch || NB.pan || document.querySelector('#pages [contenteditable=true]')); }   // 書いている・文字を入力している途中
async function run(){ const D = window.NBDBG; if (!D) return run0(); const t0 = performance.now(); try { return await run0(); } finally { D.time('drive', performance.now() - t0); } }
async function run0(){
  if (running && Date.now() - runAt < 180000){ again = true; return running; }   // 3 分たっても終わらない回は見捨てて、新しく始める
  runAt = Date.now();
  const me = running = (async () => {
    if (!on()) return;
    if (!tokOK()){ setState('need'); return; }
    setState('sync');
    try {
      await ensureFolder();
      let L;
      try { L = await listRemote(); }
      catch(e){ if (e.status === 404){ C.folder = ''; ls('folder', null); await ensureFolder(); L = await listRemote(); } else throw e; }
      const rem = L.rem;
      // 開いているデータのまだ保存していない変更を先に保存する（送る列に入るので、ドライブの古い中身で開き直さない）
      // 保存が返ってこない（iPad で縮小画像づくりが止まるなど）ときも 3 秒で先へ進む。止まると送る処理がずっと動かなくなる
      if (AS.docId && LIB.autosave) await Promise.race([LIB.autosave().catch(() => {}), new Promise(r => setTimeout(r, 3000))]);
      const changed = await pull({...L.old, ...rem});
      // 旧い置き方（v1.0.43：フォルダにキー名で見えていた）→ 取り込んだので新しい置き方で送り直し、送り終えたらごみ箱へ
      for (const [k, o] of Object.entries(L.old)){
        if (!C.oldTrash.includes(o.id)) C.oldTrash.push(o.id);
        if (C.remote[k] && C.remote[k].id === o.id) delete C.remote[k];
      }
      for (const k of Object.keys(C.remote)) if (!C.remote[k].sp && !rem[k]) delete C.remote[k];
      // 前の版でフォルダに置いた元の PDF：書き込みごとの PDF（out:）がこの端末にあるノートから、隠し場所へ送り直してフォルダからはごみ箱へ
      { const own = new Map(); for (const k of await raw.keys()) if (String(k).startsWith('meta:')){ const m = await raw.get(k); for (const fk of (m && m.fileKeys) || []) own.set(fk, m.id); }
        for (const [k, f] of Object.entries(L.legacy || {})){
          if (rem[k] && rem[k].id !== f.id){ if (!C.oldTrash.includes(f.id)) C.oldTrash.push(f.id); continue; }   // 隠し場所に送り済み
          const id = own.get(k); if (!id || !(await raw.get('out:' + id)) || !(await raw.get(k))) continue;
          if (!C.oldTrash.includes(f.id)) C.oldTrash.push(f.id);
          delete C.remote[k]; delete rem[k]; C.pending.add(k);
        } }
      saveQ();
      // この端末にだけあるデータ（ログイン前に作ったノートなど）も送る
      for (const k of await raw.keys()) if (SYNC_RE.test(k) && !rem[k] && !C.remote[k]) C.pending.add(k);
      for (const k of Object.keys(C.remote)) if (rem[k]) C.remote[k] = {...C.remote[k], id:rem[k].id, name:rem[k].name};   // 名前はドライブの今の名前（v1.0.76）
      const keys = [...C.pending].sort((a, b) => order(a) - order(b));
      C.total = keys.length + C.dels.size; C.n = 0;
      for (const k of keys){
        C.pending.delete(k); saveQ(); setState('sync');
        try { await upload(k); } catch(e){ C.pending.add(k); saveQ(); throw e; }
        C.n++; saveQ();
      }
      for (const k of [...C.dels]){
        const r = C.remote[k];
        if (r) await (r.sp === 'pdf' ? api('files/' + r.id + '?fields=id', {method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify({trashed:true})})
          : api('files/' + r.id, {method:'DELETE'})).catch(e => { if (e.status !== 404) throw e; });   // 隠し場所のファイルはごみ箱に入れられないので削除
        delete C.remote[k]; C.dels.delete(k); C.n++; saveQ();
      }
      await fixNames();
      if (!C.pending.size) for (const id of [...C.oldTrash]){
        await api('files/' + id + '?fields=id', {method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify({trashed:true})}).catch(e => { if (e.status !== 404) throw e; });
        C.oldTrash = C.oldTrash.filter(x => x !== id); saveQ();
      }
      C.at = Date.now(); ls('at', String(C.at)); C.err = '';
      setState(C.pending.size || C.dels.size ? 'sync' : 'ok');
      if (changed) LIB.renderLib();
    } catch(e){
      if (String(e.message) === 'auth') setState('need');
      else { C.err = String(e.message || e); setState('err'); console.warn('ドライブと合わせられませんでした', e); setTimeout(() => { if (!docOpen()) kick(0); }, 30000); }   // 書いている間は送り直さない
    }
  })();
  try { await me; } finally { if (running === me){ running = null; if (again){ again = false; kick(1500); } } }
}
// 元のファイル → 中身 → 一覧の順に送る（途中で切れても、一覧にだけあって中身が無い状態を作らない）
const order = k => k.startsWith('file:') || k.startsWith('audio:') || k.startsWith('out:') ? 0 : k.startsWith('doc:') ? 1 : 2;
async function pull(rem){
  let changed = false, reopen = null;
  const openId = AS.docId && typeof S !== 'undefined' && S.pages && S.pages.length ? AS.docId : null;
  const ks = Object.keys(rem).sort((a, b) => order(a) - order(b));
  for (const k of ks){
    const r = rem[k], kn = C.remote[k];
    if (C.pending.has(k) || C.dels.has(k)) continue;         // この端末の変更を先に送る（あとから送った方が残る）
    if (kn && kn.v === r.v) continue;
    const isOpen = openId && (k === 'doc:' + openId || k === 'meta:' + openId);
    if (isOpen && busyNow()) continue;                        // 書いている途中は取り込まない（次の回に）
    const v = await decode(await api('files/' + r.id + '?alt=media'), k, r);
    if (C.pending.has(k) || (isOpen && busyNow())) continue;   // 取り込む間に書き足した
    if (kn && SIG.get(k) === sigOf(k, v)){ C.remote[k] = {...kn, id:r.id, v:r.v, name:r.name}; saveQ(); continue; }   // 中身が同じ（ドライブ側で版の番号だけ進んだ）なら開き直さない
    await raw.put(k, v); C.remote[k] = {id:r.id, v:r.v, type:r.type, name:r.name, sp:r.sp === 'old' ? '' : r.sp}; SIG.set(k, sigOf(k, v)); changed = true; saveQ();
    if (k.startsWith('meta:')) C.rename = true;
    if (isOpen){ if (k.startsWith('meta:')){ AS.meta = v; if (v && v.title && typeof S !== 'undefined' && S.fileName !== v.title){ S.fileName = v.title; try { updateButtons(); } catch(_){} } } else reopen = openId; }
  }
  // ドライブで消えた（別の端末で削除した）データ
  // 中身（doc:）に変更が無ければ、一覧用（meta:）だけ変わっていても一緒に消す。中身を書き直していたら、この端末の内容で作り直す
  const gone = Object.keys(C.remote).filter(k => !rem[k]);
  const goneDoc = new Set(gone.filter(k => k.startsWith('doc:') && !C.pending.has(k)).map(k => k.slice(4)));
  for (const k of gone){
    const id = k.startsWith('meta:') ? k.slice(5) : k.startsWith('doc:') ? k.slice(4) : null;
    if (openId && id === openId){ delete C.remote[k]; continue; }   // 開いているデータは残し、ドライブにも作り直す
    if (C.pending.has(k) && !(k.startsWith('meta:') && goneDoc.has(id))){ delete C.remote[k]; continue; }
    C.pending.delete(k); await raw.del(k); delete C.remote[k]; SIG.delete(k); changed = true; saveQ();
  }
  if (reopen && LIB.reloadDoc){ await LIB.reloadDoc(reopen); toast('別の端末での変更を取り込みました'); }
  return changed;
}

// ---- 表示（上段のボタン・一覧の上の帯）----
const ICO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 8.5a4 4 0 0 1-.5 9.5z"/></svg>';
const LBL = {off:'ログイン', need:'再接続', sync:'送信中', ok:'送信済み', err:'未送信'};
const unsent = () => C.pending.size + C.dels.size;
const docOpen = () => typeof S !== 'undefined' && S.pages && S.pages.length > 0;
function lblOf(s){ return s === 'ok' && unsent() ? 'ドライブへ送る' : LBL[s] || 'ログイン'; }
function paintLbl(){ try { const l = btn.querySelector('.lbl'), t = lblOf(C.state); if (l.textContent !== t){ l.textContent = t; btn.classList.toggle('unsent', C.state === 'ok' && !!unsent()); } } catch(e){} }
const st = document.createElement('style');
st.textContent = `
.tb.cloud{position:relative;border:1px solid var(--line2);border-radius:20px;padding:6px 12px 6px 10px;margin-left:4px;flex:none}
.tb.cloud .dot{width:8px;height:8px;border-radius:50%;background:#b8bfcc;display:inline-block;flex:none}
.tb.cloud.ok .dot{background:#22a06b}.tb.cloud.sync .dot{background:#2f9bd6;animation:cldp 1s infinite alternate}
.tb.cloud.need .dot,.tb.cloud.err .dot{background:#e5484d}.tb.cloud.ok.unsent .dot{background:#e8a33d}
@keyframes cldp{to{opacity:.3}}
.cld-bar{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 14px;padding:12px 14px;border:1px solid var(--line);border-radius:12px;background:var(--panel)}
.cld-bar .ic{width:34px;height:34px;border-radius:9px;background:var(--accent-weak);color:var(--accent);display:flex;align-items:center;justify-content:center;flex:none}
.cld-bar .ic svg{width:20px;height:20px}
.cld-bar .tx{flex:1;min-width:220px;font-size:13px;line-height:1.5;color:var(--muted)}
.cld-bar .tx b{color:var(--text);font-size:14px}
.cld-bar button{border:1px solid var(--line2);background:#fff;border-radius:9px;padding:8px 14px;font:inherit;font-size:13px;cursor:pointer;color:var(--text)}
.cld-bar button.pri{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:600}
.cld-bar .err{color:#c62f34}
.cld-pop{position:fixed;z-index:200;min-width:260px;max-width:340px;background:#fff;border:1px solid var(--line2);border-radius:12px;box-shadow:0 8px 28px rgba(20,25,40,.18);padding:14px;font-size:13px;line-height:1.55;color:var(--text)}
.cld-pop .m{color:var(--muted);margin:2px 0 10px}
.cld-pop .row{display:flex;gap:8px;flex-wrap:wrap}
.cld-pop button{border:1px solid var(--line2);background:#fff;border-radius:9px;padding:8px 12px;font:inherit;cursor:pointer}
.cld-pop button.pri{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:600}
`;
document.head.appendChild(st);
const btn = document.createElement('button');
btn.className = 'tb cloud'; btn.id = 'bCloud';
btn.innerHTML = ICO + '<i class="dot"></i><span class="lbl">ログイン</span>';
const sy = document.getElementById('bSync'); if (sy) sy.before(btn); else document.getElementById('toolbar')?.appendChild(btn);
const fmtAt = t => { if (!t) return ''; const d = new Date(t), hm = d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0'); return d.toDateString() === new Date().toDateString() ? hm : (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm; };
function stateText(){
  if (!C.email) return 'ログインすると、ノートを自分の Google ドライブ（「' + FOLDER + '」フォルダ）に保存し、どの端末でも同じノートを開けます。';
  if (C.state === 'need' && C.scopeBad) return '<span class="err">ドライブに保存する許可が足りません。「再接続」を押し、Google の許可の画面で表示された項目すべてにチェックを入れてください。</span>' + (C.pending.size ? 'まだ送っていない変更が ' + C.pending.size + ' 件あります（この端末には保存済み）。' : '');
  if (C.state === 'need') return 'ログインの期限（1 時間）が切れました。画面のどこかを押すと自動でつなぎ直します（「再接続」でも可）。' + (C.pending.size ? 'まだ送っていない変更が ' + C.pending.size + ' 件あります（この端末には保存済み）。' : '');
  if (C.state === 'sync') return 'ドライブと合わせています' + (C.total ? '（' + Math.min(C.n, C.total) + ' / ' + C.total + '）' : '') + '…';
  if (C.state === 'err') return '<span class="err">ドライブに送れませんでした。</span>「ドライブへ送る」でもう一度送れます（この端末には保存済み）。';
  return 'この端末に保存しています。Google ドライブの「' + FOLDER + '」フォルダへは「ドライブへ送る」を押したときと、一覧へ戻ったときに送ります。'
    + (unsent() ? 'まだ送っていない変更が ' + unsent() + ' 件あります。' : '') + (C.at ? '（最後に送った時刻 ' + fmtAt(C.at) + '）' : '');
}
function setState(s){
  C.state = s;
  btn.className = 'tb cloud ' + s;
  btn.querySelector('.lbl').textContent = lblOf(s); btn.classList.toggle('unsent', s === 'ok' && !!unsent());
  btn.title = C.email ? C.email + '：' + stateText().replace(/<[^>]+>/g, '') : 'Google アカウントでログインして、ノートをドライブに保存する';
  renderBar(); if (pop.isConnected) renderPop();
}
function renderBar(){
  const lib = document.getElementById('welLib'); if (!lib) return;
  let bar = document.getElementById('cldBar');
  if (!bar){ bar = document.createElement('div'); bar.id = 'cldBar'; bar.className = 'cld-bar'; lib.before(bar); }
  bar.innerHTML = `<div class="ic">${ICO}</div><div class="tx"><b>${C.email ? esc(C.email) : 'Google アカウントでログイン'}</b><br>${stateText()}</div>`
    + (!C.email ? '<button class="pri" data-cld="login">ログイン</button>'
      : (C.state === 'need' ? '<button class="pri" data-cld="re">再接続</button>' : '<button class="pri" data-cld="now">ドライブへ送る</button>') + '<button data-cld="out">ログアウト</button>');
}
const pop = document.createElement('div'); pop.className = 'cld-pop';
function renderPop(){
  pop.innerHTML = `<b>${C.email ? esc(C.email) : 'アカウント'}</b><div class="m">${stateText()}</div><div class="row">`
    + (!C.email ? '<button class="pri" data-cld="login">Google アカウントでログイン</button>'
      : (C.state === 'need' ? '<button class="pri" data-cld="re">再接続</button>' : '<button class="pri" data-cld="now">ドライブへ送る</button>') + '<button data-cld="out">ログアウト</button>') + '</div>';
}
function togglePop(){
  if (pop.isConnected){ pop.remove(); return; }
  renderPop(); document.body.appendChild(pop);
  const r = btn.getBoundingClientRect(), w = pop.offsetWidth;
  pop.style.top = (r.bottom + 6) + 'px'; pop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + 'px';
}
btn.addEventListener('click', e => {
  e.stopPropagation();
  if (!C.email) return login(true);
  if (C.state === 'need') return reconnect();
  if (C.state === 'ok' && unsent()){ pop.remove(); kick(0, true); return; }   // 送っていない変更があれば、押すだけで送る
  togglePop();
});
document.addEventListener('click', e => {
  const b = e.target.closest('[data-cld]');
  if (b){
    e.stopPropagation(); pop.remove();
    const a = b.dataset.cld;
    if (a === 'login') login(true); else if (a === 're') reconnect(); else if (a === 'now') kick(0, true); else if (a === 'out') logout();
    return;
  }
  if (pop.isConnected && !pop.contains(e.target)) pop.remove();
  // 期限（1 時間）が近い・切れたら、どこかを押したついでに自動でつなぎ直す（押した直後なのでログインの窓を出せる。同意済みなら窓はすぐ閉じる）
  autoRefresh();
}, true);
let autoAt = 0;
function autoRefresh(){
  if (!C.email || !tc || tokWait || busyNow() || C.scopeBad) return;   // 許可が足りないときは勝手に許可の画面を出さず、「再接続」を押してもらう
  if (C.token && C.exp - Date.now() > 10 * 60e3) return;
  if (Date.now() - autoAt < 90e3) return;
  autoAt = Date.now();
  askToken(false).then(() => { setState('sync'); kick(0, true); }).catch(e => { if (String(e && e.message) !== 'closed') fail(e); else setState(tokOK() ? 'ok' : 'need'); });
}

// ---- 起動 ----
// v1.0.75：起動時・1 分ごと・画面に戻ったときの自動の送受信はやめた。一覧へ戻ったとき（margin:home）と「ドライブへ送る」だけ
addEventListener('margin:home', () => { if (C.email && tokOK()) kick(1500, true); });
// v1.0.77：起動したとき・アプリに戻ったときも、一覧を見ている間（書いていない間）はドライブから受け取る（v1.0.75 で止めたため、別の端末で作ったノートが一覧に出なかった）
if (C.email && tokOK()) (LIB.ready || Promise.resolve()).then(() => setTimeout(() => { if (!docOpen()) kick(0, true); }, 2500));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && C.email && tokOK() && !docOpen()) kick(800, true); });
if (clientId()) setTimeout(() => loadGIS().catch(() => {}), 5000);   // ログインの部品は起動の邪魔をしないよう後で読む
setState(!C.email ? 'off' : tokOK() ? 'ok' : 'need');

// ---- 同じアカウントの端末を自動でつなぐための合言葉（v1.0.85）----
// ドライブの隠し場所（appDataFolder）に 1 つだけ置く。同じアカウントでログインした端末だけが読める。
// 2 台が同時に作ったときは、先に作った方を使う（作ったあとに読み直して、いちばん古いものを使う）
const LK = 'neo~vgn-linkkey';
async function linkKey(){
  if (!C.email) return null;
  const ck = 'lk:' + C.email, c = lg(ck); if (c) return c;
  if (!tokOK()) return null;
  const find = async () => (await (await api('files?' + qs({q:`name='${LK}' and 'appDataFolder' in parents and trashed=false`, spaces:'appDataFolder', fields:'files(id,createdTime)', orderBy:'createdTime'}))).json()).files || [];
  let fs = await find();
  if (!fs.length){
    const k = [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, '0')).join('');
    const bd = 'vgn' + Math.random().toString(36).slice(2);
    const mp = new Blob([`--${bd}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({name:LK, parents:['appDataFolder']})}\r\n--${bd}\r\nContent-Type: text/plain\r\n\r\n${k}\r\n--${bd}--`]);
    await api(UP + '?uploadType=multipart&fields=id', {method:'POST', headers:{'Content-Type':'multipart/related; boundary=' + bd}, body:mp});
    await new Promise(r => setTimeout(r, 1500)); fs = await find();
  }
  if (!fs.length) return null;
  const k = (await (await api('files/' + fs[0].id + '?alt=media')).text()).trim();
  if (!/^[0-9a-f]{32,}$/.test(k)) return null;
  ls(ck, k); return k;
}

window.CLOUD = {linkKey, get email(){ return C.email; }, get state(){ return C.state; }, get scopeBad(){ return C.scopeBad; }, run:() => kick(0, true), _C:C, _raw:raw, _auto:autoRefresh, _setToken(t, ms){ C.token = t; C.exp = Date.now() + (ms || 3600e3); }};
})();
