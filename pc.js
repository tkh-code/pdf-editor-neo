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
window.setTool = function(t){ const r = st0.apply(this, arguments); syncGroup(); return r; };
const mv0 = window.moveAnn;
window.moveAnn = function(a, dx, dy){ const K = a && a.pc && KINDS[a.type]; if (K && K.move){ K.move(a, dx, dy); return; } return mv0.apply(this, arguments); };
// PC の道具のときは、本体・notebook.js より先にポインタを受ける
addEventListener('pointerdown', e => {
  const t = TOOLS.find(x => x.k === S.tool); if (!t || !t.down || e.button !== 0) return;
  const pel = e.target.closest && e.target.closest('#pages .page'); if (!pel) return;
  if (e.target.closest('.ann.sel, .h')) return;   // 選んでいる書き込みのつまみは本体へ
  const p = pageById(pel.dataset.pid); if (!p) return;
  e.stopPropagation(); e.preventDefault();
  t.down(e, p, pel);
}, true);

buildGroup();
document.body.classList.add('vg-pc');
})();
