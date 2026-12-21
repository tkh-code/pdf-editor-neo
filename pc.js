// pc.js — PC だけの機能（PDF-XChange Editor の一部に相当）。index.html が PC と判定したときだけ読み込む（iPad では読み込まない）
// ・道具箱に「PDF 編集」グループ、メニューに「PDF 編集」の欄を 1 つ足すだけで、今の画面はそのまま
// ・新しい種類の書き込みは a.pc = 1 と a.prims（primsOf と同じ形）を持つ。pc.js の無い端末は prims を表示するだけ（選べない・消さない）
// ・PCX.fresh(a) で種類ごとに prims を作り直す（index.html の annEl・保存の前に呼ばれる）
(function(){
'use strict';
if (window.PCX || typeof S === 'undefined') return;
const $ = s => document.querySelector(s);
const KINDS = {};   // 種類 → {prims(a), move(a, dx, dy)}
const TOOLS = [];   // {k, name, icon, title, down(e, p, pel)}
const PCX = window.PCX = {
  KINDS, TOOLS,
  fresh(a){ const K = KINDS[a.type]; if (K) a.prims = K.prims(a); return a; },
  kind(type, def){ KINDS[type] = def; },
  chars: p => charsOf(p),
  tool(def){ TOOLS.push(def); if (G) addToolBtn(def); },
  menu(label, icon, fn, title){ return addMenu(label, icon, fn, title); },
};

// ---- 道具箱の「PDF 編集」グループ（toolbox.js と同じ作り） ----
const ICON_G = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/><path d="M9 12h6M9 16h6"/></svg>';
const st = document.createElement('style');
st.textContent = '#tbox .tbx-g[data-g="pcedit"] .tbx-fly .tb.on{background:#E8EEF6;color:#2B5D9B}' +
  '.pcx-empty{font-size:12.5px;color:#4B5563;padding:6px 12px 8px}';
document.head.appendChild(st);
let G = null;
function buildGroup(){
  const tools = $('#tbox #tools'); if (!tools) return;
  const w = document.createElement('div'); w.className = 'tbx-g'; w.dataset.g = 'pcedit';
  const gb = document.createElement('button'); gb.className = 'tb tbx-gb'; gb.type = 'button';
  gb.title = 'PDF 編集（PC だけ。押すと道具が出ます）';
  gb.innerHTML = ICON_G + '<span class="lbl">PDF 編集</span>';
  const fly = document.createElement('div'); fly.className = 'tbx-fly';
  fly.innerHTML = '<div class="hd">PDF 編集</div><div class="pcx-empty">準備中</div>';
  w.append(gb, fly);
  const groups = tools.querySelectorAll('.tbx-g'), last = groups[groups.length - 1];
  if (last && last.dataset.g === 'more') last.before(w); else tools.appendChild(w);
  gb.addEventListener('click', e => {
    e.stopPropagation();
    const was = w.classList.contains('open');
    document.querySelectorAll('#tbox .tbx-g.open').forEach(x => x.classList.remove('open'));
    $('#moreMenu')?.classList.remove('open'); $('#bMore')?.classList.remove('on');
    if (was) return;
    const r = $('#tbox').getBoundingClientRect();
    fly.classList.toggle('r', r.left + r.width / 2 < innerWidth / 2);
    w.classList.add('open');
    fly.style.top = '';
    const fr = fly.getBoundingClientRect();
    if (fr.bottom > innerHeight - 8) fly.style.top = (parseFloat(getComputedStyle(fly).top) - (fr.bottom - innerHeight + 8)) + 'px';
  });
  fly.addEventListener('click', e => { if (e.target.closest('button')) setTimeout(() => w.classList.remove('open'), 0); });
  addEventListener('pointerdown', e => { if (!e.target.closest('.tbx-g[data-g="pcedit"]')) w.classList.remove('open'); }, true);
  G = {w, gb, fly};
  TOOLS.forEach(addToolBtn);
  window.TBOX?.place?.();
}
function addToolBtn(t){
  G.fly.querySelector('.pcx-empty')?.remove();
  const b = document.createElement('button'); b.className = 'tb tool'; b.type = 'button'; b.dataset.tool = t.k;
  b.title = t.title || t.name;
  b.innerHTML = t.icon + `<span class="lbl">${t.name}</span>`;
  b.onclick = () => setTool(t.k);
  G.fly.appendChild(b);
}
function syncGroup(){
  if (!G) return;
  const t = TOOLS.find(x => x.k === S.tool);
  G.gb.classList.toggle('on', !!t);
  G.gb.innerHTML = (t ? t.icon : ICON_G) + '<span class="lbl">' + (t ? t.name : 'PDF 編集') + '</span>';
}

// ---- メニュー（…）の「PDF 編集」欄 ----
let MSEC = null;
function addMenu(label, icon, fn, title){
  const menu = $('#moreMenu'); if (!menu) return null;
  if (!MSEC){ MSEC = document.createElement('div'); MSEC.className = 'mm-sec'; MSEC.dataset.sec = 'pcedit'; MSEC.innerHTML = '<div class="hd">PDF 編集</div>'; menu.appendChild(MSEC); }
  const b = document.createElement('button'); b.className = 'tb'; b.type = 'button';
  b.innerHTML = (icon || ICON_G) + `<span class="lbl">${label}</span>`; if (title) b.title = title;
  b.onclick = fn; MSEC.appendChild(b); return b;
}

// ---- 本体の関数を包む ----
const st0 = window.setTool;
window.setTool = function(t){ const r = st0.apply(this, arguments); syncGroup(); armDown(); return r; };
const mv0 = window.moveAnn;
window.moveAnn = function(a, dx, dy){ const K = a && a.pc && KINDS[a.type]; if (K && K.move){ K.move(a, dx, dy); return; } return mv0.apply(this, arguments); };
// PC の道具のときは、本体・notebook.js より先にポインタを受ける。受け口は PDF 編集の道具を選んでいる間だけ付ける
// （ペン・蛍光ペンなど本体の道具で書いている間は、pc.js のポインタの処理が 1 つも動かない）
let downOn = false;
function armDown(){
  const want = TOOLS.some(x => x.k === S.tool);
  if (want === downOn) return;
  downOn = want;
  if (want) addEventListener('pointerdown', onDown, true); else removeEventListener('pointerdown', onDown, true);
}
function onDown(e){
  if (document.body.classList.contains('nb-view')) return;   // 閲覧中は PC の道具も動かさない
  const t = TOOLS.find(x => x.k === S.tool); if (!t || !t.down || e.button !== 0) return;
  const pel = e.target.closest && e.target.closest('#pages .page'); if (!pel) return;
  if (e.target.closest('.ann.sel, .h, .pcx-bar')) return;   // 選んでいる書き込みのつまみは本体へ、選んだ文字の欄はそのまま
  const p = pageById(pel.dataset.pid); if (!p) return;
  e.stopPropagation(); e.preventDefault();
  t.down(e, p, pel);
}
PCX.armed = () => downOn;   // 試験用

// ==================================================================
// 文字の選択・強調・下線・取消線（テキストレイヤ）
// ・文字の位置は pdfcore.py の page_chars（PyMuPDF rawdict）。ページごとに 1 回だけ読む
// ・書き込みは {type:'tmark', pc:1, kind:'hl'|'ul'|'so', q:[[x,y,w,h] 行ごと], x,y,w,h（全体）, color, opacity, text}
// ・注釈として保存すると Highlight／Underline／StrikeOut 注釈（QuadPoints、subject vgn:tmark:種類）
// ==================================================================
const CH = new Map();   // ページの文字：key → Promise<[{x0,y0,x1,y1,c,li}]>
const chKey = p => `${p.src}|${p.index}|${p.rot}`;
function charsOf(p){
  if (p.src === 'blank') return Promise.resolve([]);
  const k = chKey(p);
  if (!CH.has(k)) CH.set(k, call('chars', {src:p.src, index:p.index, rot:p.rot}).then(L => {
    const out = []; L.forEach((ln, li) => ln.forEach(c => out.push({x0:c[0], y0:c[1], x1:c[2], y1:c[3], c:c[4], li}))); return out;
  }).catch(e => { CH.delete(k); throw e; }));
  return CH.get(k);
}
function nearChar(F, x, y){
  let best = -1, bd = Infinity;
  for (let i = 0; i < F.length; i++){
    const c = F[i];
    const dx = Math.max(c.x0 - x, 0, x - c.x1), dy = Math.max(c.y0 - y, 0, y - c.y1), d = dx + dy * 3;
    if (d < bd){ bd = d; best = i; if (d === 0) break; }
  }
  return best;
}
// 選んだ範囲 → 行ごとの四角と文字列
function rangeOf(F, i0, i1){
  const a = Math.min(i0, i1), b = Math.max(i0, i1), q = [], parts = [];
  let cur = null, li = -1, txt = '';
  for (let i = a; i <= b; i++){
    const c = F[i];
    if (c.li !== li){ if (cur) q.push(cur); if (li >= 0) parts.push(txt); txt = ''; li = c.li; cur = [c.x0, c.y0, c.x1, c.y1]; }
    else { cur[0] = Math.min(cur[0], c.x0); cur[1] = Math.min(cur[1], c.y0); cur[2] = Math.max(cur[2], c.x1); cur[3] = Math.max(cur[3], c.y1); }
    txt += c.c;
  }
  if (cur){ q.push(cur); parts.push(txt); }
  return {q: q.map(r => [+r[0].toFixed(2), +r[1].toFixed(2), +(r[2] - r[0]).toFixed(2), +(r[3] - r[1]).toFixed(2)]), text: parts.map(s => s.replace(/\s+$/, '')).join('\n')};
}
// 書き込みの形（pdfcore.py の tmark_prims と同じ式）
PCX.kind('tmark', {
  prims(a){
    const col = a.color || '#ffe600';
    const P = a.q.map(([x, y, w, h]) => a.kind === 'hl'
      ? {k:'rect', x, y, w, h, fill:col, opacity:a.opacity ?? .4}
      : {k:'poly', pts:[[x, y + h * (a.kind === 'ul' ? .9 : .55)], [x + w, y + h * (a.kind === 'ul' ? .9 : .55)]], color:col, width:Math.max(.6, h * .07)});
    // 置換：取消線＋差し替える文字を 1 行目の上に（全体の枠も文字の分だけ上へ広げる）
    const x0 = Math.min(...a.q.map(r => r[0])), y0 = Math.min(...a.q.map(r => r[1]));
    a.x = x0; a.w = Math.max(...a.q.map(r => r[0] + r[2])) - x0; a.y = y0; a.h = Math.max(...a.q.map(r => r[1] + r[3])) - y0;
    if (a.kind === 'rp' && a.rep){
      const [x, y, , h] = a.q[0], size = +Math.max(6, h * .8).toFixed(2);
      P.push({k:'text', x, y:+(y - size * .25).toFixed(2), text:a.rep, size, color:col, font:'gothic'});
      const tw = measureText(a.rep, 'gothic', size).w;
      a.y = y - size * 1.25; a.h += size * 1.25; a.w = Math.max(a.w, x + tw - x0);
    }
    return P;
  },
  move(a, dx, dy){ a.x += dx; a.y += dy; a.q = a.q.map(([x, y, w, h]) => [x + dx, y + dy, w, h]); },
});
const TM = {tmhl:{kind:'hl', name:'文字の強調'}, tmul:{kind:'ul', name:'文字の下線'}, tmso:{kind:'so', name:'文字の取消線'}, tmrp:{kind:'rp', name:'文字の置換'}};
S.styles.tsel = null;
S.styles.tmhl = {color:'#ffe600', opacity:.4};
S.styles.tmul = {color:'#e00000'};
S.styles.tmso = {color:'#e00000'};
S.styles.tmrp = {color:'#e00000'};
try { const sv = JSON.parse(localStorage.getItem('pcx.tm') || '{}'); for (const k in TM) if (sv[k]) Object.assign(S.styles[k], sv[k]); } catch(e){}
function saveStyles(){ try { localStorage.setItem('pcx.tm', JSON.stringify({tmhl:S.styles.tmhl, tmul:S.styles.tmul, tmso:S.styles.tmso, tmrp:S.styles.tmrp})); } catch(e){} }

function addMark(p, kind, q, text, st){
  if (!q.length) return null;
  let rp = '';
  if (kind === 'rp'){ rp = prompt('置き換える文字（取消線の上に書きます）', ''); if (rp == null || !rp.trim()) return null; }
  const x0 = Math.min(...q.map(r => r[0])), y0 = Math.min(...q.map(r => r[1]));
  const a = {type:'tmark', pc:1, kind, q, text, color:st.color, x:x0, y:y0,
    w:Math.max(...q.map(r => r[0] + r[2])) - x0, h:Math.max(...q.map(r => r[1] + r[3])) - y0, id:nid()};
  if (kind === 'hl') a.opacity = st.opacity ?? .4;
  if (kind === 'rp') a.rep = rp;
  PCX.fresh(a);
  pushUndo(); p.anns.push(a);
  renderLayer(p); renderProps(); renderThumbBadge(p); updateButtons();
  return a;
}

// 選んでいる文字（画面に薄い青で出す）
const SEL = {pid:null, F:null, i0:-1, i1:-1, el:null, bar:null};
function selClear(){ SEL.pid = null; SEL.F = null; SEL.el?.remove(); SEL.el = null; SEL.bar?.remove(); SEL.bar = null; }
function selDraw(pel){
  const r = rangeOf(SEL.F, SEL.i0, SEL.i1);
  if (!SEL.el || SEL.el.parentNode !== pel){ SEL.el?.remove(); SEL.el = document.createElement('div'); SEL.el.className = 'pcx-sel'; pel.appendChild(SEL.el); }
  // 位置は % で持つので、拡大縮小しても描き直さなくてよい
  const W = pel.clientWidth / S.zoom, H = pel.clientHeight / S.zoom;
  SEL.el.innerHTML = r.q.map(([x, y, w, h]) => `<i style="left:${x / W * 100}%;top:${y / H * 100}%;width:${w / W * 100}%;height:${h / H * 100}%"></i>`).join('');
  return r;
}
function selText(){ return SEL.F ? rangeOf(SEL.F, SEL.i0, SEL.i1).text : ''; }
async function copyText(t){
  try { await navigator.clipboard.writeText(t); }
  catch(e){ const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
  toast(`${t.length} 文字をコピーしました`);
}
function selBar(pel, r){
  SEL.bar?.remove();
  const b = SEL.bar = document.createElement('div'); b.className = 'pcx-bar';
  b.innerHTML = '<button type="button" data-a="copy">コピー</button><button type="button" data-a="tmhl">強調</button><button type="button" data-a="tmul">下線</button><button type="button" data-a="tmso">取消線</button><button type="button" data-a="tmrp">置換</button>';
  const last = r.q[r.q.length - 1], W = pel.clientWidth / S.zoom, H = pel.clientHeight / S.zoom;
  Object.assign(b.style, {left:(last[0] / W * 100) + '%', top:((last[1] + last[3]) / H * 100) + '%'});
  b.addEventListener('pointerdown', e => e.stopPropagation());
  b.onclick = e => {
    const k = e.target.closest('button')?.dataset.a; if (!k) return;
    if (k === 'copy') copyText(selText());
    else { const p = pageById(SEL.pid), rr = rangeOf(SEL.F, SEL.i0, SEL.i1); addMark(p, TM[k].kind, rr.q, rr.text, S.styles[k]); selClear(); }
  };
  pel.appendChild(b);
}
function textDown(e, p, pel, tk){
  selClear();
  // 文字を読む前に動き始めても取りこぼさないよう、ポインタはすぐ受け、文字が届いたら最後の位置で選び直す
  const [x0, y0] = ptFromEvent(e, pel);
  let F = null, last = [x0, y0], moved = false, isUp = false, dead = false;
  const show = () => { if (!F || !moved) return; SEL.i1 = nearChar(F, last[0], last[1]); selDraw(pel); };
  const finish = () => {
    if (dead) return;
    if (!moved || !F){ selClear(); return; }
    show();
    const r = rangeOf(F, SEL.i0, SEL.i1);
    if (tk){ addMark(p, TM[tk].kind, r.q, r.text, S.styles[tk]); selClear(); }
    else selBar(pel, r);
  };
  const slow = setTimeout(() => { if (!F && !dead) toast('PDF の文字を読み込んでいます…', 3000); }, 400);
  charsOf(p).then(L => {
    clearTimeout(slow);
    if (!L.length){ dead = true; selClear(); toast('このページには文字がありません（スキャンした PDF は「文字認識」が要ります）', 4000); return; }
    F = L; Object.assign(SEL, {pid:p.id, F, i0:nearChar(F, x0, y0)}); SEL.i1 = SEL.i0;
    show(); if (isUp) finish();
  }, err => { clearTimeout(slow); dead = true; toast('文字を読み込めませんでした：' + err); });
  const mv = ev => {
    const [x, y] = ptFromEvent(ev, pel);
    if (!moved && Math.hypot(x - x0, y - y0) * S.zoom < 3) return;
    moved = true; last = [x, y]; show();
  };
  const up = () => {
    removeEventListener('pointermove', mv); removeEventListener('pointerup', up);
    isUp = true; if (F) finish();
  };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}
// 文字の道具を選んだら、見えているページの文字を先に読んでおく
function preload(){
  const v = viewer.getBoundingClientRect();
  pagesEl.querySelectorAll('.page').forEach(el => { const r = el.getBoundingClientRect(); if (r.bottom > v.top - 400 && r.top < v.bottom + 400){ const p = pageById(el.dataset.pid); p && charsOf(p).catch(() => {}); } });
}
const IC = {
  tsel:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 5h9M9.5 5v11"/><path d="M15 9h4M17 9v10M15 19h4"/></svg>',
  tmhl:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="8" width="18" height="9" fill="currentColor" opacity=".25" stroke="none"/><path d="M7 15l3-8 3 8M8.2 12.5h3.6M15 9v6"/></svg>',
  tmul:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 4v7a5 5 0 0 0 10 0V4"/><path d="M5 20h14"/></svg>',
  tmrp:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 17h10"/><path d="M14 9l3-5 3 5M15.2 7h3.6"/><path d="M6 13l3-3 3 3"/></svg>',
  tmso:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 6.5C15 5 13.6 4.5 12 4.5 9.5 4.5 8 6 8 7.8c0 4 8 2.6 8 7 0 2-1.8 3.7-4.3 3.7-1.8 0-3.3-.7-4.2-2"/><path d="M4 12h16"/></svg>',
};
PCX.tool({k:'tsel', name:'文字の選択', icon:IC.tsel, title:'PDF の文字をドラッグで選ぶ → コピー（Ctrl+C）・強調・下線・取消線', down:(e, p, pel) => textDown(e, p, pel, null)});
for (const k in TM) PCX.tool({k, name:TM[k].name, icon:IC[k], title:TM[k].name + '：PDF の文字をなぞると付く（注釈として保存すると Acrobat などでも文字の注釈）', down:(e, p, pel) => textDown(e, p, pel, k)});
addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'c' && SEL.F && SEL.i0 >= 0 && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName || '') && !document.activeElement?.isContentEditable){
    e.preventDefault(); e.stopPropagation(); copyText(selText());
  } else if (e.key === 'Escape'){ selClear(); cropClear?.(); }
}, true);
// 道具を変えたら選んだ文字は外す。右の欄の名前・説明
const st1 = window.setTool;
window.setTool = function(t){ if (t !== 'tsel') selClear(); const r = st1.apply(this, arguments); if (t === 'tsel' || TM[t]) preload(); return r; };
const PS_T = new Set(['psperim', 'psline', 'psgon']);
const NAMES = {tsel:'文字の選択', tmhl:'文字の強調', tmul:'文字の下線', tmso:'文字の取消線', tmrp:'文字の置換', tmark:'文字の注釈'};
const HINT = {tsel:'PDF の文字をドラッグで選びます。選んだ後に出る小さな欄から、コピー・強調・下線・取消線。Ctrl+C でもコピーできます。',
  tmhl:'PDF の文字をなぞると、その文字に強調（マーカー）が付きます。', tmul:'PDF の文字をなぞると下線が付きます。', tmso:'PDF の文字をなぞると取消線が付きます。', tmrp:'PDF の文字をなぞり、置き換える文字を入れると、取消線とその上に新しい文字が付きます（Acrobat の「テキストを置換」に相当。元の文字は消しません）。'};
