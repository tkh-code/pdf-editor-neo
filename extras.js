// very goodnote neo 追加機能：タグ・ノート間リンク（バックリンク）・タスクとカレンダー・録音と手書きの同期再生・Markdown/テキスト書き出し・一覧の検索
// データはこの端末の IndexedDB（meta:<id> の tags / links / dlinks / tasks / recs / text、録音は audio:<recId>）。共有相手には送らない。
(() => {
'use strict';
const X = window.NBX; if (!X) return;
const {AS, IDB} = X, LIB = X.LIB;
const SVGI = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
const IC = {
  note: SVGI('<path d="M4 4h12l4 4v12H4z"/><path d="M8 10h8M8 14h8M8 18h5"/>'),
  mic: SVGI('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
  tag: SVGI('<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.3"/>'),
  link: SVGI('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
  play: SVGI('<path d="M7 4v16l13-8z" fill="currentColor"/>'),
  pause: SVGI('<path d="M7 4h3v16H7zM14 4h3v16h-3z" fill="currentColor"/>'),
};
const pad2 = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const fmtT = s => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${pad2(s % 60)}`; };
const title = m => String((m && (m.title || m.fileName)) || '無題').replace(/\.pdf$/i, '');
const uid = () => 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const TEXTY = new Set(['text', 'note', 'callout', 'issue', 'stamp', 'edittext']);

// ===== メタ情報（一覧用のデータ）の読み書き =====
async function allMetas(){
  const out = [];
  for (const k of await IDB.keys()) if (String(k).startsWith('meta:')){ const m = await IDB.get(k); if (m && m.id) out.push(m); }
  return out.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
}
async function curMeta(){
  if (!S.pages.length) return null;
  if (!AS.docId) await LIB.ensureId();
  return AS.meta;
}
async function putMeta(m){
  if (!m || !m.id) return;
  if (AS.meta && AS.meta.id === m.id && AS.meta !== m){ Object.assign(AS.meta, {tags:m.tags, links:m.links, tasks:m.tasks, recs:m.recs}); m = AS.meta; }
  await IDB.put('meta:' + m.id, m);
}
async function getMeta(id){ return (AS.meta && AS.meta.id === id) ? AS.meta : await IDB.get('meta:' + id); }

// ===== ページの文字・[[リンク]]・メモのタスク =====
const LINK_RE = /\[\[([^\]\n]+?)\]\]/g;
function pageTexts(p){ return p.anns.filter(a => TEXTY.has(a.type) && String(a.text || '').trim()).map(a => a); }
function docText(pages){ return pages.map(p => pageTexts(p).map(a => a.text).join('\n')).join('\n').slice(0, 20000); }
function derivedLinks(pages){
  const out = [];
  pages.forEach((p, i) => { for (const a of pageTexts(p)){ for (const m of String(a.text).matchAll(LINK_RE)){ const [name, pg] = m[1].split('#'); out.push({pid:p.id, n:i + 1, aid:a.id, name:name.trim(), page:pg ? parseInt(pg, 10) || null : null}); } } });
  return out;
}
const TASK_RE = /^\s*(?:[□☐]|- ?\[ ?\]|TODO[:：]?|ToDo[:：]?|todo[:：]?)\s*(.+)$/;
const DONE_RE = /^\s*(?:[☑✓✔■]|- ?\[[xX]\]|DONE[:：]?)\s*(.+)$/;
function parseDue(s){
  const now = new Date(); let m;
  if ((m = s.match(/(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?/))) return `${m[1]}-${pad2(m[2])}-${pad2(m[3])}`;
  if ((m = s.match(/(?<!\d)(\d{1,2})[\/月](\d{1,2})日?(?!\d)/))){ let y = now.getFullYear(); const d = new Date(y, m[1] - 1, m[2]); if (d < new Date(now.getFullYear(), now.getMonth(), now.getDate() - 60)) y++; return `${y}-${pad2(m[1])}-${pad2(m[2])}`; }
  if (/今日/.test(s)) return ymd(now);
  if (/明日/.test(s)){ const d = new Date(now); d.setDate(d.getDate() + 1); return ymd(d); }
  return '';
}
function parseTime(s){ const m = s.match(/(?<!\d)([01]?\d|2[0-3])[:：時]([0-5]\d)?分?/); return m && /[:：時]/.test(m[0]) ? `${pad2(m[1])}:${m[2] || '00'}` : ''; }
function memoTasks(pages){
  const out = [];
  pages.forEach((p, i) => { for (const a of pageTexts(p)) for (const line of String(a.text).split('\n')){
    let m, done = false;
    if ((m = line.match(TASK_RE))) done = false; else if ((m = line.match(DONE_RE))) done = true; else continue;
    out.push({text:m[1].trim(), done, due:parseDue(m[1]), time:parseTime(m[1]), pid:p.id, n:i + 1, aid:a.id});
  } });
  return out;
}
// 開いているデータの検索用の文字・[[リンク]] を一覧用データに入れておく
let lastIdx = '';
async function refreshIndex(){
  if (!S.pages.length || !AS.meta || AS.off) return;
  const text = docText(S.pages), dl = derivedLinks(S.pages).map(o => ({pid:o.pid, n:o.n, name:o.name, page:o.page}));
  const sig = AS.meta.id + '|' + text + '|' + JSON.stringify(dl);
  if (sig === lastIdx) return;
  lastIdx = sig; AS.meta.text = text; AS.meta.dlinks = dl;
  await IDB.put('meta:' + AS.meta.id, AS.meta).catch(() => {});
}
setInterval(() => { refreshIndex().catch(() => {}); }, 5000);

// ===== 見た目 =====
const css = document.createElement('style');
css.textContent = `
#nxPanel{position:fixed;right:10px;top:100px;width:360px;max-width:calc(100vw - 20px);max-height:calc(100vh - 150px);display:none;flex-direction:column;background:var(--panel,#fff);border:1px solid var(--line,#e4e7ec);border-radius:12px;box-shadow:0 10px 30px rgba(20,25,40,.18);z-index:60;font-size:13px;color:var(--text,#1c2230)}
#nxPanel.show{display:flex}
#nxPanel .nx-h{display:flex;align-items:center;gap:4px;padding:8px 8px 0 12px}
#nxPanel .nx-h b{flex:1;font-size:14px}
#nxPanel .nx-x{border:0;background:none;font-size:18px;cursor:pointer;color:var(--muted,#6b7385);padding:2px 8px}
#nxPanel .nx-tabs{display:flex;gap:2px;padding:6px 8px;border-bottom:1px solid var(--line,#e4e7ec);flex-wrap:wrap}
#nxPanel .nx-tabs button{border:0;background:none;padding:5px 9px;border-radius:7px;cursor:pointer;font:inherit;color:var(--muted,#6b7385)}
#nxPanel .nx-tabs button.on{background:var(--accent-weak,#eceeff);color:var(--accent,#4a50d8);font-weight:600}
#nxPanel .nx-b{overflow:auto;padding:10px 12px 14px;-webkit-overflow-scrolling:touch}
#nxPanel h4{margin:12px 0 6px;font-size:12px;color:var(--muted,#6b7385);font-weight:600}
#nxPanel h4:first-child{margin-top:0}
.nx-row{display:flex;align-items:center;gap:6px;padding:5px 4px;border-radius:7px}
.nx-row:hover{background:rgba(74,80,216,.06)}
.nx-row .g{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer}
.nx-row .s{color:var(--muted,#6b7385);font-size:11.5px;white-space:nowrap}
.nx-row.done .g{text-decoration:line-through;color:var(--muted,#6b7385)}
.nx-row.over .s{color:#d0342c;font-weight:600}
.nx-btn{border:1px solid var(--line2,#d3d8e0);background:#fff;border-radius:7px;padding:4px 9px;cursor:pointer;font:inherit;font-size:12px;color:inherit;white-space:nowrap}
.nx-btn:hover{border-color:var(--accent,#4a50d8);color:var(--accent,#4a50d8)}
.nx-btn.pri{background:var(--accent,#4a50d8);border-color:var(--accent,#4a50d8);color:#fff}
.nx-ib{border:0;background:none;cursor:pointer;color:var(--muted,#6b7385);padding:2px 5px;font-size:13px;border-radius:5px}
.nx-ib:hover{color:#d0342c;background:#fdeeee}
.nx-in{border:1px solid var(--line2,#d3d8e0);border-radius:7px;padding:5px 8px;font:inherit;min-width:0}
.nx-form{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}
.nx-form .nx-in{flex:1}
.nx-none{color:var(--muted,#6b7385);font-size:12px;padding:4px 2px;line-height:1.6}
.nx-tag{display:inline-flex;align-items:center;gap:3px;background:#eef6ff;color:#1f5fa8;border-radius:999px;padding:2px 9px;margin:2px 3px 2px 0;font-size:12px;cursor:pointer;border:0;font-family:inherit}
.nx-tag i{font-style:normal;opacity:.6}
.nx-tag.on{background:#1f5fa8;color:#fff}
.nx-tag button{border:0;background:none;color:inherit;cursor:pointer;padding:0 0 0 2px;font-size:12px}
.nx-sug{display:flex;flex-wrap:wrap;margin-top:4px}
.nx-sug .nx-tag{background:#f2f3f6;color:#4a5263}
.nx-chk{width:16px;height:16px;accent-color:var(--accent,#4a50d8);flex:none;cursor:pointer}
.nx-chip{position:absolute;z-index:6;transform:translate(-50%,-50%);display:inline-flex;align-items:center;gap:4px;background:#fff;border:1.5px solid #2f7bd6;color:#1f5fa8;border-radius:999px;padding:3px 10px 3px 7px;font-size:12px;box-shadow:0 2px 6px rgba(20,60,120,.18);cursor:pointer;white-space:nowrap;touch-action:none;user-select:none;-webkit-user-select:none}
.nx-chip svg{width:13px;height:13px}
.nx-chip:hover{background:#eef6ff}
#nxRec.rec{color:#fff;background:#d0342c;border-color:#d0342c}
#nxRec.rec svg{animation:nxp 1.2s infinite}
@keyframes nxp{50%{opacity:.35}}
#nxPlayer{position:fixed;left:50%;bottom:92px;transform:translateX(-50%);display:none;align-items:center;gap:8px;background:#1f2433;color:#fff;border-radius:14px;padding:8px 12px;box-shadow:0 10px 30px rgba(0,0,0,.3);z-index:61;font-size:12.5px;max-width:calc(100vw - 20px)}
#nxPlayer.show{display:flex}
#nxPlayer button{border:0;background:none;color:#fff;cursor:pointer;padding:4px 6px;border-radius:7px;font:inherit}
#nxPlayer button:hover{background:rgba(255,255,255,.12)}
#nxPlayer .pp{width:34px;height:34px;border-radius:50%;background:#fff;color:#1f2433;display:grid;place-items:center}
#nxPlayer .pp:hover{background:#e6e8ef}
#nxPlayer .pp svg{width:16px;height:16px}
#nxPlayer input[type=range]{width:min(320px,40vw);accent-color:#7aa7ff}
#nxPlayer select{background:#2b3144;color:#fff;border:0;border-radius:6px;padding:3px 4px;font:inherit;max-width:150px}
#nxPlayer label{display:flex;align-items:center;gap:4px;white-space:nowrap;cursor:pointer}
#nxPlayer .tm{font-variant-numeric:tabular-nums;white-space:nowrap}
.page.nx-tap{cursor:pointer}
.ann.nx-fut{opacity:.18;transition:opacity .15s}
.ann.nx-now{filter:drop-shadow(0 0 3px #4a8cff) drop-shadow(0 0 2px #4a8cff)}
.nx-lib{margin:0 0 10px}
.nx-lib .nx-sb{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0}
.nx-lib .nx-sb input{flex:1;min-width:200px;max-width:420px;border:1px solid var(--line2,#d3d8e0);border-radius:9px;padding:7px 11px;font:inherit;background:#fff}
.nx-lib .nx-tags{display:flex;flex-wrap:wrap;align-items:center;gap:2px}
.nx-tasks{background:var(--panel,#fff);border:1px solid var(--line,#e4e7ec);border-radius:12px;padding:10px 12px;margin:8px 0}
.nx-tasks .hd{display:flex;align-items:center;gap:8px;margin-bottom:4px}
.nx-tasks .hd b{flex:1;font-size:13px}
.lib-item .nx-ctags{margin-top:3px;line-height:1.2}
.lib-item .nx-ctags .nx-tag{font-size:10.5px;padding:1px 7px}
.lib-item.nx-hide{display:none}
.lib-item .nx-hit{font-size:11px;color:var(--muted,#6b7385);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lib-item .nx-hit mark{background:#fff1a8;color:inherit}
`;
document.head.appendChild(css);

// ===== ツールバーのボタン（ノート。録音は v1.0.87 で外した） =====
function addButtons(){
  const after = document.getElementById('bIssues'); if (!after || document.getElementById('nxOpen')) return;
  const b1 = document.createElement('button'); b1.className = 'tb'; b1.id = 'nxOpen'; b1.title = 'このノートのタグ・リンク・タスク・書き出し';
  b1.innerHTML = IC.note + '<span class="lbl">ノート情報</span>';
  const b2 = document.createElement('button'); b2.className = 'tb'; b2.id = 'nxRec'; b2.title = '録音（録音中に書いた線をタップすると、その時の音声を再生できます）';
  b2.innerHTML = IC.mic + '<span class="lbl">録音</span>';
  after.after(b1);   // 録音のボタンは v1.0.87 で外した（録音は使わない）
  b1.onclick = () => togglePanel();
  b2.onclick = () => R.mr ? stopRec() : startRec();
}
addButtons();

// ===== ノートのパネル =====
const panel = document.createElement('div'); panel.id = 'nxPanel';
panel.innerHTML = `<div class="nx-h"><b>ノート</b><button class="nx-x" title="閉じる">×</button></div>
<div class="nx-tabs"><button data-t="tags">タグ</button><button data-t="links">リンク</button><button data-t="tasks">タスク</button><button data-t="export">書き出し</button></div>
<div class="nx-b"></div>`;
document.body.appendChild(panel);
let tab = 'tags'; try { tab = localStorage.getItem('nx.tab') || 'tags'; if (tab === 'recs') tab = 'tags'; } catch(e){}
panel.querySelector('.nx-x').onclick = () => togglePanel(false);
panel.querySelector('.nx-tabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; tab = b.dataset.t; try { localStorage.setItem('nx.tab', tab); } catch(e){} renderPanel(); };
function togglePanel(on){
  on = on === undefined ? !panel.classList.contains('show') : on;
  if (on && !S.pages.length){ toast('ノートか PDF を開いてから使えます'); return; }
  if (on){ const tb = document.getElementById('toolbar'); if (tb){ const b = tb.getBoundingClientRect().bottom; panel.style.top = Math.round(b + 8) + 'px'; panel.style.maxHeight = `calc(100vh - ${Math.round(b + 60)}px)`; } }
  panel.classList.toggle('show', on);
  document.getElementById('nxOpen')?.classList.toggle('on', on);
  if (on) renderPanel();
}
function openPanel(t){ tab = t; togglePanel(true); }
addEventListener('margin:home', () => togglePanel(false));
addEventListener('margin:docopen', () => { lastIdx = ''; if (panel.classList.contains('show')) setTimeout(renderPanel, 50); setTimeout(() => S.pages.forEach(p => drawChips(p)), 80); });

async function renderPanel(){
  if (!panel.classList.contains('show')) return;
  panel.querySelectorAll('.nx-tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === tab));
  const body = panel.querySelector('.nx-b');
  const m = await curMeta(); if (!m){ body.innerHTML = '<div class="nx-none">ノートを開いてください。</div>'; return; }
  const fn = {tags:panelTags, links:panelLinks, tasks:panelTasks, recs:panelRecs, export:panelExport}[tab] || panelTags;
  await fn(body, m);
}

// ---- タグ ----
const normTag = t => String(t || '').replace(/^#/, '').replace(/[,、\s]+/g, '').trim().slice(0, 30);
async function tagCounts(list){ const c = new Map(); for (const m of list || await allMetas()) for (const t of (m.tags || [])) c.set(t, (c.get(t) || 0) + 1); return [...c].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ja')); }
async function panelTags(body, m){
  const tags = m.tags || [], all = await tagCounts();
  body.innerHTML = `<h4>このノートのタグ</h4>
    <div>${tags.length ? tags.map(t => `<span class="nx-tag">#${esc(t)}<button data-rm="${esc(t)}" title="外す">×</button></span>`).join('') : '<span class="nx-none">まだありません</span>'}</div>
    <div class="nx-form"><input class="nx-in" id="nxTagIn" placeholder="タグを入力して Enter（例：日吉津、打合せ）" list="nxTagList"><button class="nx-btn pri" id="nxTagAdd">追加</button></div>
    <datalist id="nxTagList">${all.map(([t]) => `<option value="${esc(t)}">`).join('')}</datalist>
    ${all.filter(([t]) => !tags.includes(t)).length ? `<h4>よく使うタグ</h4><div class="nx-sug">${all.filter(([t]) => !tags.includes(t)).slice(0, 24).map(([t, n]) => `<button class="nx-tag" data-add="${esc(t)}">#${esc(t)} <i>${n}</i></button>`).join('')}</div>` : ''}
    <div class="nx-none" style="margin-top:10px">タグはフォルダとは別の分類です。1 つのノートに何個でも付けられ、最初の画面でタグごとに絞り込めます。</div>`;
  const add = async t => { t = normTag(t); if (!t) return; m.tags = [...new Set([...(m.tags || []), t])]; await putMeta(m); renderPanel(); };
  body.querySelector('#nxTagIn').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing){ e.preventDefault(); add(e.target.value); } };
  body.querySelector('#nxTagAdd').onclick = () => add(body.querySelector('#nxTagIn').value);
  body.onclick = async e => {
    const a = e.target.closest('[data-add]'); if (a) return add(a.dataset.add);
    const r = e.target.closest('[data-rm]'); if (r){ m.tags = (m.tags || []).filter(t => t !== r.dataset.rm); await putMeta(m); renderPanel(); }
  };
}

// ---- リンク・バックリンク ----
function resolveName(metas, name){ const k = String(name).trim().toLowerCase(); return metas.find(m => title(m).toLowerCase() === k) || null; }
async function backlinks(m, metas){
  const me = title(m).toLowerCase(), out = [];
  for (const o of metas){
    if (o.id === m.id) continue;
    for (const l of (o.links || [])) if (l.to === m.id) out.push({from:o, n:l.n, kind:'リンク', toPid:l.toPid, toN:l.toN});
    for (const l of (o.dlinks || [])) if (String(l.name).trim().toLowerCase() === me) out.push({from:o, n:l.n, kind:'[[ ]]', toN:l.page});
  }
  return out;
}
async function gotoDoc(id, pid, n){
  if (id !== AS.docId || !S.pages.length){ await LIB.openDoc(id); await new Promise(r => setTimeout(r, 180)); }
  const p = (pid && S.pages.find(q => q.id === pid)) || (n && S.pages[n - 1]);
  if (p) scrollToPage(p.id);
}
async function panelLinks(body, m){
  await refreshIndex();
  const metas = await allMetas(), cur = S.pages.findIndex(p => p.id === S.cur) + 1 || 1;
  const outs = (m.links || []).map(l => ({...l, tm:metas.find(o => o.id === l.to)}));
  const ders = derivedLinks(S.pages).map(l => ({...l, tm:resolveName(metas, l.name)}));
  const backs = await backlinks(m, metas);
  const others = metas.filter(o => o.id !== m.id);
  body.innerHTML = `<h4>このページ（${cur} ページ）から別のノートへリンク</h4>
    <div class="nx-form"><select class="nx-in" id="nxLnTo">${others.length ? others.map(o => `<option value="${esc(o.id)}">${esc(title(o))}</option>`).join('') : '<option value="">ほかのノートがありません</option>'}</select>
    <input class="nx-in" id="nxLnPg" type="number" min="1" placeholder="ページ" style="flex:0 0 64px"><button class="nx-btn pri" id="nxLnAdd">リンクを置く</button></div>
    <div class="nx-none">ページの見えている中央にリンクのしるしを置きます（ドラッグで移動、押すと開く）。文字の中に <b>[[ノート名]]</b> や <b>[[ノート名#3]]</b> と書いてもリンクになります。</div>
    <h4>このノートからのリンク</h4>
    ${outs.length || ders.length ? outs.map(l => `<div class="nx-row"><span class="s">${l.n || ''}p</span><span class="g" data-go="${esc(l.to)}" data-gn="${l.toN || ''}" data-gp="${esc(l.toPid || '')}">→ ${esc(l.tm ? title(l.tm) : '（削除されたノート）')}${l.toN ? ` ・${l.toN}p` : ''}</span><button class="nx-ib" data-here="${esc(l.pid)}" title="しるしの場所へ">◎</button><button class="nx-ib" data-rm="${esc(l.id)}" title="リンクを消す">×</button></div>`).join('')
      + ders.map(l => `<div class="nx-row"><span class="s">${l.n}p</span><span class="g" ${l.tm ? `data-go="${esc(l.tm.id)}" data-gn="${l.page || ''}"` : ''}>[[${esc(l.name)}${l.page ? '#' + l.page : ''}]] ${l.tm ? '' : '<span class="s">（同じ名前のノートがありません）</span>'}</span></div>`).join('')
      : '<div class="nx-none">まだありません</div>'}
    <h4>このノートへのリンク（バックリンク）</h4>
    ${backs.length ? backs.map(b => `<div class="nx-row"><span class="g" data-go="${esc(b.from.id)}" data-gn="${b.n || ''}">← ${esc(title(b.from))}・${b.n || '?'}p</span><span class="s">${esc(b.kind)}</span></div>`).join('') : '<div class="nx-none">ほかのノートからのリンクはまだありません</div>'}`;
  body.onclick = async e => {
    if (e.target.closest('#nxLnAdd')){
      const to = body.querySelector('#nxLnTo').value; if (!to) return;
      const p = pageById(S.cur) || S.pages[0], [x, y] = visibleCenter(p), toN = parseInt(body.querySelector('#nxLnPg').value, 10) || null;
      m.links = [...(m.links || []), {id:uid(), pid:p.id, n:S.pages.indexOf(p) + 1, x, y, to, toN}];
      await putMeta(m); drawChips(p); renderPanel(); toast('リンクを置きました'); return;
    }
    const g = e.target.closest('[data-go]'); if (g){ gotoDoc(g.dataset.go, g.dataset.gp, parseInt(g.dataset.gn, 10) || null); return; }
    const h = e.target.closest('[data-here]'); if (h){ scrollToPage(h.dataset.here); return; }
    const r = e.target.closest('[data-rm]'); if (r){ const l = (m.links || []).find(x => x.id === r.dataset.rm); m.links = (m.links || []).filter(x => x.id !== r.dataset.rm); await putMeta(m); const p = l && pageById(l.pid); p && drawChips(p); renderPanel(); }
  };
}
// ページの上のリンクのしるし
const metaTitles = new Map();
async function titleOf(id){ if (!metaTitles.has(id)){ const o = await IDB.get('meta:' + id).catch(() => null); metaTitles.set(id, o ? title(o) : '（削除されたノート）'); setTimeout(() => metaTitles.delete(id), 30000); } return metaTitles.get(id); }
async function drawChips(p, el){
  el = el || pageEl(p.id); if (!el) return;
  el.querySelectorAll(':scope > .nx-chip').forEach(c => c.remove());
  const links = ((AS.meta && AS.meta.links) || []).filter(l => l.pid === p.id); if (!links.length) return;
  for (const l of links){
    const c = document.createElement('div'); c.className = 'nx-chip'; c.dataset.lid = l.id;
    c.style.left = l.x * S.zoom + 'px'; c.style.top = l.y * S.zoom + 'px';
    c.innerHTML = IC.link + '<span></span>'; c.querySelector('span').textContent = (await titleOf(l.to)) + (l.toN ? ` ・${l.toN}p` : '');
    c.title = '押すと開く・ドラッグで移動';
    el.appendChild(c);
  }
}
document.addEventListener('pointerdown', e => {
  const c = e.target.closest && e.target.closest('.nx-chip'); if (!c) return;
  e.preventDefault(); e.stopPropagation();
  const l = ((AS.meta && AS.meta.links) || []).find(x => x.id === c.dataset.lid); if (!l) return;
  const pel = c.parentElement, x0 = e.clientX, y0 = e.clientY, lx = l.x, ly = l.y; let moved = false;
  const mv = ev => { const dx = (ev.clientX - x0) / S.zoom, dy = (ev.clientY - y0) / S.zoom; if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return; moved = true; l.x = lx + dx; l.y = ly + dy; c.style.left = l.x * S.zoom + 'px'; c.style.top = l.y * S.zoom + 'px'; };
  const up = () => { removeEventListener('pointermove', mv, true); removeEventListener('pointerup', up, true); if (moved) putMeta(AS.meta); else gotoDoc(l.to, l.toPid, l.toN); };
  addEventListener('pointermove', mv, true); addEventListener('pointerup', up, true);
  void pel;
}, true);

// ---- タスク ----
function taskRow(t, extra){
  const today = ymd(new Date()), over = !t.done && t.due && t.due < today;
  return `<div class="nx-row${t.done ? ' done' : ''}${over ? ' over' : ''}"><input type="checkbox" class="nx-chk" data-tk="${esc(t.id || '')}" ${t.done ? 'checked' : ''} ${t.id ? '' : 'disabled'}>
    <span class="g" ${t.pid ? `data-pg="${esc(t.pid)}"` : ''} title="${esc(t.text)}">${esc(t.text)}</span>
    <span class="s">${t.due ? dueLabel(t.due) + (t.time ? ' ' + t.time : '') : ''}</span>${extra || ''}</div>`;
}
function dueLabel(d){
  const t = new Date(), td = ymd(t); t.setDate(t.getDate() + 1); const tm = ymd(t);
  if (d === td) return '今日'; if (d === tm) return '明日';
  const [y, mo, da] = d.split('-').map(Number); const w = '日月火水木金土'[new Date(y, mo - 1, da).getDay()];
  return `${y !== new Date().getFullYear() ? y + '/' : ''}${mo}/${da}(${w})`;
}
async function panelTasks(body, m){
  const tasks = (m.tasks || []).slice().sort((a, b) => (a.done - b.done) || ((a.due || '9') < (b.due || '9') ? -1 : (a.due || '9') > (b.due || '9') ? 1 : 0));
  const memo = memoTasks(S.pages).filter(t => !(m.tasks || []).some(x => x.aid === t.aid && x.text === t.text));
  body.innerHTML = `<div class="nx-form"><input class="nx-in" id="nxTkTx" placeholder="タスク（例：構造図を送る）" style="flex:1 1 100%">
      <input class="nx-in" id="nxTkDue" type="date" style="flex:1"><input class="nx-in" id="nxTkTm" type="time" style="flex:0 0 100px"><button class="nx-btn pri" id="nxTkAdd">追加</button></div>
    <h4>タスク（${tasks.filter(t => !t.done).length} 件が未完了）</h4>
    ${tasks.length ? tasks.map(t => taskRow(t, `<button class="nx-ib" data-cal="${esc(t.id)}" title="Google カレンダーに追加">📅</button><button class="nx-ib" data-rm="${esc(t.id)}" title="消す">×</button>`)).join('') : '<div class="nx-none">まだありません</div>'}
    ${memo.length ? `<h4>メモの中のタスク（□・TODO で始まる行）</h4>${memo.map((t, i) => taskRow(t, `<button class="nx-btn" data-memo="${i}">追加</button>`)).join('')}${memo.length > 1 ? '<div style="margin-top:6px"><button class="nx-btn" data-memoall>すべて追加</button></div>' : ''}` : ''}
    <div class="nx-form" style="margin-top:12px"><button class="nx-btn" id="nxIcs">カレンダーに書き出す（.ics）</button></div>
    <div class="nx-none">.ics は Outlook・Google カレンダー・iPad のカレンダーに読み込めます。📅 で 1 件ずつ Google カレンダーに登録できます。文字の追加で「□ 12/10 図面提出」のように書くと、日付つきのタスクとして拾います。</div>`;
  const today = ymd(new Date()); body.querySelector('#nxTkDue').min = '';
  void today;
  const addTask = async t => { m.tasks = [...(m.tasks || []), {id:uid(), done:false, created:Date.now(), pid:S.cur, ...t}]; await putMeta(m); };
  body.querySelector('#nxTkTx').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing){ e.preventDefault(); body.querySelector('#nxTkAdd').click(); } };
  body.onclick = async e => {
    if (e.target.closest('#nxTkAdd')){
      const tx = body.querySelector('#nxTkTx').value.trim(); if (!tx) return;
      await addTask({text:tx, due:body.querySelector('#nxTkDue').value || parseDue(tx), time:body.querySelector('#nxTkTm').value || parseTime(tx)}); renderPanel(); return;
    }
    const mm = e.target.closest('[data-memo]'); if (mm){ const t = memo[+mm.dataset.memo]; await addTask({text:t.text, due:t.due, time:t.time, done:t.done, pid:t.pid, aid:t.aid}); renderPanel(); return; }
    if (e.target.closest('[data-memoall]')){ for (const t of memo) await addTask({text:t.text, due:t.due, time:t.time, done:t.done, pid:t.pid, aid:t.aid}); renderPanel(); return; }
    const ck = e.target.closest('[data-tk]'); if (ck && ck.dataset.tk){ const t = (m.tasks || []).find(x => x.id === ck.dataset.tk); if (t){ t.done = ck.checked; t.doneAt = ck.checked ? Date.now() : null; await putMeta(m); setTimeout(renderPanel, 150); } return; }
    const rm = e.target.closest('[data-rm]'); if (rm){ m.tasks = (m.tasks || []).filter(x => x.id !== rm.dataset.rm); await putMeta(m); renderPanel(); return; }
    const cal = e.target.closest('[data-cal]'); if (cal){ const t = (m.tasks || []).find(x => x.id === cal.dataset.cal); if (t) window.open(gcalURL(t, title(m)), '_blank', 'noopener'); return; }
    const pg = e.target.closest('[data-pg]'); if (pg && pageById(pg.dataset.pg)) scrollToPage(pg.dataset.pg);
    if (e.target.closest('#nxIcs')) downloadICS([{m, tasks:m.tasks || []}], title(m));
  };
}
function icsEsc(s){ return String(s).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, c => '\\' + c); }
function icsDate(t){
  const d = t.due.replace(/-/g, '');
  if (!t.time) { const n = new Date(t.due + 'T00:00:00'); n.setDate(n.getDate() + 1); return [`DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${ymd(n).replace(/-/g, '')}`]; }
  const s = new Date(`${t.due}T${t.time}:00`), e = new Date(s.getTime() + 3600e3), f = x => `${x.getFullYear()}${pad2(x.getMonth() + 1)}${pad2(x.getDate())}T${pad2(x.getHours())}${pad2(x.getMinutes())}00`;
  return [`DTSTART;TZID=Asia/Tokyo:${f(s)}`, `DTEND;TZID=Asia/Tokyo:${f(e)}`];
}
function buildICS(groups){
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//very goodnote neo//JA', 'CALSCALE:GREGORIAN',
    'BEGIN:VTIMEZONE', 'TZID:Asia/Tokyo', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0900', 'TZOFFSETTO:+0900', 'TZNAME:JST', 'END:STANDARD', 'END:VTIMEZONE'];
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  let n = 0;
  for (const {m, tasks} of groups) for (const t of tasks){
    if (!t.due || t.done) continue; n++;
    L.push('BEGIN:VEVENT', `UID:${t.id}@verygoodnote`, `DTSTAMP:${stamp}`, ...icsDate(t), `SUMMARY:${icsEsc(t.text)}`, `DESCRIPTION:${icsEsc('very goodnote neo「' + title(m) + '」のタスク')}`, 'END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return {text:L.join('\r\n'), n};
}
async function downloadICS(groups, name){
  const {text, n} = buildICS(groups);
  if (!n) return toast('期日のある未完了のタスクがありません');
  await saveBlob(name + '_タスク.ics', async () => new Blob([text], {type:'text/calendar'}), {description:'カレンダー', accept:{'text/calendar':['.ics']}});
}
function gcalURL(t, docTitle){
  let dates = '';
  if (t.due){ const [s, e] = icsDate(t).map(x => x.split(':').pop()); dates = `&dates=${s}/${e}`; }
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(t.text)}${dates}&details=${encodeURIComponent('very goodnote neo「' + docTitle + '」のタスク')}&ctz=Asia/Tokyo`;
}

// ===== 録音と手書きの同期 =====
const R = {mr:null, id:null, t0:0, at:0, chunks:[], seen:null, timer:0, stream:null};
function pickMime(){ for (const t of ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg']) if (window.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) return t; return ''; }
async function startRec(){
  if (!S.pages.length) return toast('ノートか PDF を開いてから録音できます');
  if (!navigator.mediaDevices || !window.MediaRecorder) return toast('このブラウザでは録音できません');
  let stream; try { stream = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true, noiseSuppression:true}}); }
  catch(e){ return toast('マイクを使えません（ブラウザの許可を確認してください）', 4000); }
  const m = await curMeta(); if (!m){ stream.getTracks().forEach(t => t.stop()); return; }
  const mime = pickMime();
  R.mr = new MediaRecorder(stream, mime ? {mimeType:mime} : undefined); R.stream = stream;
  R.id = uid(); R.docId = m.id; R.t0 = performance.now(); R.at = Date.now(); R.chunks = [];
  R.seen = new Set(); for (const p of S.pages) for (const a of p.anns) R.seen.add(a.id);
  R.mr.ondataavailable = e => { if (e.data && e.data.size) R.chunks.push(e.data); };
  R.mr.onstop = () => finishRec();
  R.mr.start(1000);
  const b = document.getElementById('nxRec'); b.classList.add('rec');
  const tick = () => { b.querySelector('.lbl').textContent = '停止 ' + fmtT((performance.now() - R.t0) / 1000); };
  tick(); R.timer = setInterval(tick, 500);
  toast('録音を始めました。書いた線は録音の時刻と結びつきます');
}
function stopRec(){ if (R.mr && R.mr.state !== 'inactive') R.mr.stop(); }
async function finishRec(){
  clearInterval(R.timer); R.stream && R.stream.getTracks().forEach(t => t.stop());
  const b = document.getElementById('nxRec'); b.classList.remove('rec'); b.querySelector('.lbl').textContent = '録音';
  const dur = (performance.now() - R.t0) / 1000, blob = new Blob(R.chunks, {type:(R.mr && R.mr.mimeType) || 'audio/webm'});
  const id = R.id, docId = R.docId, at = R.at; R.mr = null; R.seen = null; R.chunks = [];
  if (!blob.size) return toast('録音できませんでした');
  await IDB.put('audio:' + id, blob);
  const m = await getMeta(docId); if (!m) return;
  const d = new Date(at);
  m.recs = [...(m.recs || []), {id, at, dur, mime:blob.type, size:blob.size, name:`${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${pad2(d.getMinutes())} の録音`}];
  await putMeta(m); if (AS.meta && AS.meta.id === docId) AS.last = '';
  toast(`録音を保存しました（${fmtT(dur)}）。線をタップするとその時の音声を再生します`, 4000);
  if (panel.classList.contains('show') && tab === 'recs') renderPanel();
  if (AS.docId === docId) openPlayer(id, false);
}
addEventListener('margin:switch', stopRec); addEventListener('margin:home', () => { stopRec(); closePlayer(); });

// renderLayer のあと：録音中に増えた書き込みへ時刻を付ける・リンクのしるし・再生中の表示
const _renderLayer = window.renderLayer;
window.renderLayer = function(p, el){
  const r = _renderLayer.apply(this, arguments);
  if (R.mr && R.seen && AS.docId === R.docId){
    for (const a of p.anns) if (!R.seen.has(a.id)){ R.seen.add(a.id); if (a.rec == null){ a.rec = R.id; a.t = Math.round(performance.now() - R.t0); } }
  }
  if (AS.meta && AS.meta.links && AS.meta.links.length) drawChips(p, el);
  if (PL.id) dimPage(p);
  return r;
};

// 再生
const PL = {id:null, audio:null, url:'', raf:0, follow:true, last:-1};
// 再生中（書いた順に表示）は、その録音の線を要素で見せる（線ごとに薄くする・光らせる）。ほかの線は canvas のまま（v1.0.96）
window.NXPLAY = a => !!(PL.id && PL.follow && a.rec === PL.id);
window.NXPLAYON = () => !!(PL.id && PL.follow);
const replay = () => S.pages.forEach(p => { if (p.anns.some(a => a.rec != null)) renderLayer(p); });
const player = document.createElement('div'); player.id = 'nxPlayer';
player.innerHTML = `<button class="pp" data-pp title="再生・一時停止（スペース）">${IC.play}</button>
  <span class="tm" data-tm>0:00 / 0:00</span><input type="range" min="0" max="1000" value="0" data-sk>
  <button data-bk title="5 秒戻る">−5</button><button data-fw title="5 秒進む">+5</button>
  <select data-sp title="速さ"><option value="0.75">0.75×</option><option value="1" selected>1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option></select>
  <select data-rc title="録音を選ぶ"></select>
  <label title="再生位置より後に書いた線を薄く表示"><input type="checkbox" data-fl checked>書いた順に表示</label>
  <button data-x title="閉じる">×</button>`;
document.body.appendChild(player);
const q = s => player.querySelector(s);
async function openPlayer(id, play){
  const m = AS.meta; if (!m || !(m.recs || []).length) return toast('このノートには録音がありません');
  id = id || m.recs[m.recs.length - 1].id;
  const rec = m.recs.find(r => r.id === id); if (!rec) return;
  const blob = await IDB.get('audio:' + id); if (!blob) return toast('録音のデータが見つかりません');
  closePlayer(true);
  PL.id = id; PL.url = URL.createObjectURL(blob); PL.audio = new Audio(PL.url); PL.audio.preload = 'auto'; PL.dur = rec.dur;
  PL.audio.playbackRate = +q('[data-sp]').value;
  PL.audio.onplay = PL.audio.onpause = () => { q('[data-pp]').innerHTML = PL.audio.paused ? IC.play : IC.pause; if (!PL.audio.paused) loop(); };
  PL.audio.onended = () => { q('[data-pp]').innerHTML = IC.play; PL.last = -1; S.pages.forEach(dimPage); };
  q('[data-rc]').innerHTML = m.recs.map(r => `<option value="${esc(r.id)}"${r.id === id ? ' selected' : ''}>${esc(r.name || '録音')}（${fmtT(r.dur)}）</option>`).join('');
  player.classList.add('show'); document.body.classList.add('nx-playing');
  pagesTap(true); upd(); replay(); S.pages.forEach(dimPage);
  if (play) PL.audio.play().catch(() => {});
}
function closePlayer(keepUI){
  cancelAnimationFrame(PL.raf);
  if (PL.audio){ PL.audio.pause(); PL.audio.src = ''; }
  if (PL.url) URL.revokeObjectURL(PL.url);
  const had = PL.id; PL.id = null; PL.audio = null; PL.url = ''; PL.last = -1;
  if (!keepUI){ player.classList.remove('show'); document.body.classList.remove('nx-playing'); pagesTap(false); }
  if (had){ document.querySelectorAll('.ann.nx-fut,.ann.nx-now').forEach(e => e.classList.remove('nx-fut', 'nx-now')); if (!keepUI) replay(); }
}
function curMs(){ return PL.audio ? PL.audio.currentTime * 1000 : 0; }
function totalSec(){ const d = PL.audio && PL.audio.duration; return isFinite(d) && d > 0 ? d : (PL.dur || 0); }
function upd(){ if (!PL.audio) return; const t = PL.audio.currentTime, T = totalSec(); q('[data-tm]').textContent = `${fmtT(t)} / ${fmtT(T)}`; if (!PL.seeking) q('[data-sk]').value = T ? Math.round(t / T * 1000) : 0; }
function loop(){ cancelAnimationFrame(PL.raf); const f = () => { if (!PL.audio || PL.audio.paused) return; upd(); const ms = curMs(); if (Math.abs(ms - PL.last) > 120){ PL.last = ms; S.pages.forEach(dimPage); } PL.raf = requestAnimationFrame(f); }; PL.raf = requestAnimationFrame(f); }
// 再生位置より後に書いた線を薄く、いま書いている線を光らせる（見えているページだけ）
function dimPage(p){
  const el = pageEl(p.id); if (!el) return;
  const on = PL.id && PL.follow && PL.audio && (PL.audio.currentTime > 0 || !PL.audio.paused), ms = curMs();
  const map = new Map(p.anns.filter(a => a.rec === PL.id).map(a => [a.id, a.t]));
  for (const d of el.querySelectorAll('.ann[data-aid]')){
    const t = map.get(d.dataset.aid);
    const fut = !!on && t != null && t > ms, now = !!on && !PL.audio.paused && t != null && t <= ms && ms - t < 1500;
    if (d.classList.contains('nx-fut') !== fut) d.classList.toggle('nx-fut', fut);
    if (d.classList.contains('nx-now') !== now) d.classList.toggle('nx-now', now);
  }
}
player.addEventListener('click', e => {
  if (!PL.audio) return;
  if (e.target.closest('[data-pp]')) PL.audio.paused ? PL.audio.play().catch(() => {}) : PL.audio.pause();
  else if (e.target.closest('[data-bk]')){ PL.audio.currentTime = Math.max(0, PL.audio.currentTime - 5); upd(); PL.last = -1; S.pages.forEach(dimPage); }
  else if (e.target.closest('[data-fw]')){ PL.audio.currentTime = Math.min(totalSec(), PL.audio.currentTime + 5); upd(); PL.last = -1; S.pages.forEach(dimPage); }
  else if (e.target.closest('[data-x]')) closePlayer();
});
q('[data-sk]').addEventListener('input', e => { PL.seeking = true; const T = totalSec(); if (PL.audio && T){ PL.audio.currentTime = e.target.value / 1000 * T; q('[data-tm]').textContent = `${fmtT(PL.audio.currentTime)} / ${fmtT(T)}`; PL.last = -1; S.pages.forEach(dimPage); } });
q('[data-sk]').addEventListener('change', () => { PL.seeking = false; });
q('[data-sp]').addEventListener('change', e => { if (PL.audio) PL.audio.playbackRate = +e.target.value; });
q('[data-rc]').addEventListener('change', e => openPlayer(e.target.value, false));
q('[data-fl]').addEventListener('change', e => { PL.follow = e.target.checked; replay(); S.pages.forEach(dimPage); });
// 再生中：線をタップ（選択の道具・指・マウス）で、その線を書いた時刻から再生
function pagesTap(on){ document.querySelectorAll('#pages .page').forEach(el => el.classList.toggle('nx-tap', !!on)); }
function hitRec(p, x, y){
  const tol = 6 + 8 / S.zoom; let best = null, bd = tol;
  for (const a of p.anns){
    if (a.rec !== PL.id || a.t == null) continue;
    let d = Infinity;
    if (a.type === 'ink' && a.points){ for (const pt of a.points){ const dd = Math.hypot(pt[0] - x, pt[1] - y); if (dd < d) d = dd; } d -= (a.width || 2) / 2; }
    else { const b = annBox(a); if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) d = 0; }
    if (d < bd){ bd = d; best = a; }
  }
  return best;
}
document.addEventListener('pointerdown', e => {
  if (!PL.id || !PL.audio) return;
  const pel = e.target.closest && e.target.closest('#pages .page'); if (!pel) return;
  const drawing = ['ink', 'hlpen', 'eraser', 'lasso'].includes(S.tool) && !(e.pointerType === 'touch' && window.NBX.NB.pencilOnly);
  if (drawing && e.pointerType !== 'mouse') return;
  if (drawing && e.pointerType === 'mouse' && S.tool !== 'select') return;
  const p = pageById(pel.dataset.pid); if (!p) return;
  const [x, y] = ptFromEvent(e, pel), a = hitRec(p, x, y); if (!a) return;
  e.preventDefault(); e.stopPropagation();
  PL.audio.currentTime = Math.max(0, a.t / 1000 - 1); PL.last = -1; upd(); S.pages.forEach(dimPage);
  PL.audio.play().catch(() => {});
}, true);
addEventListener('keydown', e => { if (PL.id && e.code === 'Space' && e.altKey){ e.preventDefault(); PL.audio.paused ? PL.audio.play() : PL.audio.pause(); } });

async function panelRecs(body, m){
  const recs = (m.recs || []).slice().reverse();
  const cnt = id => S.pages.reduce((s, p) => s + p.anns.filter(a => a.rec === id).length, 0);
  body.innerHTML = `<div class="nx-form"><button class="nx-btn pri" id="nxRecBtn">${R.mr ? '■ 録音を止める' : '● 録音を始める'}</button></div>
    <h4>録音（${recs.length} 件）</h4>
    ${recs.length ? recs.map(r => `<div class="nx-row"><button class="nx-ib" data-pl="${esc(r.id)}" title="再生" style="color:var(--accent,#4a50d8)">▶</button><span class="g" data-pl="${esc(r.id)}">${esc(r.name || '録音')}</span><span class="s">${fmtT(r.dur)}・線 ${cnt(r.id)}</span><button class="nx-ib" data-dl="${esc(r.id)}" title="音声を保存">⤓</button><button class="nx-ib" data-rn="${esc(r.id)}" title="名前を変える">✎</button><button class="nx-ib" data-rm="${esc(r.id)}" title="削除">×</button></div>`).join('') : '<div class="nx-none">まだありません</div>'}
    <div class="nx-none" style="margin-top:10px">録音中に書いた線・文字は録音の時刻と結びつきます。再生中は、線をタップ（選択の道具、または指・マウス）すると、その線を書いたときの音声から流れます。「書いた順に表示」で、再生位置より後に書いた線が薄くなります。録音はこの端末だけに保存され、共有相手には送りません。</div>`;
  body.onclick = async e => {
    if (e.target.closest('#nxRecBtn')){ R.mr ? stopRec() : await startRec(); setTimeout(renderPanel, 300); return; }
    const pl = e.target.closest('[data-pl]'); if (pl){ openPlayer(pl.dataset.pl, true); return; }
    const dl = e.target.closest('[data-dl]'); if (dl){ const r = m.recs.find(x => x.id === dl.dataset.dl), blob = await IDB.get('audio:' + dl.dataset.dl); if (blob){ const ext = /mp4/.test(blob.type) ? 'm4a' : /ogg/.test(blob.type) ? 'ogg' : 'webm'; saveBlob(`${title(m)}_${(r.name || '録音').replace(/[\\/:*?"<>|]/g, '_')}.${ext}`, async () => blob, {description:'音声', accept:{[blob.type.split(';')[0]]:['.' + ext]}}); } return; }
    const rn = e.target.closest('[data-rn]'); if (rn){ const r = m.recs.find(x => x.id === rn.dataset.rn); const t = prompt('録音の名前', r.name || ''); if (t != null && t.trim()){ r.name = t.trim(); await putMeta(m); renderPanel(); } return; }
    const rm = e.target.closest('[data-rm]'); if (rm){
      if (!confirm('この録音を削除しますか？（線は残ります）')) return;
      const id = rm.dataset.rm; if (PL.id === id) closePlayer();
      m.recs = m.recs.filter(x => x.id !== id); await putMeta(m); await IDB.del('audio:' + id);
      for (const p of S.pages) for (const a of p.anns) if (a.rec === id){ delete a.rec; delete a.t; }
      AS.last = ''; renderPanel();
    }
  };
}

// ===== Markdown / テキストの書き出し =====
const ANN_LABEL = {text:'', note:'付箋', callout:'引出線', issue:'指摘', stamp:'スタンプ', edittext:'文字修正'};
function mdOf(m, pages, opts = {}){
  const o = [], tags = m.tags || [], md = opts.fmt !== 'txt';
  const H = (n, s) => md ? `${'#'.repeat(n)} ${s}` : (n === 1 ? `${s}\n${'='.repeat(Math.min(40, s.length * 2))}` : `【${s}】`);
  if (md && opts.front !== false) o.push('---', `title: "${title(m).replace(/"/g, '\\"')}"`, `tags: [${tags.map(t => JSON.stringify(t)).join(', ')}]`, `created: ${m.created ? ymd(new Date(m.created)) : ''}`, `updated: ${ymd(new Date(m.savedAt || Date.now()))}`, `pages: ${pages.length}`, '---', '');
  o.push(H(opts.level || 1, title(m)), '');
  if (!md && tags.length) o.push('タグ: ' + tags.map(t => '#' + t).join(' '), '');
  else if (md && opts.front === false && tags.length) o.push(tags.map(t => '#' + t).join(' '), '');
  const tasks = m.tasks || [];
  if (tasks.length){ o.push(H((opts.level || 1) + 1, 'タスク')); for (const t of tasks) o.push(`- [${t.done ? 'x' : ' '}] ${t.text}${t.due ? `（期日 ${t.due}${t.time ? ' ' + t.time : ''}）` : ''}`); o.push(''); }
  const links = (m.links || []).map(l => opts.titles && opts.titles.get(l.to)).filter(Boolean);
  if (links.length){ o.push(H((opts.level || 1) + 1, 'リンク')); for (const t of [...new Set(links)]) o.push(md ? `- [[${t}]]` : `- ${t}`); o.push(''); }
  if ((m.recs || []).length){ o.push(H((opts.level || 1) + 1, '録音')); for (const r of m.recs) o.push(`- ${r.name || '録音'}（${fmtT(r.dur)}）`); o.push(''); }
  pages.forEach((p, i) => {
    const items = p.anns.filter(a => TEXTY.has(a.type) && String(a.text || '').trim()).sort((a, b) => (annY(a) - annY(b)) || (annX(a) - annX(b)));
    const ink = p.anns.filter(a => a.type === 'ink').length, ocr = opts.ocr && typeof ocrLines === 'function' ? (ocrLines(p) || []).map(l => l.t || '').filter(Boolean) : [];
    const pdfText = opts.pdfText && opts.pdfText[i];
    if (!items.length && !ink && !ocr.length && !pdfText) return;
    o.push(H((opts.level || 1) + 1, `${i + 1} ページ`));
    for (const a of items){
      const lab = a.type === 'issue' ? `指摘 ${a.n}${a.done ? '（対応済み）' : ''}` : ANN_LABEL[a.type];
      const txt = String(a.text).trim();
      if (a.type === 'text' && !lab) o.push(txt.split('\n').map(l => l.replace(/^\s*[□☐]\s*/, '- [ ] ').replace(/^\s*[☑✓✔]\s*/, '- [x] ')).join(md ? '  \n' : '\n'));
      else o.push(md ? `> **${lab}**：${txt.replace(/\n/g, '  \n> ')}` : `［${lab}］${txt}`);
      o.push('');
    }
    if (ocr.length){ o.push(md ? '**読み取った文字（OCR）**' : '［読み取った文字］', ...ocr, ''); }
    if (pdfText){ o.push(md ? '**PDF の文字**' : '［PDF の文字］', pdfText.trim(), ''); }
    if (ink) o.push(md ? `*手書き ${ink} 本（文字には変換していません）*` : `（手書き ${ink} 本）`, '');
  });
  return o.join('\n').replace(/\n{3,}/g, '\n\n');
}
function annY(a){ return a.y ?? a.y1 ?? 0; } function annX(a){ return a.x ?? a.x1 ?? 0; }
async function titleMap(){ const mp = new Map(); for (const o of await allMetas()) mp.set(o.id, title(o)); return mp; }
function panelExport(body, m){
  body.innerHTML = `<h4>このノートを書き出す</h4>
    <label class="nx-row"><input type="checkbox" class="nx-chk" id="nxExPdf"> 元の PDF の文字も入れる（少し時間がかかります）</label>
    <label class="nx-row"><input type="checkbox" class="nx-chk" id="nxExOcr" checked> OCR で読み取った文字も入れる</label>
    <div class="nx-form"><button class="nx-btn pri" data-ex="md">Markdown（.md）</button><button class="nx-btn" data-ex="txt">テキスト（.txt）</button><button class="nx-btn" data-ex="copy">Markdown をコピー</button></div>
    <div class="nx-none">文字の追加・付箋・引出線・指摘・スタンプの文字を、ページごとに上から順に並べます。タグ・タスク・リンクも入ります。□ で始まる行は Markdown のチェックボックスになります。Obsidian・Notion にそのまま貼れます。手書きの線は文字に変換しません（本数だけ記します）。</div>`;
  body.onclick = async e => {
    const b = e.target.closest('[data-ex]'); if (!b) return;
    const fmt = b.dataset.ex === 'txt' ? 'txt' : 'md';
    let pdfText = null;
    if (body.querySelector('#nxExPdf').checked){
      busy(true);
      try { pdfText = []; for (const p of S.pages){ if (p.src === 'blank'){ pdfText.push(''); continue; } const src = await exportedSource([p]); const t = await call('text', {src:src.id}).catch(() => ''); call('close', {src:src.id}).catch(() => {}); pdfText.push(String(t || '').trim()); } }
      catch(err){ pdfText = null; toast('PDF の文字を取り出せませんでした'); }
      finally { busy(false); }
    }
    const text = mdOf(m, S.pages, {fmt, pdfText, ocr:body.querySelector('#nxExOcr').checked, titles:await titleMap()});
    if (b.dataset.ex === 'copy'){ try { await navigator.clipboard.writeText(text); toast('コピーしました'); } catch(err){ toast('コピーできませんでした'); } return; }
    await saveBlob(`${title(m)}.${fmt}`, async () => new Blob([fmt === 'txt' ? '\ufeff' + text.replace(/\n/g, '\r\n') : text], {type:fmt === 'txt' ? 'text/plain' : 'text/markdown'}), fmt === 'txt' ? {description:'テキスト', accept:{'text/plain':['.txt']}} : {description:'Markdown', accept:{'text/markdown':['.md']}});
  };
}
async function docPages(id){
  if (id === AS.docId && S.pages.length) return S.pages;
  const rec = await IDB.get('doc:' + id).catch(() => null); if (!rec || !rec.state) return [];
  try { return JSON.parse(rec.state).pages || []; } catch(e){ return []; }
}

// ===== 最初の画面：検索・タグで絞り込み・タスクの一覧・まとめて書き出し =====
const LS = {q:'', tag:''}; try { LS.tag = localStorage.getItem('nx.libTag') || ''; } catch(e){}
const textCache = new Map();
async function docTextFor(m){
  if (m.text != null) return m.text;
  if (textCache.has(m.id)) return textCache.get(m.id);
  const t = docText(await docPages(m.id)); textCache.set(m.id, t); return t;
}
let augmenting = false;
async function augmentLib(){
  const box = document.getElementById('welLib'); if (!box || augmenting) return;
  if (box.querySelector('.nx-lib') || !box.querySelector('.lib-head')) return;
  augmenting = true;
  try {
    const metas = await allMetas(), byId = new Map(metas.map(m => [m.id, m]));
    const tags = await tagCounts(metas);
    if (LS.tag && !tags.some(([t]) => t === LS.tag)) LS.tag = '';
    const wrap = document.createElement('div'); wrap.className = 'nx-lib';
    const open = metas.flatMap(m => (m.tasks || []).filter(t => !t.done).map(t => ({...t, m})))
      .sort((a, b) => (a.due || '9999') < (b.due || '9999') ? -1 : (a.due || '9999') > (b.due || '9999') ? 1 : (a.created || 0) - (b.created || 0));
    wrap.innerHTML = `<div class="nx-sb"><input type="search" id="nxQ" placeholder="ノートを検索（名前・タグ・書いた文字）" value="${esc(LS.q)}">
        <button class="nx-btn" id="nxMdAll" title="表示中のノートを 1 つの Markdown にまとめて保存">Markdown でまとめて書き出す</button></div>
      ${tags.length ? `<div class="nx-tags">${IC.tag.replace('<svg', '<svg style="width:15px;height:15px;color:#6b7385;margin-right:4px"')}<button class="nx-tag${LS.tag ? '' : ' on'}" data-lt="">すべて</button>${tags.map(([t, n]) => `<button class="nx-tag${t === LS.tag ? ' on' : ''}" data-lt="${esc(t)}">#${esc(t)} <i>${n}</i></button>`).join('')}</div>` : ''}
      ${open.length ? `<div class="nx-tasks"><div class="hd"><b>未完了のタスク ${open.length} 件</b><button class="nx-btn" id="nxIcsAll">カレンダーに書き出す（.ics）</button></div>
        ${open.slice(0, 8).map(t => taskRow({...t, pid:null}, `<span class="s" style="max-width:40%;overflow:hidden;text-overflow:ellipsis" data-op="${esc(t.m.id)}">${esc(title(t.m))}</span>`).replace('data-tk=', `data-doc="${esc(t.m.id)}" data-tk=`)).join('')}
        ${open.length > 8 ? `<div class="nx-none">ほか ${open.length - 8} 件</div>` : ''}</div>` : ''}`;
    const grid = box.querySelector('.lib-grid'); box.insertBefore(wrap, box.querySelector('.lib-folders')?.nextSibling || grid);
    // カードにタグとタグボタン
    for (const it of box.querySelectorAll('.lib-item')){
      const m = byId.get(it.dataset.id); if (!m) continue;
      if ((m.tags || []).length){ const d = document.createElement('div'); d.className = 'nx-ctags'; d.innerHTML = m.tags.map(t => `<span class="nx-tag" data-lt="${esc(t)}">#${esc(t)}</span>`).join(''); it.querySelector('.lib-d').after(d); }
      const ops = it.querySelector('.lib-ops'); if (ops && !ops.querySelector('[data-nxtag]')){ const b = document.createElement('button'); b.dataset.nxtag = ''; b.title = 'タグを付ける'; b.innerHTML = IC.tag; ops.prepend(b); }
    }
    await filterLib(metas);
    const qi = wrap.querySelector('#nxQ');
    let qt = 0; qi.oninput = () => { LS.q = qi.value; clearTimeout(qt); qt = setTimeout(() => filterLib(metas), 120); };
    wrap.onclick = async e => {
      const lt = e.target.closest('[data-lt]'); if (lt){ setLibTag(lt.dataset.lt); return; }
      if (e.target.closest('#nxIcsAll')) return downloadICS(metas.map(m => ({m, tasks:m.tasks || []})), 'very goodnote neo');
      if (e.target.closest('#nxMdAll')) return exportAll(metas);
      const ck = e.target.closest('[data-tk]'); if (ck){ const m = byId.get(ck.dataset.doc), t = m && (m.tasks || []).find(x => x.id === ck.dataset.tk); if (t){ t.done = ck.checked; t.doneAt = Date.now(); await putMeta(m); setTimeout(() => LIB.renderLib(), 250); } return; }
      const op = e.target.closest('[data-op]') || e.target.closest('.nx-row .g'); if (op){ const row = op.closest('.nx-row'), id = op.dataset.op || row.querySelector('[data-doc]')?.dataset.doc; if (id) LIB.openDoc(id); }
    };
  } finally { augmenting = false; }
}
function setLibTag(t){ LS.tag = t; try { localStorage.setItem('nx.libTag', t); } catch(e){} LIB.renderLib(); }
async function filterLib(metas){
  const box = document.getElementById('welLib'); if (!box) return;
  const q = LS.q.trim().toLowerCase(), byId = new Map(metas.map(m => [m.id, m]));
  let shown = 0;
  for (const it of box.querySelectorAll('.lib-item')){
    const m = byId.get(it.dataset.id); if (!m) continue;
    let ok = !LS.tag || (m.tags || []).includes(LS.tag), hit = '';
    if (ok && q){
      const words = q.split(/\s+/).filter(Boolean), tx = await docTextFor(m), hay = (title(m) + '\n' + (m.tags || []).map(t => '#' + t).join(' ') + '\n' + (m.folder || '') + '\n' + tx).toLowerCase();
      ok = words.every(w => hay.includes(w.replace(/^#/, '#')) || hay.includes(w.replace(/^#/, '')));
      if (ok){ const k = tx.toLowerCase().indexOf(words[0]); if (k >= 0){ const s = Math.max(0, k - 12); hit = esc(tx.slice(s, k)) + '<mark>' + esc(tx.substr(k, words[0].length)) + '</mark>' + esc(tx.slice(k + words[0].length, k + words[0].length + 30)); } }
    }
    it.classList.toggle('nx-hide', !ok); if (ok) shown++;
    let h = it.querySelector('.nx-hit'); if (hit){ if (!h){ h = document.createElement('div'); h.className = 'nx-hit'; it.querySelector('.lib-t').after(h); } h.innerHTML = '…' + hit.replace(/\n/g, ' '); } else if (h) h.remove();
  }
  let none = box.querySelector('.nx-libnone');
  if (!shown && (q || LS.tag)){ if (!none){ none = document.createElement('div'); none.className = 'lib-none nx-libnone'; box.querySelector('.lib-grid')?.before(none); } none.textContent = `「${LS.q || '#' + LS.tag}」に合うノートはありません`; }
  else if (none) none.remove();
}
document.addEventListener('click', async e => {
  const ct = e.target.closest('.lib-item [data-lt]'); if (ct){ e.stopPropagation(); setLibTag(ct.dataset.lt); return; }
  const b = e.target.closest('.lib-item [data-nxtag]'); if (!b) return;
  e.stopPropagation();
  const id = b.closest('.lib-item').dataset.id, m = await IDB.get('meta:' + id); if (!m) return;
  const all = await tagCounts();
  const items = all.map(([t]) => [((m.tags || []).includes(t) ? '✓ ' : '') + '#' + t, async () => { m.tags = (m.tags || []).includes(t) ? m.tags.filter(x => x !== t) : [...(m.tags || []), t]; await putMeta(m); LIB.renderLib(); }]);
  if (items.length) items.push('-');
  items.push(['新しいタグ…', async () => { const t = normTag(prompt('タグの名前（例：日吉津、打合せ）') || ''); if (t){ m.tags = [...new Set([...(m.tags || []), t])]; await putMeta(m); LIB.renderLib(); } }]);
  showMenu(b, items);
}, true);
async function exportAll(metas){
  const box = document.getElementById('welLib'), ids = [...box.querySelectorAll('.lib-item:not(.nx-hide)')].map(e => e.dataset.id);
  const list = ids.map(id => metas.find(m => m.id === id)).filter(Boolean); if (!list.length) return toast('書き出すノートがありません');
  const titles = await titleMap(), parts = [`# very goodnote neo 書き出し（${ymd(new Date())}・${list.length} 件）`, ''];
  for (const m of list) parts.push(mdOf(m, await docPages(m.id), {front:false, level:2, titles}), '---', '');
  await saveBlob(`very goodnote neo_${ymd(new Date())}.md`, async () => new Blob([parts.join('\n')], {type:'text/markdown'}), {description:'Markdown', accept:{'text/markdown':['.md']}});
}
// 一覧が描き直されたら付け足す
const lib = document.getElementById('welLib');
if (lib) new MutationObserver(() => { if (!lib.querySelector('.nx-lib')) augmentLib(); }).observe(lib, {childList:true});
// 使われなくなった録音を消す（一覧を開いたとき）
async function gcAudio(){
  const used = new Set(); for (const m of await allMetas()) for (const r of (m.recs || [])) used.add('audio:' + r.id);
  if (R.mr) used.add('audio:' + R.id);
  for (const k of await IDB.keys()) if (String(k).startsWith('audio:') && !used.has(k)) await IDB.del(k);
}
addEventListener('margin:home', () => setTimeout(() => gcAudio().catch(() => {}), 1500));
LIB.ready && LIB.ready.then(() => { augmentLib(); setTimeout(() => gcAudio().catch(() => {}), 3000); });

window.NXT = {mdOf, buildICS, memoTasks, derivedLinks, parseDue, openPlayer, closePlayer, startRec, stopRec, R, PL, openPanel, refreshIndex};
})();
