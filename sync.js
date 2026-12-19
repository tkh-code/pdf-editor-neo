// ===== つなぐ（PC と iPad のリアルタイム同期）=====
// 端末どうしを WebRTC で直接つなぎ、PDF と書き込みをやりとりする（PeerJS。外部サーバーは接続の仲介だけ）。
// ・片方で「コードを出す」→ もう片方でコードを入れる（または QR を読む）とつながる
// ・つないだとき、コードを出した側（ホスト）の内容を相手に送る。ホストが空なら相手の内容を受け取る
// ・以後の変更はページ・注釈ごとの差分で送りあう。書いている途中の線も相手に表示する
// ・ファイル本体（PDF・画像）は一度だけ送る。元に戻すは自分の操作だけを戻す
// ・同じアカウントでログインした端末が同じ資料を開くと、コードなしで自動でつながる（v1.0.85。下の「自動でつなぐ」）
(() => {
'use strict';
const X = window.NBX;
if (!X) return;
const PEERJS = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js';
const QRJS = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js';
const PREFIX = 'vgneo-v1-';   // neo：元の very goodnote neo とつながらないように
const CHUNK = 64 * 1024;
const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const rnd = (n, abc = 'abcdefghijkmnpqrstuvwxyz23456789') => { const a = crypto.getRandomValues(new Uint8Array(n)); return [...a].map(v => abc[v % abc.length]).join(''); };
const ss = (k, v) => { try { if (v === undefined) return sessionStorage.getItem('inklink.' + k); v === null ? sessionStorage.removeItem('inklink.' + k) : sessionStorage.setItem('inklink.' + k, v); } catch(e){} };
const devId = (() => { try { let d = localStorage.getItem('inklink.dev'); if (!d){ d = rnd(10); localStorage.setItem('inklink.dev', d); } return d; } catch(e){ return rnd(10); } })();
const devKind = IOS ? 'iPad' : (/Android/.test(navigator.userAgent) ? 'タブレット' : 'PC');
const myName = () => { try { return (localStorage.getItem('inklink.name') || '').trim() || devKind; } catch(e){ return devKind; } };

const SY = {
  role: null, code: '', token: '', peer: null, conns: [], want: false, retryT: 0,
  base: null, seq: 0, log: [], q: Promise.resolve(), tmr: 0, docId: null,
  srcByWire: new Map(), imgWire: new Map(), imgLocal: new Map(), recv: new Map(),
  allowed: new Set(), pendingRender: false, warned: false,
  hdocs: [],   // ホストが共有するファイル（ノート id）。ここにあるデータだけ相手に送る
};
window.SYNC = SY;

const loadScript = (src, test) => test() ? Promise.resolve() : new Promise((res, rej) => {
  const s = document.createElement('script'); s.src = src; s.onload = () => res(); s.onerror = () => rej(new Error('読み込めません: ' + src)); document.head.appendChild(s);
});
const live = () => SY.conns.filter(c => c.ok && c.up);
SY.stop = keepShare => stop(false, keepShare); SY.host = p => host(p); SY.join = (c, t) => join(c, t);
// いま開いているデータが共有中のデータか（一覧に戻ったり別のデータを開いている間は送受信を止め、接続は保つ）
const strip = id => String(id || '').replace(/^sh_/, '');
const saveH = () => ss('hdocs', SY.hdocs.length ? JSON.stringify(SY.hdocs) : null);
const loadH = () => { try { const a = JSON.parse(ss('hdocs') || '[]'); return Array.isArray(a) ? a : []; } catch(e){ return []; } };
SY.isHostDoc = id => SY.role === 'host' && !!id && SY.hdocs.includes(id);
function addH(id){ if (id && !SY.hdocs.includes(id)){ SY.hdocs.push(id); saveH(); } }
function localShared(){
  const id = X.AS.docId; if (!id) return false;
  if (SY.role === 'host') return SY.hdocs.includes(id);
  if (SY.role === 'guest' && SY.auto) return id === SY.auto.doc;
  if (SY.role === 'guest') return !!SY.docId && (id === SY.docId || id === 'sh_' + strip(SY.docId));
  return false;
}
SY.curShared = localShared;
SY.sharedLocalId = () => SY.auto ? SY.auto.doc : SY.role === 'host' ? SY.hdoc : SY.role === 'guest' && SY.docId ? 'sh_' + strip(SY.docId) : null;

// ===== 状態の差分 =====
const metaOf = p => { const m = {}; for (const k in p) if (k !== 'anns') m[k] = p[k]; return m; };
// 現在の状態と基準（前回送った／受け取った状態）を比べて差分を作る。同時に新しい基準も作る
function computeDiff(base, only){   // only：見直すページ id の Set（ほかのページは前回のまま）
  const d = {}; let any = false;
  const nb = {order: S.pages.map(p => p.id), pages: new Map(), marks: JSON.stringify(S.marks || []), fileName: S.fileName};
  if (!base || nb.order.join(',') !== base.order.join(',')){ d.order = nb.order; any = true; }
  for (const p of S.pages){
    const b = base && base.pages.get(p.id);
    if (only && b && !only.has(p.id)){ nb.pages.set(p.id, b); continue; }
    const meta = metaOf(p), ms = JSON.stringify(meta);
    const e = {meta: ms, anns: new Map(), aorder: ''};
    if (!b || b.meta !== ms){ (d.pages || (d.pages = {}))[p.id] = meta; any = true; }
    let set = null, del = null;
    const ids = [];
    for (const a of p.anns){
      if (!a.id) a.id = nid();
      if (e.anns.has(a.id)) a.id = nid();   // 複製で id が重なったとき
      const s = JSON.stringify(a); e.anns.set(a.id, s); ids.push(a.id);
      if (!b || b.anns.get(a.id) !== s){ (set || (set = {}))[a.id] = a; }
    }
    if (b) for (const id of b.anns.keys()) if (!e.anns.has(id)) (del || (del = [])).push(id);
    e.aorder = ids.join(',');
    const ord = (!b || b.aorder !== e.aorder) && ids.length > 1 ? ids : null;
    if (set || del || ord){ (d.anns || (d.anns = {}))[p.id] = {set: set || undefined, del: del || undefined, order: ord || undefined}; any = true; }
    nb.pages.set(p.id, e);
  }
  if (base) for (const id of base.pages.keys()) if (!nb.pages.has(id)){ (d.pages || (d.pages = {}))[id] = null; any = true; }
  if (!base || base.marks !== nb.marks){ d.marks = S.marks || []; any = true; }
  if (!base || base.fileName !== nb.fileName){ d.fileName = S.fileName; any = true; }
  return {d: any ? d : null, nb};
}
// 差分を状態（S、または元に戻す用の写し）に当てる。ページ・注釈は id で上書き・削除するので、何度当てても同じ結果になる
function applyDiff(st, d){
  if (d.pages) for (const id in d.pages){
    const m = d.pages[id], i = st.pages.findIndex(p => p.id === id);
    if (m === null){ if (i >= 0) st.pages.splice(i, 1); continue; }
    if (i >= 0){ const anns = st.pages[i].anns; st.pages[i] = {...m, anns}; }
    else st.pages.push({...m, anns: []});
  }
  if (d.anns) for (const pid in d.anns){
    const p = st.pages.find(q => q.id === pid); if (!p) continue;
    const o = d.anns[pid];
    if (o.del){ const del = new Set(o.del); p.anns = p.anns.filter(a => !del.has(a.id)); }
    if (o.set) for (const id in o.set){
      const a = JSON.parse(JSON.stringify(o.set[id])), i = p.anns.findIndex(q => q.id === id);
      if (i >= 0) p.anns[i] = a; else p.anns.push(a);
    }
    if (o.order){ const pos = new Map(o.order.map((id, i) => [id, i])); p.anns.sort((a, b) => (pos.has(a.id) ? pos.get(a.id) : 1e9) - (pos.has(b.id) ? pos.get(b.id) : 1e9)); }
  }
  if (d.order){
    const pos = new Map(d.order.map((id, i) => [id, i]));
    st.pages.sort((a, b) => (pos.has(a.id) ? pos.get(a.id) : 1e9) - (pos.has(b.id) ? pos.get(b.id) : 1e9));
  }
  if (d.marks) st.marks = JSON.parse(JSON.stringify(d.marks));
}

// ===== 端末ごとに違う番号（ファイル・画像）の付け替え =====
function wireSrc(src){
  if (src === 'blank') return 'blank';
  const f = X.AS.files.get(src);
  if (!f){ if (!SY.warned){ SY.warned = true; toast('一部のページは相手に送れません（開き直すと送れます）', 4000); } return 'blank'; }
  const w = f.key + '|' + (f.k || 0); SY.srcByWire.set(w, src); return w;
}
function wireImg(id){
  if (SY.imgWire.has(id)) return SY.imgWire.get(id);
  const w = 'I' + devId + '_' + id; SY.imgWire.set(id, w); SY.imgLocal.set(w, id); return w;
}
const mapAnn = (a, f) => (a && a.type === 'image' && a.img != null) ? {...a, img: f(a.img)} : a;
function toWire(d){
  const o = {...d};
  if (d.pages){ o.pages = {}; for (const id in d.pages){ const m = d.pages[id]; o.pages[id] = m && {...m, src: wireSrc(m.src)}; } }
  if (d.anns){ o.anns = {}; for (const pid in d.anns){ const e = d.anns[pid]; o.anns[pid] = {...e}; if (e.set){ o.anns[pid].set = {}; for (const id in e.set) o.anns[pid].set[id] = mapAnn(e.set[id], wireImg); } } }
  return o;
}
function fromWire(d){
  const o = {...d};
  if (d.pages){ o.pages = {}; for (const id in d.pages){ const m = d.pages[id]; o.pages[id] = m && {...m, src: m.src === 'blank' ? 'blank' : (SY.srcByWire.get(m.src) || 'blank')}; } }
  if (d.anns){ o.anns = {}; for (const pid in d.anns){ const e = d.anns[pid]; o.anns[pid] = {...e}; if (e.set){ o.anns[pid].set = {}; for (const id in e.set) o.anns[pid].set[id] = mapAnn(e.set[id], w => SY.imgLocal.has(w) ? SY.imgLocal.get(w) : w); } } }
  return o;
}
// 差分が参照するファイル・画像で、相手にまだ送っていないものを先に送る
async function sendAssets(c, d){
  const srcs = new Set(), imgs = new Set();
  if (d.pages) for (const id in d.pages){ const m = d.pages[id]; if (m && m.src !== 'blank') srcs.add(m.src); }
  if (d.anns) for (const pid in d.anns){ const s = d.anns[pid].set; if (s) for (const id in s){ const a = s[id]; if (a.type === 'image' && a.img != null) imgs.add(a.img); } }
  for (const src of srcs){
    const f = X.AS.files.get(src); if (!f || c.sent.has(f.key)) continue;
    c.sent.add(f.key);
    const buf = await f.blob.arrayBuffer(), n = Math.max(1, Math.ceil(buf.byteLength / CHUNK));
    c.send({t: 'file', key: f.key, name: f.name, n, size: buf.byteLength});
    for (let i = 0; i < n; i++) c.send({t: 'chunk', key: f.key, i, d: buf.slice(i * CHUNK, (i + 1) * CHUNK)});
  }
  for (const id of imgs){
    const w = wireImg(id), blob = X.AS.images.get(id); if (!blob || c.sent.has(w)) continue;
    c.sent.add(w);
    c.send({t: 'img', w, type: blob.type || '', d: await blob.arrayBuffer()});
  }
}
async function sendDiff(c, d){ await sendAssets(c, d); c.send({t: 'diff', d: toWire(d)}); }

// ===== 送る =====
// 変わったら次のフレームで送る。描き直したページだけを見比べるので、ページや線が多くても重くならない
SY.dirty = null;   // null：なし／Set：そのページだけ／true：全部
function schedule(pid){
  if (!live().length) return;
  if (pid && SY.dirty !== true) (SY.dirty || (SY.dirty = new Set())).add(pid); else SY.dirty = true;
  if (!SY.tmr) SY.tmr = setTimeout(() => { SY.tmr = 0; flush(SY.dirty === true ? null : SY.dirty); }, 16);
}
function flush(only){ const D = window.NBDBG; if (!D) return flush0(only); const t0 = performance.now(); try { return flush0(only); } finally { D.time('sync', performance.now() - t0); } }
function flush0(only){
  const cs = live(); if (!cs.length || !SY.base || SY.switching || SY.hostAway || !localShared()) return;
  if (!only) SY.dirty = null; else if (SY.dirty === only) SY.dirty = null;
  const {d, nb} = computeDiff(SY.base, only); if (!d) return;
  SY.base = nb;
  for (const c of cs) SY.q = SY.q.then(() => sendDiff(c, d)).catch(err => console.warn(err));
}
function fullOf(){ return {order: S.pages.map(p => p.id), pages: Object.fromEntries(S.pages.map(p => [p.id, metaOf(p)])), anns: Object.fromEntries(S.pages.map(p => [p.id, {set: Object.fromEntries(p.anns.map(a => [a.id || (a.id = nid()), a])), order: p.anns.map(a => a.id)}])), marks: S.marks || [], fileName: S.fileName}; }
async function sendFull(c){
  flush();
  SY.docId = (X.LIB && await X.LIB.ensureId()) || SY.docId || rnd(12);
  if (SY.role === 'host'){ SY.hdoc = X.AS.docId || SY.docId; ss('hdoc', SY.hdoc); addH(SY.hdoc); }
  const d = fullOf();
  await sendAssets(c, d);
  c.send({t: 'full', docId: SY.docId, d: toWire(d), fh: SY.auto ? await keyHashes() : null});
  SY.base = computeDiff(null).nb;
  ui();
}

// ===== 受け取る =====
const structural = d => !!(d.order || d.pages || d.marks);
function rerender(d){
  if (window.NBX.NB.stroke && structural(d)){ SY.pendingRender = true; return; }   // 書いている途中はページを作り直さない
  if (structural(d) || SY.pendingRender){ SY.pendingRender = false; renderAll(); return; }
  for (const pid in (d.anns || {})){ const p = pageById(pid); if (p){ clearRemoteLive(pid); renderLayer(p); renderThumbBadge(p); } }
  renderProps(); updateButtons();
}
function fixSelection(){
  if (S.sel){ const p = pageById(S.sel.pid); if (!p || !p.anns.some(a => a.id === S.sel.aid)) S.sel = null; }
  S.selPages = new Set([...S.selPages].filter(id => pageById(id)));
  if (S.cur && !pageById(S.cur)) S.cur = S.pages[0]?.id || null;
}
function applyRemote(d, from){
  if (SY.switching || !localShared()) return;   // 一覧・別のデータを見ている間は受けない（開き直すと最新をもらう）
  flush();   // 自分の未送信の変更を先に送る
  applyDiff(S, d);
  if (d.fileName != null) S.fileName = d.fileName;
  SY.log.push({seq: ++SY.seq, d}); if (SY.log.length > 4000) SY.log.splice(0, 1000);
  fixSelection();
  S.dirty = true;
  SY.base = computeDiff(SY.base, SY.base ? new Set([...Object.keys(d.anns || {}), ...Object.keys(d.pages || {})]) : null).nb;   // 届いたページだけ見直す
  rerender(d);
  for (const c of live()) if (c !== from) SY.q = SY.q.then(() => sendDiff(c, d)).catch(err => console.warn(err));   // ホストは他の端末へ中継
}
async function applyFull(m){
  for (const [src, f] of X.AS.files){ const w = f.key + '|' + (f.k || 0); if (!SY.srcByWire.has(w)) SY.srcByWire.set(w, src); }   // 同じファイルを持っていれば送ってもらわない
  const a0 = SY.auto;
  const auto = !!(SY.auto && SY.role === 'guest' && X.AS.docId === SY.auto.doc);
  if (auto && m.fh){   // 別々に開いた同じ PDF：相手のファイルの呼び名を自分のファイルに付け替える（PDF は送ってもらわない）
    const mine = await keyHashes(true);
    if (SY.auto !== a0 || X.AS.docId !== a0.doc) return;   // 待つ間に資料を替えた
    for (const [hk, h] of Object.entries(m.fh)){
      const lk = Object.keys(mine).find(k => mine[k] === h); if (!lk || lk === hk) continue;
      for (const [src, f] of [...X.AS.files]) if (f.key === lk){ X.AS.files.set(src, {...f, key: hk}); SY.srcByWire.set(hk + '|' + (f.k || 0), src); }
      fileHashKey.set(hk, h);
    }
  }
  if (X.LIB && !auto) await X.LIB.beginShared(m.docId, SY.role === 'guest' ? {code: SY.code, token: SY.token} : null);
  const d = fromWire(m.d);
  const extra = new Map();   // 自分にだけある書き込み（つながる前にこの端末で書いた分）
  const oldPages = auto ? S.pages.slice() : [];
  const old = new Set(S.pages.map(p => p.src)); old.delete('blank');
  const keep = new Set(Object.values(d.pages).map(p => p.src));
  old.forEach(src => { if (!keep.has(src)){ X.AS.files.delete(src); call('close', {src}).catch(() => {}); } });
  const empty = !S.pages.length;
  S.pages = []; S.marks = [];
  applyDiff(S, d);
  S.fileName = d.fileName || '共有.pdf';
  S.undo = []; S.redo = []; S.sel = null; S.selPages = new Set(); S.handle = null; S.dirty = true;
  S.cur = S.pages[0]?.id || null;
  SY.docId = m.docId; SY.log = []; SY.hostAway = false; SY.switching = false;
  if (SY.role === 'host'){ SY.hdoc = X.AS.docId; ss('hdoc', SY.hdoc); addH(SY.hdoc); }
  SY.base = computeDiff(null).nb;
  if (auto){   // 同じページ id、無ければ同じ順番のページへ、自分にだけある線を戻す
    const sameIds = oldPages.some(p => pageById(p.id));
    oldPages.forEach((op, i) => { const p = sameIds ? pageById(op.id) : S.pages[i]; if (!p) return; const has = new Set(p.anns.map(a => a.id)); const add = op.anns.filter(a => a.id && !has.has(a.id)); if (add.length) extra.set(p.id, add); });
  }
  if (extra.size){ for (const [pid, as] of extra){ const p = pageById(pid); if (p) p.anns.push(...as); } schedule(); }
  if (empty && S.pages.length) fitWidth(false);
  renderAll();
}
async function onData(m, c){
  if (!m || typeof m !== 'object') return;
  if (!SY.conns.includes(c)) return;   // 切ったあとに届いた古いつなぎの知らせは使わない
  if (!c.ok && m.t !== 'hello' && m.t !== 'welcome' && m.t !== 'deny') return;
  switch (m.t){
    case 'hello': return onHello(m, c);
    case 'welcome':
      c.ok = true; c.who = m.name; SY.status = ''; ui(); sendView(true);
      if (m.wantPending){ flush(); SY.q = SY.q.then(() => c.send({t: 'pdone'})); }   // つなぎ直し：切れている間の変更を先に送る
      return;
    case 'pdone': return startDoc(c);
    case 'deny': toast('相手が接続を許可しませんでした', 4000); stop(); return;
    case 'need': if (SY.role === 'host' && !localShared()){ c.send({t: 'away'}); return; } return sendFull(c);
    case 'away': SY.hostAway = true; ui(); return;
    case 'back': SY.hostAway = false; if (m.docId === SY.docId && localShared()) flush(); else if (localShared()) c.send({t: 'need'}); ui(); return;
    case 'full': await applyFull(m); toast(`${c.who || '相手'}の内容を受け取りました`); ui(); sendView(true); return;
    case 'diff': return applyRemote(fromWire(m.d), c);
    case 'file': SY.recv.set(m.key, {name: m.name, n: m.n, size: m.size, parts: [], got: 0}); progress(m.key); return;
    case 'chunk': {
      const r = SY.recv.get(m.key); if (!r) return;
      r.parts[m.i] = m.d; r.got++; progress(m.key);
      if (r.got < r.n) return;
      SY.recv.delete(m.key);
      const file = new File(r.parts, r.name);
      const s = await X._call('open', {file, name: r.name});
      const srcs = [...new Set((s.pages || []).map(pg => pg.src))];
      srcs.forEach((src, k) => { SY.srcByWire.set(m.key + '|' + k, src); X.AS.files.set(src, {key: m.key, k, name: r.name, blob: file}); });
      progress(null);
      return;
    }
    case 'img': {
      const blob = new Blob([m.d], {type: m.type || ''});
      const info = await X._call('image', {data: new Uint8Array(m.d)});
      imageURLs[info.id] = URL.createObjectURL(blob); X.AS.images.set(info.id, blob);
      SY.imgLocal.set(m.w, info.id); SY.imgWire.set(info.id, m.w);
      return;
    }
    case 'live': if (localShared()) showRemoteLive(c, m); relay(m, c); return;
    case 'laser':
      if (localShared() && m.x != null && pageById(m.pid)) laserDot(m.pid, m.x, m.y, '#ff1a1a', m.who);
      relay(m, c); return;
    case 'view': onView(m); relay(m, c); return;
  }
}
function startDoc(c){
  if (SY.role === 'host' && localShared()) return sendFull(c);
  if (SY.role === 'host' && (SY.hdocs.length || S.pages.length)){ c.send({t: 'away'}); return; }   // 共有するファイルを開いていない：開いたら送る
  if (S.pages.length && SY.role !== 'host') return sendFull(c);
  if (!c.hasDoc) return sendFull(c);
  c.send({t: 'need'});
}
function onHello(m, c){
  if (SY.role !== 'host') return;
  const ok = m.token === SY.token || SY.allowed.has(m.dev);
  const accept = () => {
    SY.allowed.add(m.dev); c.ok = true; c.who = m.name; c.hasDoc = m.hasDoc;
    if (SY.auto && Array.isArray(m.keys)) for (const k of m.keys) c.sent.add(k);   // 同じアカウントの端末：持っている PDF は送らない
    if (SY.auto && Array.isArray(m.hs)) for (const [k, h] of fileHashKey) if (m.hs.includes(h)) c.sent.add(k);   // 別々に開いた同じ PDF も送らない
    const wantPending = !!(m.pending && m.docId && m.docId === SY.docId && localShared());
    c.send({t: 'welcome', name: myName(), wantPending});
    if (!wantPending) startDoc(c);
    toast(`${c.who}とつながりました`); ui(); sendView(true);
  };
  if (ok) return accept();
  askAllow(m.name, yes => { if (yes) accept(); else { c.send({t: 'deny'}); setTimeout(() => c.close(), 300); } });
}

// ===== 書いている途中の線 =====
const SVGNS = 'http://www.w3.org/2000/svg';
// 本体は 1 フレームに 1 回呼ぶ。そのたびに送る（間引かない）。同じ線の続きは増えた点だけ送る（直線の形は小さいので毎回全体）
let liveSid = 0, liveObj = null, liveSent = 0, liveOn = false;
X.onLive = (pid, a) => {
  if (!live().length || !localShared()) return;
  let m;
  if (!a){ if (!liveOn) return; liveOn = false; liveObj = null; m = {t: 'live', who: devId, pid, sid: liveSid, a: null}; }
  else {
    if (!liveOn){ liveOn = true; liveSid++; liveObj = null; }
    if (a === liveObj){ if (a.points.length <= liveSent) return; m = {t: 'live', who: devId, pid, sid: liveSid, from: liveSent, pts: a.points.slice(liveSent)}; }
    else m = {t: 'live', who: devId, pid, sid: liveSid, a: {color: a.color, width: a.width, pen: a.pen, pw: a.pw, hl: a.hl, opacity: a.opacity, dash: a.dash, v: a.v || 2, tol: a.tol, dj: a.dj, q: a.q, tape: a.tape, stack: a.stack, type: 'ink', points: a.points}};
    liveObj = a; liveSent = a.points.length;
  }
  for (const c of live()) c.send(m);
};
const remoteLive = new Map();   // 送り手＋ページ → {el, t, sid, a}（2 人が同じページに書いても混ざらない）
function clearRemoteLive(pid){ for (const [k, r] of remoteLive) if (r.pid === pid && r.done){ clearTimeout(r.t); r.el.remove(); remoteLive.delete(k); } }
function showRemoteLive(c, m){
  const p = pageById(m.pid), pel = p && pageEl(p.id); if (!pel) return;
  const k = (m.who || c.peer) + '|' + m.pid;
  let r = remoteLive.get(k);
  if (m.a === null){ if (r){ r.done = true; clearTimeout(r.t); r.t = setTimeout(() => { r.el.remove(); remoteLive.delete(k); }, 1200); } return; }
  if (m.pts){ if (!r || r.sid !== m.sid || !r.a || r.a.points.length !== m.from) return; r.a.points.push(...m.pts); }
  if (!r || !r.el.isConnected){
    const [W, H] = vis(p), sv = document.createElementNS(SVGNS, 'svg');
    sv.setAttribute('class', 'nb-live sy-rlive'); sv.setAttribute('viewBox', `0 0 ${W} ${H}`); sv.setAttribute('preserveAspectRatio', 'none');
    pel.appendChild(sv);
    r = {el: sv, t: 0, pid: m.pid, sid: m.sid, a: r && r.a}; remoteLive.set(k, r);
  }
  if (m.a){ r.a = m.a; r.sid = m.sid; r.done = false; }
  if (!r.a) return;
  clearTimeout(r.t); r.t = setTimeout(() => { r.el.remove(); remoteLive.delete(k); }, 5000);
  if (!r.raf) r.raf = requestAnimationFrame(() => { r.raf = 0; r.el.innerHTML = window.inkSVG(r.a); });   // 描き直しは 1 フレームに 1 回
}

// ===== レーザーポインター・相手が見ているページ =====
function relay(m, from){ if (SY.role === 'host') for (const c of live()) if (c !== from) c.send(m); }   // ホストは他の端末へ中継
let laserLast = 0;
window.onLaser = (pid, x, y) => {
  if (!live().length || !localShared()) return;
  const now = performance.now(); if (x != null && now - laserLast < 30) return; laserLast = now;
  const m = {t: 'laser', pid, x, y, who: myName()}; for (const c of live()) c.send(m);
};
SY.follow = ss('follow') === '1';
SY.where = new Map();   // 名前 → 見ているページ id
let viewSent = null, viewT = 0;
function sendView(force){
  clearTimeout(viewT);
  viewT = setTimeout(() => {
    if (!live().length || !localShared() || !S.cur || (!force && S.cur === viewSent)) return;
    viewSent = S.cur; const m = {t: 'view', pid: S.cur, who: myName()}; for (const c of live()) c.send(m);
  }, 250);
}
function onView(m){
  if (!m.who) return;
  SY.where.set(m.who, m.pid); markThumbs();
  if (popOpen) renderPop();
  if (SY.follow && localShared() && m.pid !== S.cur && pageById(m.pid)) scrollToPage(m.pid);
}
function markThumbs(){
  thumbsEl.querySelectorAll('.sy-there').forEach(el => el.remove());
  if (!live().length) return;
  const by = new Map(); for (const [who, pid] of SY.where) by.set(pid, [...(by.get(pid) || []), who]);
  for (const [pid, names] of by){ const tw = thumbsEl.querySelector(`.thumb[data-pid="${pid}"] .tw`); if (tw) tw.insertAdjacentHTML('beforeend', `<span class="sy-there" title="${esc(names.join('・'))}が見ています">${esc(names.join('・'))}</span>`); }
}
{ const o = window.setCurrent; window.setCurrent = function(){ const r = o.apply(this, arguments); sendView(); return r; }; }
{ const o = window.renderThumbs; window.renderThumbs = function(){ const r = o.apply(this, arguments); markThumbs(); return r; }; }

// ===== 元に戻す：自分の操作だけを戻す（相手の変更は写しにも当てる） =====
{ const o = window.snapTail; window.snapTail = () => o() + ',"rseq":' + (SY.seq || 0); }   // 本体の速い書き出し（線ごとの記憶つき）に rseq を足すだけ
const _restore = window.restore;
window.restore = json => {
  const from = (json && json.parts ? JSON.parse('{' + json.tail.slice(1) + '}') : JSON.parse(json)).rseq || 0;
  if (SY.log.length && SY.log[SY.log.length - 1].seq > from){ const o = JSON.parse(String(json)); for (const e of SY.log) if (e.seq > from) applyDiff(o, e.d); json = JSON.stringify(o); }
  _restore(json);
};

// 変更を見張る（描き直しのたびに差分を確認）
for (const fn of ['renderLayer', 'renderAll', 'updateButtons']){
  const orig = window[fn];
  window[fn] = function(){ const r = orig.apply(this, arguments); schedule(fn === 'renderLayer' && arguments[0] && arguments[0].id); return r; };
}
setInterval(flush, 1500);

// ===== 接続 =====
const peerOpts = {debug: 1};
function conn(c){
  c.sent = new Set(); c.ok = false; c.up = false;
  c.on('open', () => {
    c.up = true; SY.conns.push(c); ui();
    if (SY.role === 'guest') c.send({t: 'hello', dev: devId, name: myName(), token: SY.token, docId: SY.docId, hasDoc: S.pages.length > 0, keys: [...X.AS.files.values()].map(f => f.key), hs: SY.auto ? Object.values(SY.auto.hs || {}) : [], pending: !!(SY.docId && SY.base && computeDiff(SY.base).d)});
  });
  c.on('data', m => { if (m && c.ok && (m.t === 'live' || m.t === 'laser' || m.t === 'view')){ onData(m, c).catch(err => console.warn(err)); return; }   // 書いている途中の線などは待たせない
    SY.q = SY.q.then(() => onData(m, c)).catch(err => { console.warn(err); toast('受け取りでエラー: ' + err.message, 4000); }); });
  const gone = () => {
    if (!c.up && !SY.conns.includes(c)) return;
    c.up = false; SY.conns = SY.conns.filter(x => x !== c);
    if (c.ok) toast(`${c.who || '相手'}との接続が切れました`);
    if (c.who) SY.where.delete(c.who); if (!SY.conns.length) SY.where.clear(); markThumbs();
    ui();
    if (SY.role === 'guest' && SY.want) retry();
  };
  c.on('close', gone); c.on('error', gone);
}
async function newPeer(id){
  await loadScript(PEERJS, () => window.Peer);
  return new Promise((res, rej) => {
    const p = id ? new Peer(id, peerOpts) : new Peer(peerOpts);
    let done = false;
    p.on('open', () => { done = true; res(p); });
    p.on('error', e => { if (!done){ done = true; rej(e); } else onPeerError(e); });
    p.on('disconnected', () => { if (SY.want && !p.destroyed) setTimeout(() => { try { p.reconnect(); } catch(e){} }, 1500); });
  });
}
function onPeerError(e){
  console.warn('peer', e.type, e);
  if (SY.role === 'guest' && e.type === 'peer-unavailable'){ SY.status = SY.auto ? '' : '相手が見つかりません。コードを確かめてください（再試行中）'; ui(); retry(); }
}
async function host(preset){
  autoLeave();
  stop(true);
  SY.role = 'host'; SY.want = true; SY.status = '準備中…'; SY.hdoc = (S.pages.length && X.AS.docId) || ss('hdoc') || null;
  SY.hdocs = loadH(); if (S.pages.length && X.AS.docId) addH(X.AS.docId); ui();
  for (let tries = 0; tries < 5; tries++){
    const code = (tries === 0 && (ss('host') || (preset && preset.code))) || String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
    try {
      SY.peer = await newPeer(PREFIX + code);
      SY.code = code; SY.token = ss('token') || (preset && preset.code === code && preset.token) || rnd(10); ss('host', code); ss('token', SY.token); SY.status = ''; X.LIB && X.LIB.autosave(true);
      SY.peer.on('connection', c => { if (SY.role === 'host') conn(c); });
      ui(); return;
    } catch(e){
      if (e.type !== 'unavailable-id'){ SY.status = '接続サーバーにつながりません（ネット接続を確認してください）'; SY.role = null; SY.want = false; ui(); return; }
      ss('host', null);
    }
  }
}
async function join(code, token){
  code = String(code || '').replace(/\D/g, '');
  if (code.length !== 6){ toast('6 桁のコードを入れてください'); return; }
  autoLeave();
  if (SY.role !== 'guest' || SY.code !== code) stop(true);
  SY.role = 'guest'; SY.want = true; SY.code = code; SY.token = token || ''; ss('join', code); ss('jtoken', SY.token);
  SY.status = 'つないでいます…'; ui();
  try {
    if (!SY.peer || SY.peer.destroyed) SY.peer = await newPeer();
    if (SY.peer.disconnected) SY.peer.reconnect();
    conn(SY.peer.connect(PREFIX + code, {reliable: true, serialization: 'binary'}));
  } catch(e){ console.warn('join', e); SY.status = '接続サーバーにつながりません（再試行中）' + (e && e.type ? '：' + e.type : ''); ui(); retry(); }
}
function retry(){
  clearTimeout(SY.retryT);
  SY.retryT = setTimeout(() => { if (SY.want && SY.role === 'guest' && !live().length && document.visibilityState === 'visible'){ if (SY.auto) autoAgain(); else join(SY.code, SY.token); } }, 3000);
}
function stop(quiet, keepShare){
  SY.want = false; clearTimeout(SY.retryT);
  SY.conns.forEach(c => { try { c.close(); } catch(e){} }); SY.conns = [];
  try { SY.peer && SY.peer.destroy(); } catch(e){}
  const wasHost = SY.role === 'host';
  SY.peer = null; SY.role = null; SY.code = ''; SY.status = ''; SY.hostAway = false;
  if (!quiet){ if (wasHost && !keepShare) X.LIB && X.LIB.shareOff(SY.hdocs); ss('host', null); ss('join', null); ss('token', null); ss('jtoken', null); ss('hdoc', null); SY.hdoc = null; SY.hdocs = []; saveH(); }
  ui();
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !SY.want) return;
  if (SY.peer && SY.peer.disconnected && !SY.peer.destroyed){ try { SY.peer.reconnect(); } catch(e){} }
  if (SY.role === 'guest' && !live().length){ if (SY.auto) autoAgain(); else join(SY.code, SY.token); }
});