const KN = {tmark:{hl:'文字の強調', ul:'文字の下線', so:'文字の取消線', rp:'文字の置換'}, pshape:{perim:'周長', pline:'折れ線', pgon:'多角形'}};
const rp0 = window.renderProps;
window.renderProps = function(){
  const r = rp0.apply(this, arguments);
  const box = $('#props'); if (!box) return r;
  let a = null; if (S.sel){ const p = pageById(S.sel.pid); a = p?.anns.find(x => x.id === S.sel.aid); }
  const kind = a ? a.type : S.tool;
  if (!NAMES[kind]) return r;
  const h3 = box.querySelector('h3'); if (h3) h3.textContent = (a ? '選択中：' : 'ツール：') + (a ? (KN[a.type]?.[a.kind] || NAMES[a.type]) : NAMES[kind]);
  const hint = box.querySelector('.hint'); if (hint && HINT[kind] && !a){ if (hint.firstChild?.nodeType === 3) hint.firstChild.textContent = HINT[kind]; else hint.prepend(HINT[kind]); }
  if (a && a.type === 'pshape' && a.kind === 'perim'){ const d = document.createElement('div'); d.className = 'row'; d.innerHTML = '<label>測った値</label><b></b>'; d.lastChild.textContent = (a.label || '') + `（1/${+(+a.ratio).toFixed(3)}）`; h3?.after(d); }
  if (!a && PS_T.has(kind)) box.querySelectorAll('[data-k]').forEach(i => i.addEventListener('change', () => psSave()));
  if (a && a.text){ const d = document.createElement('div'); d.className = 'row'; d.innerHTML = '<label>文字</label><span></span>'; d.lastChild.textContent = a.text.length > 80 ? a.text.slice(0, 80) + '…' : a.text; h3?.after(d); }
  if (a && a.kind === 'rp'){   // 置き換える文字を直す
    const d = document.createElement('div'); d.className = 'row'; d.style.display = 'block';
    d.innerHTML = '<label style="display:block;margin-bottom:4px">置き換える文字</label><textarea rows="2" style="width:100%;box-sizing:border-box;font:inherit"></textarea>';
    const ta = d.querySelector('textarea'); ta.value = a.rep || ''; let pushed = false;
    ta.addEventListener('input', () => { if (!pushed){ pushUndo(); pushed = true; } a.rep = ta.value; const p = pageById(S.sel.pid); p && renderLayer(p); });
    ta.addEventListener('change', () => { pushed = false; });
    (box.querySelector('h3 + .row') || h3)?.after(d);
  }
  if (!a && TM[kind]) box.querySelectorAll('[data-k]').forEach(i => i.addEventListener('change', saveStyles));
  return r;
};
st.textContent += '.pcx-sel{position:absolute;inset:0;pointer-events:none;z-index:6}.pcx-sel i{position:absolute;background:rgba(43,93,155,.28)}' +
  '.pcx-bar{position:absolute;z-index:8;margin-top:6px;display:flex;gap:2px;background:#fff;border:1px solid #D1D5DB;border-radius:8px;padding:3px;box-shadow:0 4px 12px rgba(17,24,39,.12)}' +
  '.pcx-bar button{border:0;background:none;font:inherit;font-size:13px;color:#111827;padding:5px 10px;border-radius:6px;cursor:pointer;white-space:nowrap}.pcx-bar button:hover{background:#E8EEF6;color:#2B5D9B}' +
  '#viewer.tool-tsel .page,#viewer.tool-tmhl .page,#viewer.tool-tmul .page,#viewer.tool-tmso .page,#viewer.tool-tmrp .page{cursor:text}';

// ==================================================================
// ページのトリミング：囲んだ範囲だけ残す（CropBox）。切り取ったページは新しい PDF（1 つにまとめる）として開き直し、
// ページの元データを差し替える。書き込みは同じ所に残るよう動かす。iPad から見ても普通のページ（表示だけの扱いは要らない）
// ==================================================================
const CROP = {pid:null, r:null, el:null, bar:null};
function cropClear(){ CROP.el?.remove(); CROP.bar?.remove(); Object.assign(CROP, {pid:null, r:null, el:null, bar:null}); }
function cropDraw(pel){
  if (!CROP.el || CROP.el.parentNode !== pel){ CROP.el?.remove(); CROP.el = document.createElement('div'); CROP.el.className = 'pcx-crop'; pel.appendChild(CROP.el); }
  const W = pel.clientWidth / S.zoom, H = pel.clientHeight / S.zoom, [x0, y0, x1, y1] = CROP.r;
  Object.assign(CROP.el.style, {left:x0 / W * 100 + '%', top:y0 / H * 100 + '%', width:(x1 - x0) / W * 100 + '%', height:(y1 - y0) / H * 100 + '%'});
}
function cropDown(e, p, pel){
  cropClear();
  const [x0, y0] = ptFromEvent(e, pel), [W, H] = vis(p), cl = (v, m) => Math.max(0, Math.min(m, v));
  CROP.pid = p.id;
  let moved = false;
  const mv = ev => {
    const [x, y] = ptFromEvent(ev, pel);
    if (!moved && Math.hypot(x - x0, y - y0) * S.zoom < 4) return;
    moved = true;
    CROP.r = [cl(Math.min(x, x0), W), cl(Math.min(y, y0), H), cl(Math.max(x, x0), W), cl(Math.max(y, y0), H)];
    cropDraw(pel);
  };
  const up = () => {
    removeEventListener('pointermove', mv); removeEventListener('pointerup', up);
    if (!moved || CROP.r[2] - CROP.r[0] < 10 || CROP.r[3] - CROP.r[1] < 10){ cropClear(); return; }
    const b = CROP.bar = document.createElement('div'); b.className = 'pcx-bar';
    const same = S.pages.filter(q => { const [w, h] = vis(q); return Math.abs(w - W) < 1 && Math.abs(h - H) < 1 && q.src !== 'blank'; }).length;
    b.innerHTML = '<button type="button" data-a="one">このページを切り取る</button>' + (same > 1 ? `<button type="button" data-a="all">同じ大きさの全ページ（${same}）</button>` : '') + '<button type="button" data-a="no">やめる</button>';
    Object.assign(b.style, {left:CROP.el.style.left, top:`calc(${CROP.el.style.top} + ${CROP.el.style.height})`});
    b.addEventListener('pointerdown', ev => ev.stopPropagation());
    b.onclick = async ev => {
      const k = ev.target.closest('button')?.dataset.a; if (!k) return;
      const r = CROP.r; cropClear();
      if (k === 'no') return;
      const list = k === 'all' ? S.pages.filter(q => { const [w, h] = vis(q); return Math.abs(w - W) < 1 && Math.abs(h - H) < 1 && q.src !== 'blank'; }) : [p];
      await PCX.crop(list, r);
    };
    pel.appendChild(b);
  };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}
PCX.crop = async function(list, r){
  if (!list.length) return;
  busy(true);
  try {
    const bytes = await call('crop', {items:list.map(p => ({src:p.src, index:p.index ?? 0, rot:p.rot || 0, rect:r}))});
    const base = (S.fileName || 'page').replace(/\.[^.]+$/, '');
    const [info] = await uploadFiles([new File([bytes], base + '_トリミング.pdf', {type:'application/pdf'})]);
    if (!info || !info.pages || info.pages.length !== list.length) throw new Error('切り取ったページを開けませんでした');
    pushUndo();
    list.forEach((p, i) => {
      const pg = info.pages[i];
      Object.assign(p, {src:pg.src, index:pg.index, rot:0, bw:pg.w, bh:pg.h});
      p.anns.forEach(a => moveAnn(a, -r[0], -r[1]));
    });
    S.dirty = true;
    renderAll();
    toast(`${list.length} ページを切り取りました（元に戻す：Ctrl+Z）`);
  } catch(e){ toast('切り取れませんでした：' + (e.message || e), 5000); }
  finally { busy(false); }
};
PCX.tool({k:'crop', name:'トリミング', title:'ページのトリミング：残す範囲をドラッグで囲む → このページ／同じ大きさの全ページ',
  icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/></svg>', down:cropDown});
NAMES.crop = 'トリミング';
HINT.crop = '残す範囲をドラッグで囲み、「このページを切り取る」か「同じ大きさの全ページ」を押します。範囲の外は保存した PDF でも見えなくなります（CropBox。元の内容は PDF の中に残ります）。書き込みは同じ所に残ります。';
{ const st2 = window.setTool; window.setTool = function(t){ if (t !== 'crop') cropClear(); return st2.apply(this, arguments); }; }
st.textContent += '.pcx-crop{position:absolute;z-index:6;pointer-events:none;outline:1.5px dashed #2B5D9B;background:rgba(43,93,155,.08)}' +
  '#viewer.tool-crop .page{cursor:crosshair}';

// ==================================================================
// 周長・折れ線・多角形：クリックで頂点、ダブルクリックか Enter で確定、Esc でやめる、Backspace で 1 点戻す、Shift で 45° 刻み
// ・書き込みは {type:'pshape', pc:1, kind:'perim'|'pline'|'pgon', points, color, width, fill, size, ratio}
// ・周長はページの縮尺（距離・面積と同じ）で長さを出す。注釈として保存すると Polygon／PolyLine 注釈（subject vgn:pshape:種類）
// ==================================================================
const PS = {tsk:{psperim:'perim', psline:'pline', psgon:'pgon'}, pid:null, pts:[], hover:null, el:null, pel:null};
const psLen = (pts, close) => { let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); if (close && pts.length > 2) L += Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]); return L; };
function psLabel(a){
  const n = a.points.length, cx = a.points.reduce((s, q) => s + q[0], 0) / n, cy = a.points.reduce((s, q) => s + q[1], 0) / n;
  return {text:'周長 ' + fmtLen(psLen(a.points, true), a.ratio || S.scale.ratio), x:cx, y:cy + (a.size || 9) * .35};
}
PCX.kind('pshape', {
  prims(a){
    const close = a.kind !== 'pline';
    const P = [{k:'poly', pts:a.points.map(q => [q[0], q[1]]), close, color:a.color, width:a.width || 1, fill:a.kind === 'pgon' && a.fill ? a.fill : null}];
    let x0 = Math.min(...a.points.map(q => q[0])), y0 = Math.min(...a.points.map(q => q[1])), x1 = Math.max(...a.points.map(q => q[0])), y1 = Math.max(...a.points.map(q => q[1]));
    if (a.kind === 'perim'){
      const lb = psLabel(a), size = a.size || 9; a.label = lb.text;
      P.push({k:'text', x:lb.x, y:lb.y, text:lb.text, size, color:a.color, font:'gothic', anchor:'middle'});
      const tw = measureText(lb.text, 'gothic', size).w;
      x0 = Math.min(x0, lb.x - tw / 2); x1 = Math.max(x1, lb.x + tw / 2); y0 = Math.min(y0, lb.y - size); y1 = Math.max(y1, lb.y + size * .3);
    }
    const pad = (a.width || 1) + 2;
    a.x = x0 - pad; a.y = y0 - pad; a.w = x1 - x0 + pad * 2; a.h = y1 - y0 + pad * 2;
    return P;
  },
  move(a, dx, dy){ a.points = a.points.map(([x, y]) => [x + dx, y + dy]); },
});
S.styles.psperim = {color:'#e00000', width:1, size:9};
S.styles.psline = {color:'#e00000', width:1.5};
S.styles.psgon = {color:'#e00000', width:1.5, fill:''};
try { const sv = JSON.parse(localStorage.getItem('pcx.ps') || '{}'); for (const k in PS.tsk) if (sv[k]) Object.assign(S.styles[k], sv[k]); } catch(e){}
const psSave = () => { try { localStorage.setItem('pcx.ps', JSON.stringify({psperim:S.styles.psperim, psline:S.styles.psline, psgon:S.styles.psgon})); } catch(e){} };
function psSnap(ev, x, y){
  const last = PS.pts.at(-1);
  if (!last || !(ev.shiftKey || (S.angleLock && !ev.altKey))) return [x, y];
  return lockAng(last[0], last[1], x, y);
}
function psDraw(){
  if (!PS.pel) return;
  if (!PS.el || PS.el.parentNode !== PS.pel){ PS.el?.remove(); PS.el = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); PS.el.setAttribute('class', 'pcx-ps'); PS.pel.appendChild(PS.el); }
  const W = PS.pel.clientWidth / S.zoom, H = PS.pel.clientHeight / S.zoom, st = S.styles[S.tool] || {};
  PS.el.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const pts = PS.hover ? [...PS.pts, PS.hover] : PS.pts;
  const close = PS.tsk[S.tool] !== 'pline' && pts.length > 2;
  let lab = '';
  if (PS.tsk[S.tool] === 'perim' && pts.length > 1){ const p = pageById(PS.pid); lab = `<text x="${pts.at(-1)[0] + 8}" y="${pts.at(-1)[1] - 8}" font-size="${11 / S.zoom * 1.2}" fill="${st.color}">${'周長 ' + fmtLen(psLen(pts, true), pageRatio(p))}</text>`; }
  PS.el.innerHTML = `<polyline points="${ptsAttr(close ? [...pts, pts[0]] : pts)}" fill="none" stroke="${st.color}" stroke-width="${st.width || 1}" stroke-dasharray="${4 / S.zoom} ${3 / S.zoom}"/>` +
    PS.pts.map(q => `<circle cx="${q[0]}" cy="${q[1]}" r="${2.5 / S.zoom}" fill="${st.color}"/>`).join('') + lab;
}
function psClear(){ PS.el?.remove(); Object.assign(PS, {pid:null, pts:[], hover:null, el:null, pel:null}); removeEventListener('pointermove', psMove); }
function psFinish(){
  const p = pageById(PS.pid), kind = PS.tsk[S.tool];
  // ダブルクリックで同じ所に 2 点入ったら 1 つにする
  const pts = PS.pts.filter((q, i, A) => i === 0 || Math.hypot(q[0] - A[i - 1][0], q[1] - A[i - 1][1]) > .5);
  const need = kind === 'pline' ? 2 : 3;
  if (!p || pts.length < need){ if (PS.pts.length) toast(kind === 'pline' ? '折れ線は 2 点以上クリックしてください' : '3 点以上クリックしてください'); psClear(); return; }
  const st = S.styles[S.tool];
  const a = {id:nid(), type:'pshape', pc:1, kind, points:pts.map(q => [+q[0].toFixed(2), +q[1].toFixed(2)]), color:st.color, width:st.width};
  if (kind === 'perim'){ a.size = st.size || 9; a.ratio = pageRatio(p); ensureScale(p); }
  if (kind === 'pgon' && st.fill) a.fill = st.fill;
  PCX.fresh(a);
  pushUndo(); p.anns.push(a); S.sel = {pid:p.id, aid:a.id};
  psClear();
  renderLayer(p); renderProps(); renderThumbBadge(p); updateButtons();
}
function psDown(e, p, pel){
  if (PS.pid && PS.pid !== p.id) psClear();
  if (!PS.pid){ PS.pid = p.id; PS.pel = pel; addEventListener('pointermove', psMove, {passive:true}); }
  const [x, y] = psSnap(e, ...ptFromEvent(e, pel));
  PS.pts.push([x, y]); PS.hover = null; psDraw();
}
// 頂点を置いている間だけ、カーソルに付いてくる線のために pointermove を受ける
function psMove(e){
  if (!PS.pid || !PS.tsk[S.tool] || !PS.pel) return;
  PS.hover = psSnap(e, ...ptFromEvent(e, PS.pel)); psDraw();
}
addEventListener('dblclick', e => { if (PS.pid && PS.tsk[S.tool]){ e.preventDefault(); e.stopPropagation(); psFinish(); } }, true);
addEventListener('keydown', e => {
  if (!PS.pid || !PS.tsk[S.tool]) return;
  if (e.key === 'Enter'){ e.preventDefault(); e.stopPropagation(); psFinish(); }
  else if (e.key === 'Escape'){ e.stopPropagation(); psClear(); }
  else if (e.key === 'Backspace'){ e.preventDefault(); e.stopPropagation(); PS.pts.pop(); if (!PS.pts.length) psClear(); else psDraw(); }
}, true);
{ const st3 = window.setTool; window.setTool = function(t){ if (PS.pid && t !== S.tool) psClear(); return st3.apply(this, arguments); }; }
// 縮尺を直したら周長も直す（距離・面積と同じ）
{ const spr = window.setPageRatio; window.setPageRatio = function(p, v){ p.anns.forEach(a => { if (a.type === 'pshape' && a.kind === 'perim') a.ratio = v; }); return spr.apply(this, arguments); }; }
const PSI = {
  psperim:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 18 7 6l10-2 3 10-8 6z"/><path d="M9 13h6" stroke-dasharray="2 2"/></svg>',
  psline:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 18l5-9 5 6 4-9 4 4"/></svg>',
  psgon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3l8 6-3 11H7L4 9z"/></svg>',
};
PCX.tool({k:'psperim', name:'周長', icon:PSI.psperim, title:'周長を測る：クリックで頂点、ダブルクリックか Enter で確定（縮尺は距離・面積と同じ）', down:psDown});
PCX.tool({k:'psline', name:'折れ線', icon:PSI.psline, title:'折れ線：クリックで頂点、ダブルクリックか Enter で確定', down:psDown});
PCX.tool({k:'psgon', name:'多角形', icon:PSI.psgon, title:'多角形：クリックで頂点、ダブルクリックか Enter で確定', down:psDown});
Object.assign(NAMES, {psperim:'周長', psline:'折れ線', psgon:'多角形', pshape:'図形'});
const PSH = 'クリックで頂点を置き、ダブルクリックか Enter で確定します。Backspace で 1 点戻す、Esc でやめる、Shift で 45° 刻み。';
Object.assign(HINT, {psperim:'周長を測ります。' + PSH + '縮尺は距離・面積と同じ（距離・面積の道具の右の欄で直せます）。', psline:'折れ線を描きます。' + PSH, psgon:'多角形を描きます。' + PSH + '塗りは右の欄で。'});
st.textContent += '.pcx-ps{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:6;overflow:visible}#viewer.tool-psperim .page,#viewer.tool-psline .page,#viewer.tool-psgon .page{cursor:crosshair}';