// ===== 自動でつなぐ（同じアカウントの端末どうし。v1.0.85、v1.0.86 から同じ PDF なら資料 id が違ってもつながる）=====
// ログインしている端末で資料を開くと、アカウントの合言葉と資料の id から決まる「部屋」に入る。
// 部屋が空なら自分が待ち受け、先にいる端末があればそこへつなぐ（コード・許可の確認なし）。待ち受けの端末が資料を閉じたら、残った端末が待ち受けに替わる
const AUTO_ON = () => { try { return localStorage.getItem('inklink.auto') !== '0'; } catch(e){ return true; } };
const sha = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
SY.auto = null; let autoBusy = false, autoSkip = null;
const blobHash = new WeakMap(), fileHashKey = new Map();
async function hashBlob(b){
  if (!blobHash.has(b)) blobHash.set(b, (async () => {
    const M = 2 << 20, parts = b.size > 2 * M ? [b.slice(0, M), b.slice(b.size - M)] : [b];
    const bufs = await Promise.all(parts.map(x => x.arrayBuffer()));
    const all = new Uint8Array(bufs.reduce((n, x) => n + x.byteLength, 0) + 16); let o = 0; for (const x of bufs){ all.set(new Uint8Array(x), o); o += x.byteLength; }
    new DataView(all.buffer).setFloat64(o, b.size);
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', all))].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 32);
  })());
  return blobHash.get(b);
}
async function keyHashes(){   // 開いている資料の PDF（ページ順）：ファイルの呼び名 → 中身の印
  const o = {};
  for (const p of S.pages){ if (!p.src || p.src === 'blank') continue; const f = X.AS.files.get(p.src); if (!f || !f.blob || f.key in o) continue;
    try { o[f.key] = await hashBlob(f.blob); fileHashKey.set(f.key, o[f.key]); } catch(e){} }
  return o;
}
function autoWant(){
  const cl = window.CLOUD, id = X.AS.docId;
  return AUTO_ON() && cl && cl.email && id && S.pages.length && !SY.switching && !String(id).startsWith('sh_') ? id : null;
}
async function autoTick(){
  if (autoBusy || (SY.role && !SY.auto)) return;   // 手動で共有・参加しているときはそのまま
  const doc = autoWant();
  if (SY.auto && SY.auto.doc === doc) return;
  if (SY.auto) autoStop();
  if (!doc || autoSkip === doc) return;
  autoBusy = true;
  try { await autoStart(doc); } catch(e){ console.warn('auto', e); if (SY.auto && SY.auto.doc === doc && !SY.peer){ SY.auto = null; SY.want = false; SY.role = null; } }
  finally { autoBusy = false; }
}
function autoStop(){ SY.auto = null; stop(true); SY.docId = null; SY.base = null; SY.hdocs = []; SY.hdoc = null; }
function autoLeave(){ if (SY.auto){ autoSkip = SY.auto.doc; autoStop(); } }   // 手動の共有に切り替える・切断した：この資料では自動でつながない
function autoAgain(){ const a = SY.auto; if (!a || autoBusy) return; autoStop(); autoTick(); }   // 相手が見つからない：待ち受けからやり直す
async function autoStart(doc){
  const key = await window.CLOUD.linkKey().catch(() => null); if (!key) return;
  if (autoWant() !== doc || SY.role) return;
  const hs = await keyHashes(true); if (autoWant() !== doc || SY.role) return;
  const v = Object.values(hs), fp = v.length ? 'pdf:' + v.join(',') : 'id:' + doc;   // PDF の資料は中身で、PDF の無いノートは資料 id で
  const room = (await sha(key + '|doc|' + fp)).slice(0, 24), id = PREFIX + 'a' + room;
  SY.auto = {doc, id, hs}; SY.token = (await sha(key + '|tok')).slice(0, 20); SY.want = true; SY.code = ''; SY.status = ''; SY.docId = doc;
  try {
    const p = await newPeer(id);
    if (!SY.auto || SY.auto.id !== id){ p.destroy(); return; }
    SY.peer = p; SY.role = 'host'; SY.hdocs = [doc]; SY.hdoc = doc;
    p.on('connection', c => { if (SY.role === 'host') conn(c); });
  } catch(e){
    if (!SY.auto || SY.auto.id !== id) return;
    if (e.type !== 'unavailable-id'){ SY.auto = null; SY.want = false; return; }
    SY.role = 'guest';
    const p = await newPeer();
    if (!SY.auto || SY.auto.id !== id){ p.destroy(); return; }
    SY.peer = p;
    conn(p.connect(id, {reliable: true, serialization: 'binary'}));
  }
  ui();
}
SY.autoTick = autoTick;
setInterval(() => autoTick(), 3000);
addEventListener('margin:docopen', () => setTimeout(autoTick, 200));
addEventListener('margin:home', () => setTimeout(autoTick, 200));