// ==================================================================
// 指摘一覧・注釈の一覧を PDF に（PDF-XChange の「注釈の一覧」に相当。A4 縦の表、pdfcore.py summary_pdf）
// ==================================================================
const TYPE_JA = {issue:'指摘', text:'文字', note:'付箋', callout:'引出線', stamp:'スタンプ', dateseal:'日付印', dim:'距離', area:'面積', angle:'角度',
  rect:'四角', ellipse:'楕円', line:'線', arrow:'矢印', cloud:'雲マーク', highlight:'マーカー', ink:'手書き', image:'画像', edittext:'文字修正', whiteout:'白塗り', redact:'墨消し'};
function annRow(a, page){
  let kind = KN[a.type]?.[a.kind] || TYPE_JA[a.type] || a.type, text = '';
  if (a.type === 'issue') text = a.text || '';
  else if (a.type === 'tmark') text = a.kind === 'rp' ? `「${a.text || ''}」→「${a.rep || ''}」` : (a.text || '');
  else if (a.type === 'pshape') text = a.label || '';
  else if (['dim', 'area', 'angle'].includes(a.type)) text = measureLabel(a).text;
  else if (a.text != null) text = String(a.text);
  if (a.type === 'ink' && a.hl) kind = '蛍光ペン';
  return {cells:[a.type === 'issue' ? String(a.n || '') : '', String(page), kind, text, a.by || '', a.type === 'issue' ? (a.done ? '対応済' : '未対応') : ''], done:!!a.done, y:a.y ?? (a.points ? a.points[0][1] : 0) ?? 0, x:a.x ?? 0};
}
async function summaryPDF(issuesOnly){
  if (!S.pages.length) return toast('先に PDF を開いてください');
  let rows;
  if (issuesOnly){
    const only = $('#isOpenOnly')?.checked;
    rows = allIssues().filter(o => !only || !o.a.done).map(o => annRow(o.a, o.page));
  } else {
    rows = [];
    S.pages.forEach((p, i) => p.anns.filter(a => !(a.type === 'ink' && !a.hl) && a.type !== 'tape' && a.type !== 'pbg').map(a => annRow(a, i + 1))
      .sort((m, n) => m.y - n.y || m.x - n.x).forEach(r => rows.push(r)));
    rows.forEach((r, i) => { if (!r.cells[0]) r.cells[0] = String(i + 1); });
  }
  if (!rows.length) return toast(issuesOnly ? '指摘はまだありません' : '書き込みはまだありません');
  const name = String(S.fileName || '資料').replace(/\.pdf$/i, ''), d = new Date();
  const ymd = `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
  const title = (issuesOnly ? '指摘一覧　' : '注釈の一覧　') + name;
  const sub = issuesOnly ? `全 ${rows.length} 件・未対応 ${rows.filter(r => !r.done).length} 件　${ymd}` : `全 ${rows.length} 件　${ymd}`;
  busy(true);
  let bytes;
  try { bytes = await call('summary', {title, sub, rows:rows.map(r => ({cells:r.cells, done:r.done}))}); }
  catch(e){ busy(false); return toast('一覧を作れませんでした：' + (e.message || e), 5000); }
  busy(false);
  PCX.lastSummary = bytes;   // 試験用
  await saveBlob(name + (issuesOnly ? '_指摘一覧.pdf' : '_注釈一覧.pdf'), async () => new Blob([bytes], {type:'application/pdf'}), {description:'PDF', accept:{'application/pdf':['.pdf']}});
}
PCX.summaryPDF = summaryPDF;
{ const btns = $('#dIssues .btns'), csv = $('#isCsv');
  if (btns && csv){ const b = document.createElement('button'); b.type = 'button'; b.id = 'isPdf'; b.textContent = 'PDF に書き出す'; b.title = '指摘の一覧を A4 の表の PDF にします（「未対応だけ表示」が入なら未対応だけ）'; b.onclick = () => summaryPDF(true); csv.after(b); } }
PCX.menu('注釈の一覧（PDF）', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 3h8l4 4v14H6z"/><path d="M9 11h6M9 15h6M9 19h4"/></svg>', () => summaryPDF(false), 'すべての書き込み（手書きを除く）を、ページ・種類・内容の表の PDF にします');

// ==================================================================
// XFDF の書き出し・読み込み（Acrobat・PDF-XChange と注釈だけをやりとりする）
// ・書き出し：「注釈として保存」と同じ PDF を作り、その注釈を XFDF に（pdfcore.py xfdf_from_pdf）
//   注釈にならない書き込み（雲マーク・指摘番号・距離など、PDF に平らに描くもの）は入らないので数を知らせる
// ・読み込み：XFDF の注釈をページの複製に付けて、開くときと同じ取り込みで書き込みにする（xfdf_to_anns）。page は 0 始まりのページ順
// ==================================================================
const XF_NATIVE = new Set(['text', 'note', 'rect', 'ellipse', 'line', 'arrow', 'ink', 'highlight', 'tmark', 'pshape']);   // pdfcore.py NATIVE
async function xfdfOut(){
  if (!S.pages.length) return toast('先に PDF を開いてください');
  const all = S.pages.flatMap(p => p.anns), flat = all.filter(a => !XF_NATIVE.has(a.type) && a.type !== 'tape' && a.type !== 'pbg').length;
  if (!all.length) return toast('書き込みはまだありません');
  busy(true);
  let xml;
  try {
    const bl = await exportPDF(S.pages, {annotMode:'annot'});
    xml = await call('xfdfOut', {data:new Uint8Array(await bl.arrayBuffer()), name:S.fileName || ''});
  } catch(e){ busy(false); return toast('XFDF を作れませんでした：' + (e.message || e), 5000); }
  busy(false);
  PCX.lastXfdf = xml;   // 試験用
  const name = String(S.fileName || '資料').replace(/\.pdf$/i, '') + '.xfdf';
  await saveBlob(name, async () => new Blob([xml], {type:'application/vnd.adobe.xfdf'}), {description:'XFDF（注釈）', accept:{'application/vnd.adobe.xfdf':['.xfdf']}});
  if (flat) toast(`XFDF に入らない書き込みが ${flat} 件あります（雲マーク・指摘番号・距離など、PDF に平らに描くもの）`, 6000);
}
async function xfdfIn(text){
  if (!S.pages.length) return toast('先に PDF を開いてから、XFDF を読み込んでください');
  busy(true);
  let r;
  try { r = await call('xfdfIn', {xml:text, pages:S.pages.map(p => ({src:p.src, index:p.index ?? 0, rot:p.rot || 0, w:p.bw, h:p.bh}))}); }
  catch(e){ busy(false); return toast('XFDF を読めませんでした：' + (e.message || e), 6000); }
  busy(false);
  let n = 0;
  const ent = Object.entries(r.pages || {});
  if (ent.some(([, L]) => L.length)) pushUndo();
  ent.forEach(([i, L]) => { const p = S.pages[+i]; if (!p) return; L.forEach(a => { p.anns.push({...a, id:nid()}); n++; }); });
  S.dirty = S.dirty || n > 0;
  renderAll();
  const sk = Object.entries(r.skipped || {}).map(([k, v]) => `${k} ${v} 件`).join('・');
  toast(`XFDF から ${n} 件の書き込みを入れました` + (sk ? `（読めなかったもの：${sk}）` : ''), sk ? 7000 : 3500);
  return {n, skipped:r.skipped};
}
PCX.xfdfOut = xfdfOut; PCX.xfdfIn = xfdfIn;
const XFI = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/><path d="M9 13l2 2-2 2M13 17h3"/></svg>';
PCX.menu('XFDF に書き出す', XFI, xfdfOut, '書き込みを XFDF（Acrobat・PDF-XChange の注釈の形式）で書き出します');
PCX.menu('XFDF を読み込む', XFI, () => {
  const i = document.createElement('input'); i.type = 'file'; i.accept = '.xfdf,.xml,application/vnd.adobe.xfdf';
  i.onchange = async () => { const f = i.files[0]; if (f) xfdfIn(await f.text()); };
  i.click();
}, 'XFDF（Acrobat・PDF-XChange で書き出した注釈）を、いま開いている PDF に書き込みとして入れます');

// ==================================================================
// 墨消し（PC だけ）：囲んだ範囲・選んだ文字を黒く塗り、保存するときにその範囲の文字・画像・図形を PDF から本当に消す
// ・書き込みは本体の {type:'redact'}（pdfcore.py が apply_redactions で消す）に pc:1 を付けたもの（iPad では表示だけ）
// ・保存するまでは黒い四角を置いただけ（元に戻せる）。保存した PDF では元に戻せない
// ==================================================================
function addRedacts(p, rects){
  if (!rects.length) return;
  pushUndo();
  const made = rects.map(([x, y, w, h]) => ({id:nid(), type:'redact', pc:1, x:+x.toFixed(2), y:+y.toFixed(2), w:+w.toFixed(2), h:+h.toFixed(2), fill:S.styles.pcredact.fill}));
  p.anns.push(...made);
  S.dirty = true;
  renderLayer(p); renderProps(); renderThumbBadge(p); updateButtons();
  if (!localStorage.getItem('pcx.redactSeen')){ try { localStorage.setItem('pcx.redactSeen', '1'); } catch(e){} toast('墨消しは保存するときに、黒い範囲の文字・画像・図形を PDF から消します（保存した PDF では元に戻せません）', 7000); }
  return made;
}
S.styles.pcredact = {fill:'#000000'};
function redactDown(e, p, pel){
  const [x0, y0] = ptFromEvent(e, pel), [W, H] = vis(p), cl = (v, m) => Math.max(0, Math.min(m, v));
  const g = document.createElement('div'); g.className = 'pcx-crop'; g.style.background = 'rgba(17,24,39,.45)'; pel.appendChild(g);
  let r = null;
  const mv = ev => {
    const [x, y] = ptFromEvent(ev, pel);
    r = [cl(Math.min(x, x0), W), cl(Math.min(y, y0), H), cl(Math.max(x, x0), W), cl(Math.max(y, y0), H)];
    const PW = pel.clientWidth / S.zoom, PH = pel.clientHeight / S.zoom;
    Object.assign(g.style, {left:r[0] / PW * 100 + '%', top:r[1] / PH * 100 + '%', width:(r[2] - r[0]) / PW * 100 + '%', height:(r[3] - r[1]) / PH * 100 + '%'});
  };
  const up = () => {
    removeEventListener('pointermove', mv); removeEventListener('pointerup', up); g.remove();
    if (r && r[2] - r[0] >= 2 && r[3] - r[1] >= 2) addRedacts(p, [[r[0], r[1], r[2] - r[0], r[3] - r[1]]]);
  };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}
PCX.tool({k:'pcredact', name:'墨消し', title:'墨消し：範囲を囲むと黒く塗り、保存するときにその範囲の文字・画像・図形を PDF から消します（文字の選択の欄からも）',
  icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="9" width="18" height="7" fill="currentColor"/><path d="M3 5h8M3 20h12"/></svg>', down:redactDown});
NAMES.pcredact = '墨消し';
HINT.pcredact = '範囲をドラッグで囲むと黒く塗ります。保存するとき（平らに保存・注釈として保存のどちらも）に、その範囲の文字・画像・図形を PDF から消します。保存するまでは元に戻せます。文字だけ消すときは「文字の選択」で選んで欄の「墨消し」。';
{ // 文字の選択の欄に「墨消し」を足す
  const sb0 = selBar;
  selBar = function(pel, r){
    sb0(pel, r);
    const b = document.createElement('button'); b.type = 'button'; b.dataset.a = 'redact'; b.textContent = '墨消し';
    b.onclick = ev => { ev.stopPropagation(); const p = pageById(SEL.pid), rr = rangeOf(SEL.F, SEL.i0, SEL.i1); addRedacts(p, rr.q.map(([x, y, w, h]) => [x - .5, y - .5, w + 1, h + 1])); selClear(); };
    SEL.bar?.appendChild(b);
  };
}

// ==================================================================
// リンク（優先 B）：囲んだ枠に URL かページへのリンクを付ける。保存した PDF ではリンクの注釈（枠の線は描かない）
// ・書き込みは {type:'plink', pc:1, x,y,w,h, uri | tpid（行き先のページ id）, tpi（書き出す PDF の中のページ番号）}
// ・画面では薄い青の枠。右の欄でリンク先を直す・開く。iPad では表示だけ
// ==================================================================
PCX.kind('plink', {
  prims(a){ return [{k:'rect', x:a.x, y:a.y, w:a.w, h:a.h, fill:'#2B5D9B', opacity:.08}, {k:'rect', x:a.x, y:a.y, w:a.w, h:a.h, color:'#2B5D9B', width:.75}]; },
});
function linkTarget(v){
  v = String(v || '').trim(); if (!v) return null;
  if (/^\d+$/.test(v)){ const p = S.pages[+v - 1]; if (!p) { toast(`${v} ページはありません（全 ${S.pages.length} ページ）`); return null; } return {tpid:p.id, tpi:+v - 1}; }
  if (/^(https?:\/\/|mailto:)/i.test(v)) return {uri:v};
  if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(v)) return {uri:'https://' + v};
  toast('URL（https://…）かページ番号を入れてください'); return null;
}
const linkText = a => a.uri ? a.uri : a.tpid ? `${S.pages.findIndex(p => p.id === a.tpid) + 1} ページ` : '';
function linkDown(e, p, pel){
  const [x0, y0] = ptFromEvent(e, pel), [W, H] = vis(p), cl = (v, m) => Math.max(0, Math.min(m, v));
  const g = document.createElement('div'); g.className = 'pcx-crop'; pel.appendChild(g);
  let r = null;
  const mv = ev => {
    const [x, y] = ptFromEvent(ev, pel);
    r = [cl(Math.min(x, x0), W), cl(Math.min(y, y0), H), cl(Math.max(x, x0), W), cl(Math.max(y, y0), H)];
    const PW = pel.clientWidth / S.zoom, PH = pel.clientHeight / S.zoom;
    Object.assign(g.style, {left:r[0] / PW * 100 + '%', top:r[1] / PH * 100 + '%', width:(r[2] - r[0]) / PW * 100 + '%', height:(r[3] - r[1]) / PH * 100 + '%'});
  };
  const up = () => {
    removeEventListener('pointermove', mv); removeEventListener('pointerup', up);
    if (!r || r[2] - r[0] < 4 || r[3] - r[1] < 4){ g.remove(); return; }
    const t = linkTarget(prompt('リンク先：URL（https://…）か、このファイルのページ番号（例 5）', ''));
    g.remove();
    if (!t) return;
    const a = {id:nid(), type:'plink', pc:1, x:+r[0].toFixed(2), y:+r[1].toFixed(2), w:+(r[2] - r[0]).toFixed(2), h:+(r[3] - r[1]).toFixed(2), ...t};
    PCX.fresh(a); pushUndo(); p.anns.push(a); S.sel = {pid:p.id, aid:a.id}; S.dirty = true;
    renderLayer(p); renderProps(); renderThumbBadge(p); updateButtons();
  };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}
PCX.tool({k:'plink', name:'リンク', title:'リンク：範囲を囲んで、URL かこのファイルのページ番号を入れる（保存した PDF でクリックできる）',
  icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>', down:linkDown});
NAMES.plink = 'リンク';
HINT.plink = '範囲をドラッグで囲み、URL（https://…）かこのファイルのページ番号を入れます。保存した PDF ではその範囲をクリックすると開きます（枠の線は保存しません）。ページを並べ替えても行き先のページについていきます。';
// 書き出すときに、行き先のページを書き出す PDF の中の番号にする（一部のページだけ書き出すときも）
{ const es0 = window.exportSpec;
  window.exportSpec = async function(pages){
    const spec = await es0.apply(this, arguments);
    spec.pages.forEach(pg => (pg.annotations || []).forEach(a => { if (a.type === 'plink' && a.tpid) a.tpi = pages.findIndex(p => p.id === a.tpid); }));
    return spec;
  }; }
// 右の欄：リンク先を直す・開く
{ const rp1 = window.renderProps;
  window.renderProps = function(){
    const r = rp1.apply(this, arguments);
    const box = $('#props'); let a = null, p = null;
    if (S.sel){ p = pageById(S.sel.pid); a = p?.anns.find(x => x.id === S.sel.aid); }
    if (!box || !a || a.type !== 'plink') return r;
    const d = document.createElement('div'); d.className = 'row'; d.style.display = 'block';
    d.innerHTML = '<label style="display:block;margin-bottom:4px">リンク先（URL かページ番号）</label><input type="text" style="width:100%;box-sizing:border-box"><div style="margin-top:6px"><button type="button" class="tb">開く</button></div>';
    const inp = d.querySelector('input'); inp.value = a.uri || (a.tpid ? String(S.pages.findIndex(q => q.id === a.tpid) + 1) : '');
    inp.addEventListener('change', () => { const t = linkTarget(inp.value); if (!t) return; pushUndo(); delete a.uri; delete a.tpid; delete a.tpi; Object.assign(a, t); renderLayer(p); renderProps(); });
    d.querySelector('button').onclick = () => { if (a.uri) window.open(a.uri, '_blank', 'noopener'); else if (a.tpid && pageById(a.tpid)) scrollToPage(a.tpid); };
    box.querySelector('h3')?.after(d);
    return r;
  }; }

// ==================================================================
// しおりの編集（優先 B）：本体のしおり（追加・名前・段・外す）に、PC では「見ているページへ移す」「上へ・下へ」と、
// 文字の選択の欄の「しおり」（選んだ文字の名前で、そのページに付ける）を足す
// ==================================================================
{ const rt0 = window.renderToc;
  window.renderToc = function(){
    const r = rt0.apply(this, arguments);
    const act = document.querySelector('#tocList .toc-act'); if (!act || !tocSel) return r;
    const p = pageById(tocSel[0]), list = p ? tocOf(p) : [];
    const mk = (k, t, title, dis) => { const b = document.createElement('button'); b.className = 'tb'; b.dataset.pta = k; b.textContent = t; b.title = title; b.disabled = !!dis; return b; };
    act.append(mk('move', '見ているページへ', 'このしおりの行き先を、いま見ているページに移す', !p),
      mk('prev', '↑', '同じページの中で 1 つ前へ', tocSel[1] <= 0), mk('next', '↓', '同じページの中で 1 つ後へ', tocSel[1] >= list.length - 1));
    act.querySelectorAll('[data-pta]').forEach(b => b.onclick = ev => { ev.stopPropagation(); tocMore(b.dataset.pta); });
    return r;
  }; }
function tocMore(k){
  const p = pageById(tocSel && tocSel[0]); if (!p) return;
  const list = tocOf(p).map(e => ({...e})), i = tocSel[1], e = list[i]; if (!e) return;
  if (k === 'move'){
    const q = pageById(S.cur); if (!q || q === p) return;
    pushUndo(); list.splice(i, 1); setToc(p, list);
    const ql = tocOf(q).map(x => ({...x})); ql.push(e); setToc(q, ql); tocSel = [q.id, ql.length - 1];
    toast(`しおり「${e.t}」の行き先を ${S.pages.indexOf(q) + 1} ページに移しました`);
  } else {
    const j = k === 'prev' ? i - 1 : i + 1; if (j < 0 || j >= list.length) return;
    pushUndo(); [list[i], list[j]] = [list[j], list[i]]; setToc(p, list); tocSel = [p.id, j];
  }
  renderThumbs(); renderToc();
}
PCX.tocMore = tocMore;
{ const sb1 = selBar;
  selBar = function(pel, r){
    sb1(pel, r);
    const b = document.createElement('button'); b.type = 'button'; b.dataset.a = 'toc'; b.textContent = 'しおり';
    b.onclick = ev => {
      ev.stopPropagation();
      const p = pageById(SEL.pid), t = selText().replace(/\s+/g, ' ').trim().slice(0, 120); if (!p || !t) return;
      let lv = 1; const i = S.pages.indexOf(p);
      for (let j = i; j >= 0; j--){ const l = tocOf(S.pages[j]); if (l.length){ lv = l[l.length - 1].lv; break; } }
      pushUndo(); setToc(p, [...tocOf(p).map(x => ({...x})), {t, lv}]); selClear();
      renderThumbs(); renderToc(); toast(`しおり「${t}」を ${i + 1} ページに付けました`);
    };
    SEL.bar?.appendChild(b);
  };
}


// ==================================================================
// 文書のプロパティ（優先 B）：題名・作成者・サブタイトル・キーワード。保存した PDF の文書情報（pdfcore.py は options.meta を書く）
// ・先頭のページに p.docMeta として持つ（自動保存・同時編集でも残る）。書き出すときは書き出すページ、無ければ全ページで最初に見つかったもの
// ==================================================================
const META_F = [['title', '題名'], ['author', '作成者'], ['subject', 'サブタイトル'], ['keywords', 'キーワード']];
function docMetaOf(pages){ const p = (pages || S.pages).find(q => q.docMeta); return p ? p.docMeta : null; }
function openMeta(){
  if (!S.pages.length) return toast('先に PDF を開いてください');
  let dlg = $('#pcxMeta');
  if (!dlg){
    dlg = document.createElement('dialog'); dlg.id = 'pcxMeta';
    dlg.innerHTML = '<form method="dialog"><h2>文書のプロパティ</h2>' + META_F.map(([k, l]) => `<div class="r"><label style="min-width:7em">${l}</label><input type="text" data-m="${k}" style="flex:1"></div>`).join('') +
      '<p class="note2">保存した PDF の文書情報（Acrobat の「文書のプロパティ」の概要）に入ります。空の欄は元の PDF の値のままです。</p>' +
      '<div class="btns"><button type="button" class="ok" data-save>決める</button><button value="cancel">やめる</button></div></form>';
    document.body.appendChild(dlg);
    dlg.querySelector('[data-save]').onclick = () => {
      const m = {}; dlg.querySelectorAll('[data-m]').forEach(i => { const v = i.value.trim(); if (v) m[i.dataset.m] = v; });
      pushUndo(); S.pages.forEach(p => delete p.docMeta); if (Object.keys(m).length) S.pages[0].docMeta = m;
      S.dirty = true; updateButtons(); dlg.close(); toast('文書のプロパティを決めました（保存すると PDF に入ります）');
    };
  }
  const m = docMetaOf() || {};
  dlg.querySelectorAll('[data-m]').forEach(i => { i.value = m[i.dataset.m] || ''; });
  if (!m.title) dlg.querySelector('[data-m=title]').placeholder = String(S.fileName || '').replace(/\.pdf$/i, '');
  dlg.showModal();
}
PCX.openMeta = openMeta;
{ const es1 = window.exportSpec;
  window.exportSpec = async function(pages){
    const spec = await es1.apply(this, arguments);
    // 一部だけ書き出すときも文書の情報は同じ
    const m = docMetaOf(pages) || docMetaOf(S.pages); if (m){ spec.options = spec.options || {}; spec.options.meta = {...(spec.options.meta || {}), ...m}; }
    return spec;
  }; }
PCX.menu('文書のプロパティ', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 3h8l4 4v14H6z"/><path d="M9 12h6M9 16h4"/><circle cx="16" cy="17" r="0.5"/></svg>', openMeta, '題名・作成者・サブタイトル・キーワード（保存した PDF の文書情報）');
// ==================================================================
// 背景（優先 B）：ページの紙の色を変える。メニューの「背景…」で色とページ（見ているページ／すべて）を選ぶ
// ・書き込みは {type:'pbg', pc:1, x:0, y:0, w, h, fill}（1 ページに 1 つ、付け直すと置き換え）。prims は持たない（回転してもずれない）
// ・画面は index.html の annEl がページ全体に背景色で描き、app.css の mix-blend-mode:multiply で中身の上に乗算で重ねる（選べない）
// ・保存は pdfcore.py の draw_pbg：墨消しの後、ページ全体に /BM /Multiply で重ねる（白い所だけ色が付く。スキャンでも見える）
// ==================================================================
function openBg(){
  if (!S.pages.length) return toast('先に PDF を開いてください');
  let dlg = $('#pcxBg');
  if (!dlg){
    dlg = document.createElement('dialog'); dlg.id = 'pcxBg';
    dlg.innerHTML = '<form method="dialog"><h2>背景</h2><div class="r"><label style="min-width:5em">色</label><input type="color" data-c value="#fff8e1"></div>' +
      '<div class="r"><label style="min-width:5em">ページ</label><label><input type="radio" name="pbgp" value="cur" checked> 見ているページ</label><label><input type="radio" name="pbgp" value="all"> すべてのページ</label></div>' +
      '<p class="note2">紙の白い所に色を付けます（文字・図・スキャンの画像はそのまま見えます）。保存した PDF にも平らに入り、開き直すと書き込みには戻りません。</p>' +
      '<div class="btns"><button type="button" class="ok" data-set>付ける</button><button type="button" data-del>外す</button><button value="cancel">やめる</button></div></form>';
    document.body.appendChild(dlg);
    const pagesOf = () => dlg.querySelector('[name=pbgp]:checked').value === 'all' ? S.pages : [pageById(S.cur) || S.pages[0]];
    dlg.querySelector('[data-set]').onclick = () => {
      const col = dlg.querySelector('[data-c]').value; pushUndo();
      pagesOf().forEach(p => { p.anns = p.anns.filter(a => a.type !== 'pbg'); const [w, h] = vis(p); p.anns.unshift({id:nid(), type:'pbg', pc:1, x:0, y:0, w, h, fill:col}); });
      S.dirty = true; renderAll(); dlg.close();
    };
    dlg.querySelector('[data-del]').onclick = () => {
      const ps = pagesOf().filter(p => p.anns.some(a => a.type === 'pbg')); dlg.close();
      if (!ps.length) return toast('背景は付いていません');
      pushUndo(); ps.forEach(p => { p.anns = p.anns.filter(a => a.type !== 'pbg'); }); S.dirty = true; renderAll();
    };
  }
  dlg.showModal();
}
PCX.openBg = openBg;
PCX.menu('背景…', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="3" width="16" height="18" rx="1" fill="currentColor" opacity=".2"/><rect x="4" y="3" width="16" height="18" rx="1"/></svg>', openBg, 'ページの紙の色を変える（白い所に色を付ける。保存した PDF にも入る）');
// ==================================================================
// グレースケールで保存（優先 B）：色の付いた PDF を、文字・線は PDF のまま灰色にして「名前_グレー.pdf」で保存する
// ・worker の 1 回の呼び出し（gray）で、平らにした PDF を作る→灰色にする（pdfgray.py、初めて使うときだけ読む）→バイト列を返す
// ・開いている資料は変えない（S.dirty も変えない）。パスワード・透かし・用紙の設定は付けない
// ・グラデーション・特色など書き換えない色が残ったら知らせる
// ==================================================================
async function grayPDF(){
  if (!S.pages.length) return toast('先に PDF を開いてください');
  if (S.pages.length > 300 && !confirm(`${S.pages.length} ページあります。灰色にするのに時間とメモリがかかります。続けますか？`)) return;
  const name = String(S.fileName || '資料').replace(/\.pdf$/i, '') + '_グレー.pdf';
  let r = null;
  const t0 = performance.now();
  let saved;
  try {
    saved = await saveBlob(name, async () => {
      busy(true);
      try {
        const spec = await exportSpec(S.pages, {annotMode:'flat', paper:'', watermark:null, compress:true, password:''});
        r = await call('gray', spec);
        return new Blob([r.data], {type:'application/pdf'});
      } finally { busy(false); }
    });
  } catch(e){ busy(false); return toast('グレースケールで保存できませんでした：' + (e.message || e), 6000); }
  PCX.lastGray = r && {data:r.data, info:r.info, ms:Math.round(performance.now() - t0)};   // 試験用
  if (!saved) return;
  const cp = r.info.color_pages || [];
  if (cp.length) toast(`保存しました：${saved}。色が残った所があります（グラデーション・特色など）：${cp.slice(0, 10).join('・')}${cp.length > 10 ? ' ほか' : ''} ページ`, 8000);
  else toast('グレースケールで保存しました：' + saved + '（パスワード・透かしが要るときは、開き直して保存で付けます）', 5000);
}
PCX.grayPDF = grayPDF;
PCX.menu('グレースケールで保存', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8"/><path d="M12 4v16" /><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" opacity=".35"/></svg>', grayPDF, '色を灰色にした PDF を「名前_グレー.pdf」で保存します（文字・線は PDF のまま。開いている資料は変えません）');
// ==================================================================
// 定規・方眼・ガイド（優先 B）：画面だけ（PDF・同時編集・元に戻す・変更ありには入れない）
// ・定規：viewer の上と左の端に 18px の帯を重ねる。0 は見ているページ（S.cur）の見た目の左上、目盛りは紙の上の mm
//   スクロール・拡大のときだけ requestAnimationFrame で 1 コマ 1 回描き直す（入のときだけ受け口を付ける）
// ・方眼：各ページに 10mm（細線 5mm）の線を SVG で重ねる（canvas を増やさない。拡大しても viewBox で合う）
// ・ガイド：定規から引き出すと縦・横の線。ページ id ごとの位置（見た目の pt）を端末だけに持つ（localStorage pcx.guides.<資料>）
//   線をつまんで動かす、定規へ戻すと消える。回転・トリミングしたページのガイドは消す
// ==================================================================
const MM = 72 / 25.4, RW = 18, GC = '#2B5D9B';
const RG = {ruler:false, grid:false, raf:0, top:null, left:null, corner:null, bR:null, bG:null};
st.textContent += `.pcx-rul{position:fixed;z-index:40;background:#F8F9FA;color:#4B5563;font:10px/1 system-ui,sans-serif;overflow:hidden;user-select:none;touch-action:none}` +
  `.pcx-rul.t{cursor:row-resize;border-bottom:1px solid #D1D5DB}.pcx-rul.l{cursor:col-resize;border-right:1px solid #D1D5DB}.pcx-rul.c{cursor:default;border-right:1px solid #D1D5DB;border-bottom:1px solid #D1D5DB}` +
  `.pcx-rul svg{position:absolute;left:0;top:0;overflow:visible}` +
  `.pcx-grid,.pcx-gds{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible;z-index:3}` +
  `.pcx-gl{position:absolute;pointer-events:auto}.pcx-gl.gh{left:0;right:0;height:7px;margin-top:-3px;cursor:row-resize}.pcx-gl.gv{top:0;bottom:0;width:7px;margin-left:-3px;cursor:col-resize}` +
  `.pcx-gl::after{content:'';position:absolute;background:${GC}}.pcx-gl.gh::after{left:0;right:0;top:3px;height:1px}.pcx-gl.gv::after{top:0;bottom:0;left:3px;width:1px}` +
  `.pcx-gtmp{position:fixed;z-index:41;background:${GC};pointer-events:none}` +
  `body.nb-view .pcx-gl{pointer-events:none}#moreMenu .mm-sec[data-sec=pcedit] .tb.on{background:#E8EEF6;color:#2B5D9B}`;
function curPage(){ return pageById(S.cur) || S.pages[0]; }

// ---- 定規 ----
function rulerDraw(){
  RG.raf = 0;
  if (!RG.ruler) return;
  const vr = viewer.getBoundingClientRect(), cw = viewer.clientWidth, ch = viewer.clientHeight;
  Object.assign(RG.top.style, {left:vr.left + 'px', top:vr.top + 'px', width:cw + 'px', height:RW + 'px'});
  Object.assign(RG.left.style, {left:vr.left + 'px', top:vr.top + 'px', width:RW + 'px', height:ch + 'px'});
  Object.assign(RG.corner.style, {left:vr.left + 'px', top:vr.top + 'px', width:RW + 'px', height:RW + 'px'});
  const p = curPage(), pel = p && pageEl(p.id);
  if (!pel){ RG.top.innerHTML = RG.left.innerHTML = ''; return; }
  const r = pel.getBoundingClientRect(), [W] = vis(p), pxmm = r.width / W * MM;   // 画面の px／紙の mm（なめらかな拡大の途中も合う）
  RG.top.dataset.ox = r.left - vr.left; RG.left.dataset.oy = r.top - vr.top; RG.top.dataset.pxmm = pxmm;
  RG.top.innerHTML = ticks(r.left - vr.left, cw, pxmm, false);
  RG.left.innerHTML = ticks(r.top - vr.top, ch, pxmm, true);
}
function ticks(o, len, pxmm, vert){
  const step = pxmm >= 4 ? 1 : pxmm * 5 >= 4 ? 5 : 10, lab = pxmm * 10 >= 28 ? 10 : pxmm * 50 >= 28 ? 50 : 100;
  let d = '', t = '';
  for (let mm = Math.ceil(-o / pxmm / step) * step; o + mm * pxmm <= len; mm += step){
    const x = Math.round(o + mm * pxmm) + 0.5, L = mm % 10 === 0 ? 9 : mm % 5 === 0 ? 6 : 3;
    d += vert ? `M${RW - L} ${x}H${RW}` : `M${x} ${RW - L}V${RW}`;
    if (mm % lab === 0) t += vert ? `<text x="12" y="${x - 2}" transform="rotate(-90 12 ${x - 2})">${mm}</text>` : `<text x="${x + 2}" y="9">${mm}</text>`;
  }
  return `<svg width="${vert ? RW : len}" height="${vert ? len : RW}"><path d="${d}" stroke="#4B5563" stroke-width="1"/><g fill="#4B5563">${t}</g></svg>`;
}
const rulerSoon = () => { if (RG.ruler && !RG.raf) RG.raf = requestAnimationFrame(rulerDraw); };
function setRuler(on){
  if (on === RG.ruler) return;
  RG.ruler = on;
  if (on){
    RG.top = document.createElement('div'); RG.top.className = 'pcx-rul t'; RG.top.title = '下へ引き出すと横のガイド';
    RG.left = document.createElement('div'); RG.left.className = 'pcx-rul l'; RG.left.title = '右へ引き出すと縦のガイド';
    RG.corner = document.createElement('div'); RG.corner.className = 'pcx-rul c'; RG.corner.title = '単位：mm（見ているページの左上が 0）';
    document.body.append(RG.top, RG.left, RG.corner);
    RG.top.addEventListener('pointerdown', e => guideDrag(e, 'h', null));
    RG.left.addEventListener('pointerdown', e => guideDrag(e, 'v', null));
    viewer.addEventListener('scroll', rulerSoon, {passive:true});
    viewer.addEventListener('wheel', rulerSoon, {passive:true});
    addEventListener('resize', rulerSoon);
    rulerDraw();
  } else {
    cancelAnimationFrame(RG.raf); RG.raf = 0;
    viewer.removeEventListener('scroll', rulerSoon); viewer.removeEventListener('wheel', rulerSoon); removeEventListener('resize', rulerSoon);
    RG.top.remove(); RG.left.remove(); RG.corner.remove(); RG.top = RG.left = RG.corner = null;
  }
  guidesAll();
  if (RG.bR) RG.bR.classList.toggle('on', on);
  try { localStorage.setItem('pcx.ruler', on ? '1' : ''); } catch(e){}
}

// ---- 方眼 ----
function gridSVG(p){
  const [W, H] = vis(p), s5 = 5 * MM;
  let thin = '', thick = '';
  for (let i = 1; i * s5 < W; i++){ const x = (i * s5).toFixed(3); if (i % 2) thin += `M${x} 0V${H}`; else thick += `M${x} 0V${H}`; }
  for (let i = 1; i * s5 < H; i++){ const y = (i * s5).toFixed(3); if (i % 2) thin += `M0 ${y}H${W}`; else thick += `M0 ${y}H${W}`; }
  return `<svg class="pcx-grid" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path d="${thin}" stroke="rgba(43,93,155,.16)" stroke-width="1" vector-effect="non-scaling-stroke" fill="none"/><path d="${thick}" stroke="rgba(43,93,155,.38)" stroke-width="1" vector-effect="non-scaling-stroke" fill="none"/></svg>`;
}
function gridAll(){
  pagesEl.querySelectorAll('.page').forEach(el => {
    el.querySelector(':scope > .pcx-grid')?.remove();
    const p = RG.grid && pageById(el.dataset.pid);
    if (p) el.insertAdjacentHTML('beforeend', gridSVG(p));
  });
}
function setGrid(on){
  if (on === RG.grid) return;
  RG.grid = on; gridAll();
  if (RG.bG) RG.bG.classList.toggle('on', on);
  try { localStorage.setItem('pcx.grid', on ? '1' : ''); } catch(e){}
}

// ---- ガイド（端末だけ） ----
const gKey = () => 'pcx.guides.' + String(S.fileName || '').replace(/\.pdf$/i, '');
function gLoad(){ try { return JSON.parse(localStorage.getItem(gKey()) || '{}'); } catch(e){ return {}; } }
function gSave(G){ try { if (Object.keys(G).length) localStorage.setItem(gKey(), JSON.stringify(G)); else localStorage.removeItem(gKey()); } catch(e){} }
// ページのガイド。id で探し、無ければ同じ順番・同じ向き・同じ大きさのページ（開き直してページの id が変わったとき）
function gOf(G, p, i){
  const [W, H] = vis(p), same = g => g && g.rot === (p.rot || 0) && Math.abs(g.pw - W) < 0.5 && Math.abs(g.ph - H) < 0.5;
  const g = G[p.id] || Object.values(G).find(x => x.i === i);
  if (!g) return null;
  if (!same(g)){ return 'drop'; }
  return g;
}
function guidesAll(){
  pagesEl.querySelectorAll('.page > .pcx-gds').forEach(x => x.remove());
  if (!RG.ruler || !S.pages.length) return;
  const G = gLoad(); let changed = false;
  S.pages.forEach((p, i) => {
    const g = gOf(G, p, i);
    if (g === 'drop'){ for (const k in G) if (k === p.id || G[k].i === i) delete G[k]; changed = true; return; }   // 回転・トリミングしたページは消す
    if (!g || (!g.h.length && !g.v.length)) return;
    if (!G[p.id]){ for (const k in G) if (G[k] === g) delete G[k]; G[p.id] = g; changed = true; }
    const el = pageEl(p.id); if (!el) return;
    const [W, H] = vis(p), box = document.createElement('div'); box.className = 'pcx-gds';
    g.h.forEach((y, k) => { const d = document.createElement('div'); d.className = 'pcx-gl gh'; d.style.top = (y / H * 100) + '%'; d.dataset.k = k; box.appendChild(d); });
    g.v.forEach((x, k) => { const d = document.createElement('div'); d.className = 'pcx-gl gv'; d.style.left = (x / W * 100) + '%'; d.dataset.k = k; box.appendChild(d); });
    box.addEventListener('pointerdown', e => { const d = e.target.closest('.pcx-gl'); if (d) guideDrag(e, d.classList.contains('gh') ? 'h' : 'v', {pid:p.id, k:+d.dataset.k, el:d}); });
    el.appendChild(box);
  });
  if (changed) gSave(G);
}
// 定規から引き出す（from=null）・置いたガイドをつまむ。定規の上（または外）で離すと消える
function guideDrag(e, dir, from){
  if (e.button !== 0) return;
  e.preventDefault(); e.stopPropagation();
  const vr = viewer.getBoundingClientRect(), tmp = document.createElement('div'); tmp.className = 'pcx-gtmp';
  if (from) from.el.style.visibility = 'hidden';
  const place = ev => { if (dir === 'h') Object.assign(tmp.style, {left:vr.left + 'px', width:viewer.clientWidth + 'px', top:ev.clientY + 'px', height:'1px'});
    else Object.assign(tmp.style, {top:vr.top + 'px', height:viewer.clientHeight + 'px', left:ev.clientX + 'px', width:'1px'}); };
  place(e); document.body.appendChild(tmp);
  const mv = ev => place(ev);
  const up = ev => {
    removeEventListener('pointermove', mv, true); removeEventListener('pointerup', up, true); tmp.remove();
    const G = gLoad();
    if (from){ const g = G[from.pid]; if (g) g[dir].splice(from.k, 1); }
    const onRuler = dir === 'h' ? ev.clientY < vr.top + RW : ev.clientX < vr.left + RW;
    const pel = !onRuler && document.elementsFromPoint(ev.clientX, ev.clientY).find(x => x.classList?.contains('page'));
    const p = pel && pageById(pel.dataset.pid);
    if (p){
      const r = pel.getBoundingClientRect(), [W, H] = vis(p), i = S.pages.indexOf(p);
      const g = G[p.id] || (G[p.id] = {i, rot:p.rot || 0, pw:W, ph:H, v:[], h:[]});
      g.i = i;
      if (dir === 'h') g.h.push(+((ev.clientY - r.top) / r.height * H).toFixed(2)); else g.v.push(+((ev.clientX - r.left) / r.width * W).toFixed(2));
    }
    for (const k in G) if (!G[k].h.length && !G[k].v.length) delete G[k];
    gSave(G); guidesAll();
  };
  addEventListener('pointermove', mv, true); addEventListener('pointerup', up, true);
}

// ページを作り直したとき（開く・回転・トリミング・拡大で作り直し）に、方眼・ガイドを付け直す。拡大は % と viewBox で合うので何もしない
{ const rp0 = window.renderPages;
  window.renderPages = function(){ const r = rp0.apply(this, arguments); if (RG.grid) gridAll(); if (RG.ruler){ guidesAll(); rulerSoon(); } return r; };
  const zp0 = window.zoomPages;
  window.zoomPages = function(){ const r = zp0.apply(this, arguments); rulerSoon(); return r; }; }
PCX.ruler = setRuler; PCX.grid = setGrid; PCX.guides = () => gLoad(); PCX.rulerState = () => ({ruler:RG.ruler, grid:RG.grid, raf:RG.raf});
RG.bR = PCX.menu('定規', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 8h18v8H3z"/><path d="M7 8v3M11 8v4M15 8v3M19 8v4"/></svg>', () => setRuler(!RG.ruler), '定規（mm、見ているページの左上が 0）を出す・消す。定規から引き出すとガイド');
RG.bG = PCX.menu('方眼', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4h16v16H4zM4 10h16M4 15h16M10 4v16M15 4v16"/></svg>', () => setGrid(!RG.grid), '10mm の方眼（細線 5mm）を出す・消す（画面だけ）');
try { if (localStorage.getItem('pcx.ruler')) setRuler(true); if (localStorage.getItem('pcx.grid')) setGrid(true); } catch(e){}
// ==================================================================
// 書式の登録（優先 B）：道具の色・太さ・線種・大きさなどを登録し、右の欄から 1 回で呼び出す（端末に残す localStorage pcx.fav）
// ・道具を選んでいるとき：その道具の既定に当てる（S.styles と今ある保存先：notebook.js の ink・hlpen・shapes・texts、pc.js の pcx.tm・pcx.ps）
// ・書き込みを選んでいるとき：その書き込みに当てる（元に戻せる、変更ありに、PC の種類は形を作り直す）
// ・道具ごとに最大 8 件。横並びの小さな色見本、× で消す
// ==================================================================
const FAV_F = ['color', 'width', 'dash', 'fill', 'opacity', 'size', 'font'];
const FAV_T = new Set(['ink', 'hlpen', 'rect', 'ellipse', 'line', 'arrow', 'cloud', 'text', 'callout', 'tmhl', 'tmul', 'tmso', 'psperim', 'psline', 'psgon']);
const FAV_MAX = 8, NBK = 'pdfedit.nb.';
function favKind(a){
  if (!a) return FAV_T.has(S.tool) ? S.tool : null;
  if (a.type === 'ink') return a.tape ? null : a.hl ? 'hlpen' : 'ink';
  if (a.type === 'tmark') return {hl:'tmhl', ul:'tmul', so:'tmso'}[a.kind] || null;
  if (a.type === 'pshape') return {perim:'psperim', pline:'psline', pgon:'psgon'}[a.kind] || null;
  return FAV_T.has(a.type) ? a.type : null;
}
function favLoad(){ try { return JSON.parse(localStorage.getItem('pcx.fav') || '{}'); } catch(e){ return {}; } }
function favSave(F){ try { localStorage.setItem('pcx.fav', JSON.stringify(F)); } catch(e){} }
function favPick(src, k){
  const o = {}, base = S.styles[k] || {};
  for (const f of FAV_F) if (f in base && src[f] !== undefined) o[f] = src[f];
  return o;
}
// 今ある保存先にも書く（再読み込みしても道具の既定が同じ）
function favPersist(k, v){
  const rw = (key, fn) => { try { const o = JSON.parse(localStorage.getItem(key) || '{}') || {}; fn(o); localStorage.setItem(key, JSON.stringify(o)); } catch(e){} };
  if (k === 'ink' || k === 'hlpen') rw(NBK + k, o => Object.assign(o, v));
  else if (['rect', 'ellipse', 'line', 'arrow', 'cloud'].includes(k)) rw(NBK + 'shapes', o => { o[k] = {...(o[k] || {}), ...v}; });
  else if (k === 'text' || k === 'callout') rw(NBK + 'texts', o => { o[k] = {...(o[k] || {}), ...v}; });
  else if (k.startsWith('tm')) rw('pcx.tm', o => { o[k] = {...(o[k] || {}), ...v}; });
  else if (k.startsWith('ps')) rw('pcx.ps', o => { o[k] = {...(o[k] || {}), ...v}; });
}
function favApply(k, v){
  let a = null, p = null;
  if (S.sel){ p = pageById(S.sel.pid); a = p?.anns.find(x => x.id === S.sel.aid); }
  if (a && favKind(a) === k){
    pushUndo();
    for (const f in v) if (f in a || f === 'dash' || f === 'fill') a[f] = v[f];
    if (a.type === 'callout' && typeof fitStamp === 'function'){ fitStamp(a); a.w = Math.max(a.w, a.size * 3); }
    if (a.pc) PCX.fresh(a);
    S.dirty = true; renderLayer(p); renderProps(); updateButtons();
    return;
  }
  Object.assign(S.styles[k], v); favPersist(k, v); renderProps();
}
function favSwatch(v){
  const c = v.color || v.fill || '#111827', w = Math.max(1, Math.min(6, v.size ? 2 : (v.width || 2)));
  return `<i style="display:inline-block;width:14px;height:14px;border-radius:2px;vertical-align:-3px;background:${c};${v.opacity != null ? `opacity:${Math.max(.3, v.opacity)};` : ''}"></i>` +
    `<span>${v.size ? v.size + 'pt' : (v.width != null ? v.width + 'pt' : '')}${v.dash && v.dash !== 'solid' ? ' ' + ((typeof DASH_NAMES !== 'undefined' && DASH_NAMES.find(([k]) => k === v.dash)?.[1]) || v.dash) : ''}</span>`;
}
function favRow(box){
  let a = null; if (S.sel){ const p = pageById(S.sel.pid); a = p?.anns.find(x => x.id === S.sel.aid); }
  const k = favKind(a); if (!k || !S.styles[k]) return;
  const F = favLoad(), L = F[k] || [];
  const d = document.createElement('div'); d.className = 'pcx-fav';
  d.innerHTML = `<div class="row"><label>登録した書式</label><button type="button" class="tb" data-fadd ${L.length >= FAV_MAX ? 'disabled' : ''} title="今の色・太さなどを登録（最大 ${FAV_MAX} 件）">書式を登録</button></div>` +
    `<div class="pcx-favl">${L.map((v, i) => `<span class="pcx-favi"><button type="button" data-fi="${i}" title="${a ? 'この書き込みに当てる' : 'この道具の既定にする'}">${favSwatch(v)}</button><button type="button" class="x" data-fx="${i}" title="消す">×</button></span>`).join('')}</div>`;
  d.querySelector('[data-fadd]').onclick = () => {
    const F2 = favLoad(), L2 = F2[k] || (F2[k] = []);
    if (L2.length >= FAV_MAX) return toast(`登録できるのは ${FAV_MAX} 件までです（× で消してから）`);
    L2.push(favPick(a || S.styles[k], k)); favSave(F2); renderProps();
  };
  d.querySelectorAll('[data-fi]').forEach(b => b.onclick = () => { const v = favLoad()[k]?.[+b.dataset.fi]; if (v) favApply(k, v); });
  d.querySelectorAll('[data-fx]').forEach(b => b.onclick = () => { const F2 = favLoad(); (F2[k] || []).splice(+b.dataset.fx, 1); if (!F2[k].length) delete F2[k]; favSave(F2); renderProps(); });
  const hint = box.querySelector('.hint'); if (hint) hint.before(d); else box.appendChild(d);
}
st.textContent += '.pcx-fav{margin-top:8px}.pcx-favl{display:flex;flex-wrap:wrap;gap:4px;margin:2px 0 6px}' +
  '.pcx-favi{display:inline-flex;align-items:center;border:1px solid #D1D5DB;border-radius:4px;background:#fff}' +
  '.pcx-favi button{border:0;background:none;padding:3px 5px;font:11px/1.2 system-ui,sans-serif;color:#111827;cursor:pointer;display:inline-flex;gap:4px;align-items:center}' +
  '.pcx-favi button:hover{color:#2B5D9B}.pcx-favi .x{color:#4B5563;padding:3px 5px 3px 2px}';
{ const rp1 = window.renderProps;
  window.renderProps = function(){ const r = rp1.apply(this, arguments); const box = $('#props'); if (box) favRow(box); return r; }; }
PCX.fav = {load:favLoad, apply:favApply};


buildGroup();
armDown();
document.body.classList.add('vg-pc');
})();