// ===== 画面 =====
const btn = $('#bSync');
const pop = document.createElement('div'); pop.id = 'syncPop'; document.body.appendChild(pop);
let popOpen = false;
function joinURL(){ return location.origin + location.pathname + `?join=${SY.code}&t=${SY.token}`; }
const linkBox = () => `<div class="sy-link"><div class="sy-t">共有リンク</div>
  <div class="sy-row"><input id="syLink" readonly value="${esc(joinURL())}"><button class="tb primary" data-copy>コピー</button>${navigator.share ? '<button class="tb" data-share>送る</button>' : ''}</div>
  <div class="sy-d">メールやチャットで送ると、開いた人はすぐ参加して一緒に書き込めます。相手に送られるのは「共有するファイル」に選んだデータだけです。ほかのデータを開いている間は相手の画面は待機になります。</div></div>`;
// 共有するファイルを選ぶ（ホスト）
async function filesBox(){
  let list = []; try { list = X.LIB && X.LIB.listDocs ? await X.LIB.listDocs() : []; } catch(e){}
  const cur = X.AS.docId;
  if (cur && S.pages.length && !list.some(m => m.id === cur)) list.unshift({id: cur, title: S.fileName});
  const name = m => esc(String(m.title || '無題').replace(/\.pdf$/i, ''));
  return `<div class="sy-files"><div class="sy-t">共有するファイル <span>${SY.hdocs.length} 件</span></div>
    <div class="sy-d">チェックしたデータだけを相手に送ります。共有するファイルを開いている間だけ、相手にも表示されます。</div>
    <div class="sy-flist">${list.length ? list.map(m => `<label class="${m.id === cur ? 'cur' : ''}"><input type="checkbox" data-fid="${esc(m.id)}" ${SY.hdocs.includes(m.id) ? 'checked' : ''}><span>${name(m)}</span>${m.id === cur ? '<i>開いている</i>' : ''}</label>`).join('') : '<div class="sy-d">保存したデータがありません</div>'}</div></div>`;
}
async function setShared(id, on){
  if (on) addH(id); else { SY.hdocs = SY.hdocs.filter(x => x !== id); saveH(); X.LIB && X.LIB.shareOff([id]); }
  X.LIB && X.LIB.autosave(true);
  if (id !== X.AS.docId || !S.pages.length){ ui(); return; }
  const cs = live();
  if (on) for (const c of cs) SY.q = SY.q.then(() => sendFull(c)).catch(err => console.warn(err));   // 開いているデータを共有に加えた：相手に表示
  else { SY.base = null; SY.q = SY.q.then(() => cs.forEach(c => c.send({t: 'away'}))); }   // 共有をやめた：相手は待機
  ui();
}
const nameBox = () => `<div class="sy-name"><span>あなたの名前</span><input id="syName" maxlength="20" placeholder="${esc(devKind)}" value="${esc((() => { try { return localStorage.getItem('inklink.name') || ''; } catch(e){ return ''; } })())}"></div>`;
async function qrSVG(text){
  try { await loadScript(QRJS, () => window.qrcode); } catch(e){ return ''; }
  const q = qrcode(0, 'M'); q.addData(text); q.make();
  return q.createSvgTag({cellSize: 4, margin: 2, scalable: true});
}
function ui(){
  const n = live().length, on = n > 0;
  btn.classList.toggle('sy-on', on); btn.classList.toggle('sy-wait', !!SY.role && !on);
  const lbl = btn.querySelector('.lbl');
  if (lbl) lbl.textContent = on ? (n > 1 ? n + ' 人と共有中' : (live()[0].who || '接続中')) + (SY.hostAway || !localShared() ? '（待機）' : '') : SY.auto ? '待機中' : SY.role === 'host' ? '共有中' : SY.role === 'guest' ? '接続中…' : 'つなぐ';
  btn.title = on ? `${live().map(c => c.who).join('・')}とつながっています` : SY.auto ? '同じアカウントでこの資料を開いた端末を待っています' : 'PC と iPad・ほかの人と同時に編集する（共有リンク）';
  if (popOpen) renderPop();
  clearTimeout(ui._t); ui._t = setTimeout(() => { if (!S.pages.length && X.LIB) X.LIB.renderLib(); }, 300);   // 一覧の「共有中」表示
}
async function renderPop(){
  const n = live().length;
  let h = `<div class="sy-head"><b>つなぐ</b><button class="sy-x" data-x title="閉じる">×</button></div>`;
  const autoBox = `<label class="sy-auto"><input type="checkbox" id="syAuto" ${AUTO_ON() ? 'checked' : ''}> 同じアカウントの端末と自動でつなぐ</label>`;
  if (SY.auto){
    h += n ? `<div class="sy-state on"><i></i>${live().map(c => esc(c.who || '相手')).join('・')}とつながっています</div>
      <p class="sy-note">同じアカウントでこの資料を開いている端末です。どちらで書いても、すぐ両方に表示されます。</p>`
      : `<div class="sy-state wait"><i></i>同じアカウントでこの資料を開いた端末を待っています</div>
      <p class="sy-note">PC と iPad で同じアカウントにログインし、同じ資料を開くと自動でつながります。</p>`;
    if (n && localShared()) h += `<label class="sy-auto"><input type="checkbox" id="syFollow" ${SY.follow ? 'checked' : ''}> 相手がめくったページに付いていく</label>`;
    h += autoBox + `<div class="sy-btns"><button class="tb" data-stop>この資料では切断する</button><button class="tb" data-manual>ほかの人と共有する</button></div>`;
  } else if (n){
    h += `<div class="sy-state on"><i></i>${live().map(c => esc(c.who || '相手')).join('・')}とつながっています</div>
      <p class="sy-note">どちらの書き込みもすぐ相手に反映されます。保存はどちらの端末からでもできます。一覧に戻っても接続は切れません。</p>`;
    if (SY.role === 'guest' && SY.hostAway) h += `<div class="sy-state wait"><i></i>共有元は共有中のファイルを開いていません。開くと再開します</div>`;
    else if (SY.role === 'host' && !localShared()) h += S.pages.length
      ? `<div class="sy-state wait"><i></i>このデータは共有していません（相手には送られません）</div><div class="sy-btns"><button class="tb primary" data-addcur>このデータも共有する</button></div>`
      : `<div class="sy-state wait"><i></i>一覧を表示中です。共有するファイルを開くと、相手にも表示されます</div>`;
    else if (SY.role === 'guest' && !localShared()) h += `<div class="sy-state wait"><i></i>共有中のデータを開いていません</div><div class="sy-btns"><button class="tb primary" data-goshared>共有中のデータを開く</button></div>`;
    if (localShared()){
      const wh = [...SY.where].filter(([, pid]) => pageById(pid)).map(([who, pid]) => `${esc(who)}：${S.pages.findIndex(p => p.id === pid) + 1} ページ目`);
      h += `<div class="sy-follow"><label><input type="checkbox" id="syFollow" ${SY.follow ? 'checked' : ''}> 相手がめくったページに付いていく</label>
        ${wh.length ? `<div class="sy-d">いま見ているページ　${wh.join('　')}</div>` : ''}
        <div class="sy-d">「レーザー」ツールで指した所は相手の画面にも出ます。</div></div>`;
    }
    if (SY.role === 'host') h += await filesBox() + linkBox() + `<div class="sy-code sm">コード <b>${SY.code}</b></div>`;
    h += `<div class="sy-btns"><button class="tb" data-stop>切断する</button></div>`;
  } else if (SY.role === 'host'){
    h += `<p class="sy-note">もう一方の端末（iPad など）で very goodnote neo を開き、「つなぐ」でこのコードを入れてください。カメラで QR を読んでも開けます。</p>
      <div class="sy-code">${SY.code ? SY.code.replace(/(\d{3})(\d{3})/, '$1 $2') : '……'}</div>
      <div class="sy-qr" id="syQR"></div>
      ${SY.code ? await filesBox() + linkBox() : ''}
      <div class="sy-state wait"><i></i>${esc(SY.status || '相手を待っています')}</div>
      <div class="sy-btns"><button class="tb" data-stop>やめる</button></div>`;
  } else if (SY.role === 'guest'){
    h += `<div class="sy-state wait"><i></i>${esc(SY.status || 'つないでいます…')}</div>
      <div class="sy-btns"><button class="tb" data-stop>やめる</button></div>`;
  } else {
    const mj = X.AS.meta && X.AS.meta.join;
    h += `<p class="sy-note">PC と iPad、ほかの人とも同じデータに同時に書き込めます。端末どうしを直接つなぐので、PDF は外部のサーバーに保存されません。</p>
      ${nameBox()}
      ${window.CLOUD && window.CLOUD.email ? autoBox + (autoSkip && autoSkip === X.AS.docId && AUTO_ON() ? '<div class="sy-btns"><button class="tb" data-autore>この資料も自動でつなぐ</button></div>' : '') : '<p class="sy-d">Google アカウントでログインすると、同じアカウントの端末どうしは自動でつながります。</p>'}
      <div class="sy-card"><div class="sy-t">ファイルを選んで共有する</div><div class="sy-d">共有リンク・コード・QR を出します。${S.pages.length ? 'いま開いているデータが共有されます。' : ''}共有するファイルは、このあと一覧から選べます（選んだデータだけ相手に送ります）。</div><button class="tb primary" data-host>共有を始める</button></div>
      ${mj ? `<div class="sy-card"><div class="sy-t">共有元にもう一度つなぐ</div><div class="sy-d">このデータを受け取った相手（コード ${esc(mj.code)}）に、最新の内容をもらいます。</div><button class="tb" data-rejoin>つなぐ</button></div>` : ''}
      <div class="sy-card"><div class="sy-t">コードを入れてつなぐ</div><div class="sy-d">相手の画面に出ている 6 桁の数字。${S.pages.length ? 'いま開いているデータは一覧に残ります。' : ''}</div>
        <div class="sy-row"><input id="syCode" inputmode="numeric" maxlength="7" placeholder="123 456" autocomplete="off"><button class="tb primary" data-join>つなぐ</button></div></div>`;
    if (SY.status) h += `<div class="sy-state err">${esc(SY.status)}</div>`;
  }
  pop.innerHTML = h;
  if (SY.role === 'host' && !n && SY.code){ const svg = await qrSVG(joinURL()); const el = pop.querySelector('#syQR'); if (el) el.innerHTML = svg; }
}
function openPop(){
  popOpen = true; pop.classList.add('show');
  const r = btn.getBoundingClientRect();
  pop.style.top = (r.bottom + 8) + 'px';
  pop.style.left = Math.max(8, Math.min(innerWidth - 348, r.left)) + 'px';
  renderPop().then(() => pop.querySelector('#syCode')?.focus());
}
function closePop(){ popOpen = false; pop.classList.remove('show'); }
btn.onclick = e => { e.stopPropagation(); popOpen ? closePop() : openPop(); };
pop.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if ('x' in b.dataset) closePop();
  else if ('host' in b.dataset) host(X.AS.meta && X.AS.meta.share);
  else if ('rejoin' in b.dataset){ const mj = X.AS.meta && X.AS.meta.join; if (mj) join(mj.code, mj.token); }
  else if ('copy' in b.dataset){ copyLink(); }
  else if ('share' in b.dataset){ navigator.share({title: 'very goodnote neo：' + String(S.fileName || '').replace(/\.pdf$/i, ''), text: '一緒に書き込めます（very goodnote neo）', url: joinURL()}).catch(() => {}); }
  else if ('join' in b.dataset) join(pop.querySelector('#syCode').value);
  else if ('addcur' in b.dataset){ setShared(X.AS.docId, true); }
  else if ('goshared' in b.dataset){ const id = SY.sharedLocalId(); if (id) X.LIB.openDoc(id); closePop(); }
  else if ('stop' in b.dataset){ autoLeave(); stop(); toast('接続をやめました'); }
  else if ('manual' in b.dataset){ autoLeave(); ui(); }
  else if ('autore' in b.dataset){ autoSkip = null; autoTick(); }
});
async function copyLink(){
  const t = joinURL();
  try { await navigator.clipboard.writeText(t); toast('共有リンクをコピーしました'); }
  catch(e){ const el = pop.querySelector('#syLink'); if (el){ el.select(); document.execCommand('copy'); toast('共有リンクをコピーしました'); } }
}
pop.addEventListener('change', e => {
  if (e.target.dataset && e.target.dataset.fid){ setShared(e.target.dataset.fid, e.target.checked); return; }
  if (e.target.id === 'syAuto'){
    try { localStorage.setItem('inklink.auto', e.target.checked ? '1' : '0'); } catch(err){}
    autoSkip = null; if (e.target.checked) autoTick(); else if (SY.auto){ autoStop(); ui(); }
    return;
  }
  if (e.target.id !== 'syFollow') return;
  SY.follow = e.target.checked; ss('follow', SY.follow ? '1' : null);
  if (SY.follow){ const last = [...SY.where.values()].pop(); if (last && pageById(last) && last !== S.cur) scrollToPage(last); }
});
pop.addEventListener('input', e => { if (e.target.id === 'syName'){ try { localStorage.setItem('inklink.name', e.target.value.trim()); } catch(err){} } });
pop.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'syCode') join(e.target.value); e.stopPropagation(); });
addEventListener('pointerdown', e => { if (popOpen && !e.target.closest('#syncPop,#bSync,.sy-ask')) closePop(); });

function askAllow(name, cb){
  const d = document.createElement('div'); d.className = 'sy-ask';
  d.innerHTML = `<span><b>${esc(name)}</b> がつなごうとしています</span><button class="tb primary" data-y>許可</button><button class="tb" data-n>拒否</button>`;
  document.body.appendChild(d);
  d.querySelector('[data-y]').onclick = () => { d.remove(); cb(true); };
  d.querySelector('[data-n]').onclick = () => { d.remove(); cb(false); };
}
let progT = 0;
function progress(key){
  let el = $('#syProg');
  if (!key){ el && el.remove(); return; }
  const r = SY.recv.get(key); if (!r) return;
  if (!el){ el = document.createElement('div'); el.id = 'syProg'; document.body.appendChild(el); }
  const now = performance.now(); if (now - progT < 100 && r.got < r.n) return; progT = now;
  el.innerHTML = `<span>「${esc(r.name)}」を受け取り中</span><div class="bar"><i style="width:${Math.round(r.got / r.n * 100)}%"></i></div>`;
}

addEventListener('margin:switch', () => { flush(); SY.switching = true; });
addEventListener('margin:home', () => {
  SY.switching = false;
  flush(); SY.base = null;
  if (SY.role === 'host'){ const cs = live(); SY.q = SY.q.then(() => cs.forEach(c => c.send({t: 'away'}))); }
  ui();
});
addEventListener('margin:docopen', e => {
  const m = e.detail; SY.switching = false;
  if (!SY.role){ if (m && m.share && m.share.on) host(m.share); return; }
  const cs = live();
  if (SY.role === 'host'){
    if (!cs.length){ ui(); return; }
    if (!localShared()){ SY.base = null; SY.q = SY.q.then(() => cs.forEach(c => c.send({t: 'away'}))); }   // 共有していないデータ：相手には送らない
    else if (X.AS.docId === SY.hdoc && SY.docId){   // 同じデータを開き直した：相手の未送信の変更をもらって続ける
      SY.base = computeDiff(null).nb; SY.log = [];
      SY.q = SY.q.then(() => cs.forEach(c => c.send({t: 'back', docId: SY.docId})));
    } else for (const c of cs) SY.q = SY.q.then(() => sendFull(c)).catch(err => console.warn(err));   // 共有する別のファイル：相手にも表示
  } else if (localShared()){ for (const c of cs) SY.q = SY.q.then(() => c.send({t: 'need'})); }   // 共有中のデータに戻った：最新をもらう
  ui();
});
// 起動時：URL の ?join= または、再読み込み前の接続を続ける（保存したデータを開き終えてから）
(async () => {
  const q = new URLSearchParams(location.search);
  if (q.has('new')) for (const k of ['join', 'jtoken', 'host', 'token', 'hdoc', 'hdocs']) ss(k, null);   // ?new：前の共有も続けない
  if (q.get('join')){
    ss('join', q.get('join')); ss('jtoken', q.get('t') || '');
    history.replaceState(null, '', location.pathname);
  }
  ui();
  try { await (X.LIB && X.LIB.ready); } catch(e){}
  if (SY.role) return;
  if (ss('join')) join(ss('join'), ss('jtoken') || '');
  else if (ss('host')) host();
})();
})();
