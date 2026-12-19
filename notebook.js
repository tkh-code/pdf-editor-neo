// ===== 手書きノート（iPad・Apple Pencil 対応）=====
// index.html の本体スクリプトの後に読み込む。本体の関数（renderLayer・setTool・exportSpec など）を包んで機能を足す。
// ・ペン（筆圧で太さが変わる）・蛍光ペン・消しゴム（線ごと／部分）・投げ縄（選んで移動・削除・複製・色）
// ・Apple Pencil で書き、指はスクロール・2本指で拡大縮小（手のひらで線が引かれない）、2本指タップで元に戻す
// ・ノートページ（白紙・方眼・罫線・ドット）、新しいノート、最後に「＋ページを追加」
// ・作業内容をこの端末に自動保存（iPad の Safari はタブが消えやすいため）、iPad での保存は共有シート
(() => {
'use strict';
const DBG = window.NBDBG || null;   // 計測パネル（?debug=1 のときだけ。debug.js）
const SVGNS = 'http://www.w3.org/2000/svg';
const NBK = 'pdfedit.nb.';
const ls = (k, d) => { try { const v = localStorage.getItem(NBK + k); return v == null ? d : JSON.parse(v); } catch(e){ return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(NBK + k, JSON.stringify(v)); } catch(e){} };
const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const COARSE = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 1;
const DRAW = new Set(['ink', 'hlpen', 'tape', 'eraser', 'lasso']);
const TEXTK = new Set(['text', 'edittext', 'callout']);   // 文字の色・大きさを道具欄で直す（v1.0.89）
const SHAPES = new Set(['rect', 'ellipse', 'line', 'arrow', 'cloud']), FILLABLE = new Set(['rect', 'ellipse']);
const r2 = v => Math.round(v * 100) / 100, r3 = v => Math.round(v * 1000) / 1000;
const NB = {pencilOnly: ls('pencilOnly', false), penSeen: ls('penSeen', false), penActive: false, stroke: null, pinch: null, touches: new Set()};

// ---- 道具の設定 ----
Object.assign(S.styles.ink, ls('ink', {}));
if (!ls('snapReset1', false)){ delete S.styles.ink.snap; const o = ls('ink', null); if (o){ delete o.snap; lsSet('ink', o); } lsSet('snapReset1', true); }   // v1.0.64：分かりにくかった「止めて直線」がオンのまま残り、勝手に直線になっていたので一度切る
S.styles.hlpen = {color:'#ffe600', width:10, opacity:0.4, ...ls('hlpen', {})};
S.styles.eraser = {r:12, mode:'stroke', ...ls('eraser', {})};
S.styles.tape = {color:'#7fb2e5', width:14, ...ls('tape', {})};   // テープ（タップで隠す・見せる。v1.0.68）
S.styles.lasso = {...ls('lasso', {})};   // rect:true で四角く囲む（v1.0.88）
{ const sv = ls('shapes', {}); for (const k of SHAPES) if (S.styles[k] && sv[k]) Object.assign(S.styles[k], sv[k]); }
{ const sv = ls('texts', {}); for (const k of ['text', 'callout']) if (S.styles[k] && sv[k]) Object.assign(S.styles[k], sv[k]); }   // 文字の色・大きさ（v1.0.89）
delete S.styles.ink.scrib;   // ぐしゃ消しは外した（v1.0.72）
const saveStyles = () => { const k = S.styles.ink; lsSet('ink', {color:k.color, width:k.width, dash:k.dash || 'solid', ...(k.snap ? {snap:true} : {}), ...(k.shape ? {shape:true} : {}), ...(k.dj ? {dj:true} : {}), }); lsSet('hlpen', S.styles.hlpen); lsSet('eraser', S.styles.eraser); lsSet('tape', S.styles.tape); };

// ===== 線の形（筆圧つきの輪郭） =====
function inkRadius(a, p){ const w = (a.width || 2) / 2, q = Math.min(1, Math.max(0, p)); return !a.pen ? w : a.sp ? w * (0.45 + 0.8 * q) : a.pw ? w * (0.75 + 0.4 * q) : w * (0.55 + 0.9 * q); }   // v1.0.73：新しい線（pw:1）は 0.75〜1.15 倍。前に書いた線は 0.55〜1.45 倍のまま（v1.0.58 で 0.35〜1.65 倍から狭めた）
const hyp = (x, y) => Math.sqrt(x * x + y * y);   // Math.hypot は遅い（輪郭の計算が 3 割ほど速くなる、v1.0.74）
function circlePts(cx, cy, r, n){ const o = []; for (let i = 0; i < n; i++){ const t = i / n * Math.PI * 2; o.push([cx + Math.cos(t) * r, cy + Math.sin(t) * r]); } return o; }
// 点列 → 塗りつぶしの輪郭（左側・終端の丸・右側・始端の丸）
// 中心線：書いたとおりの形を保ち、1 画素未満のぶれだけを除く（v1.0.60）
// 端末から届く位置には 1 画素未満のぶれがあり、そのままだと線のふちが細かく波打って点線のように見える。
// 書いた形から tol（書いたときの画面で 0.8 画素）以上は離れない点だけを残し（間引き）、その間を曲線でつなぐ。角（50° 以上の折れ）は丸めない
function inkRdp(P, eps){
  const n = P.length; if (n < 3) return P.slice();
  const keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1; const st = [[0, n - 1]];
  while (st.length){
    const [i0, i1] = st.pop(), a = P[i0], b = P[i1], vx = b[0] - a[0], vy = b[1] - a[1], L = hyp(vx, vy);
    let md = -1, mi = -1;
    for (let i = i0 + 1; i < i1; i++){
      const d = L ? Math.abs((P[i][0] - a[0]) * vy - (P[i][1] - a[1]) * vx) / L : hyp(P[i][0] - a[0], P[i][1] - a[1]);
      if (d > md){ md = d; mi = i; }
    }
    if (md > eps){ keep[mi] = 1; st.push([i0, mi], [mi, i1]); }
  }
  return P.filter((_, i) => keep[i]);
}
function inkCenter(a){
  const raw = a.points || []; if (!raw.length) return [];
  if (a.v === 3) return (a.hl || inkDashed(a)) ? raw.map(q => [q[0], q[1], q[2] ?? 0.5]) : center3(a, 0, raw.length - 1).C;   // 蛍光ペン・テープ・点線は書いた点をそのまま結ぶ
  const P = raw.map(q => [q[0], q[1], q[2] ?? 0.5]);
  const R = [P[0]];
  for (let i = 1; i < P.length; i++){ const l = R[R.length - 1]; if (hyp(P[i][0] - l[0], P[i][1] - l[1]) > 0.05) R.push(P[i]); }
  if (R.length < 3 || a.v !== 2) return R;
  const tol = a.tol || 0.4, K = inkRdp(R, tol), n = K.length;
  if (n < 3) return K;
  // 残した点を通る曲線（Catmull-Rom）。角では向きを 0 にして折れをそのまま残す
  const T = K.map((q, i) => {
    if (i === 0 || i === n - 1) return [0, 0];
    const p0 = K[i - 1], p1 = K[i + 1], ax = q[0] - p0[0], ay = q[1] - p0[1], bx = p1[0] - q[0], by = p1[1] - q[1];
    const la = hyp(ax, ay), lb = hyp(bx, by);
    if (!la || !lb) return [0, 0];
    // 角：両側の区間がぶれの幅より十分長く、50° 以上折れているとき（短い区間どうしの折れはぶれなので角にしない）
    if (la > tol * 4 && lb > tol * 4 && (ax * bx + ay * by) / (la * lb) < Math.cos(50 * Math.PI / 180)) return [0, 0];
    const m = Math.min(la, lb);   // 短い側に合わせて、行き過ぎ（ふくらみ）を出さない
    const tx = (p1[0] - p0[0]) / (la + lb) * m, ty = (p1[1] - p0[1]) / (la + lb) * m;
    return [tx, ty];
  });
  const out = [K[0]], step = Math.max(0.15, tol * 1.2);
  for (let i = 0; i < n - 1; i++){
    const p = K[i], q = K[i + 1], L = hyp(q[0] - p[0], q[1] - p[1]), k = Math.max(1, Math.ceil(L / step));
    const m0 = (i === 0) ? [q[0] - p[0], q[1] - p[1]] : T[i], m1 = (i + 1 === n - 1) ? [q[0] - p[0], q[1] - p[1]] : T[i + 1];
    const c0 = (i === 0 || (T[i][0] === 0 && T[i][1] === 0)) ? null : 1, c1 = (i + 1 === n - 1 || (T[i + 1][0] === 0 && T[i + 1][1] === 0)) ? null : 1;
    for (let j = 1; j <= k; j++){
      const t = j / k, t2 = t * t, t3 = t2 * t;
      const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
      const u0 = c0 ? m0 : [0, 0], u1 = c1 ? m1 : [0, 0];
      // 端や角の側は向きを 0 に（直線で近づく）
      out.push([h00 * p[0] + h10 * u0[0] + h01 * q[0] + h11 * u1[0], h00 * p[1] + h10 * u0[1] + h01 * q[1] + h11 * u1[1], p[2] + (q[2] - p[2]) * t]);
    }
  }
  return out;
}
const inkDashed = a => !a.hl && !!(a.dash && DASH_PAT[a.dash]);
// 急に向きが変わる所（折り返し・V字・小さい輪）で輪郭がくびれ、細い線だと切れて見えていた（v1.0.71）。
// 曲がりが大きい点では、外側を丸くつなぎ、内側は中心を通す（塗りは nonzero なので重なっても抜けない）
function inkOutline(a){
  if (a.v === 3) return a.points && a.points.length ? join3(polys3(a)) : [];
  const R = inkCenter(a); if (!R.length) return [];
  if (R.length < 2) return circlePts(R[0][0], R[0][1], inkRadius(a, R[0][2]), 14);
  const n = R.length, L = [], Rt = [];
  let th0 = 0, th1 = 0;
  for (let i = 0; i < n; i++){
    const r = inkRadius(a, R[i][2]), dd = Math.max(1, r * 1.2), c = R[i];
    let j0 = i, j1 = i;
    while (j0 > 0 && hyp(R[j0][0] - c[0], R[j0][1] - c[1]) < dd) j0--;
    while (j1 < n - 1 && hyp(R[j1][0] - c[0], R[j1][1] - c[1]) < dd) j1++;
    // 手前（j0→i）と先（i→j1）の向き
    let ix = c[0] - R[j0][0], iy = c[1] - R[j0][1], ox = R[j1][0] - c[0], oy = R[j1][1] - c[1];
    const li = hyp(ix, iy), lo = hyp(ox, oy);
    if (!li){ ix = ox; iy = oy; } if (!lo){ ox = ix; oy = iy; }
    const li2 = li || lo || 1, lo2 = lo || li || 1;
    if (i === 0) th0 = Math.atan2(oy, ox); if (i === n - 1) th1 = Math.atan2(iy, ix);
    if ((ix * ox + iy * oy) / (li2 * lo2) > 0.94){   // ゆるい曲がり（20° 未満）：前後の点を結ぶ向きで両側に（今までどおり）
      const dx = R[j1][0] - R[j0][0], dy = R[j1][1] - R[j0][1], d = hyp(dx, dy) || 1, nx = -dy / d * r, ny = dx / d * r;
      L.push([c[0] + nx, c[1] + ny]); Rt.push([c[0] - nx, c[1] - ny]); continue;
    }
    // 急な曲がり・折り返し：外側は丸くつなぎ、内側は中心を通す（くびれて切れないように）
    const ti = Math.atan2(iy, ix), to = Math.atan2(oy, ox);
    let turn = to - ti; while (turn > Math.PI) turn -= 2 * Math.PI; while (turn < -Math.PI) turn += 2 * Math.PI;
    const off = (t, s) => [c[0] - Math.sin(t) * r * s, c[1] + Math.cos(t) * r * s];   // s=+1 左、-1 右
    const k = Math.max(2, Math.ceil(Math.abs(turn) / 0.35)), arc = s => { const o = []; for (let m = 0; m <= k; m++) o.push(off(ti + turn * m / k, s)); return o; };
    if (turn > 0){ Rt.push(...arc(-1)); L.push(off(ti, 1), [c[0], c[1]], off(to, 1)); }   // 右側が外
    else { L.push(...arc(1)); Rt.push(off(ti, -1), [c[0], c[1]], off(to, -1)); }
  }
  const cap = (c, r, th) => { const o = []; for (let k = 1; k < 8; k++){ const t = th - k * Math.PI / 8; o.push([c[0] + Math.cos(t) * r, c[1] + Math.sin(t) * r]); } return o; };
  const e = R[n - 1], s = R[0], nrm = t => t + Math.PI / 2;
  return [...L, ...cap(e, inkRadius(a, e[2]), nrm(th1)), ...Rt.reverse(), ...cap(s, inkRadius(a, s[2]), nrm(th0) + Math.PI)];
}
const f2 = v => (Math.round(v * 100) / 100);
function polyD(pts){   // 文字列は配列にためて最後につなぐ（長い線で速い。出力は前と同じ、v1.0.74）
  const n = pts.length; if (n < 3) return '';
  const o = new Array(n + 2); let p = pts[1 % n], q = pts[0];
  o[0] = 'M' + f2((q[0] + p[0]) / 2) + ' ' + f2((q[1] + p[1]) / 2);
  for (let i = 1; i <= n; i++){ p = pts[i % n]; q = pts[(i + 1) % n]; o[i] = 'Q' + f2(p[0]) + ' ' + f2(p[1]) + ' ' + f2((p[0] + q[0]) / 2) + ' ' + f2((p[1] + q[1]) / 2); }
  o[n + 1] = 'Z'; return o.join('');
}
// ===== 書いたとおりの線（v:3、v1.0.81） =====
// ・届いた点（中間の点も含む）をすべて使う。離したあとの間引き（RDP）・平均でのならし・形の作り直しはしない
// ・点と点の間だけを Catmull-Rom 曲線でつなぐ（曲線は書いた点を必ず通る）。50° 以上の折れでは曲線にせず、直線で角を残す
// ・太さは点ごとの筆圧の間を直線で補間して変える
// ・輪郭は元の点 64 個ごとの区切りで作る。区切りの形はその前後 24 点（＋角の判定用 16 点）だけで決まるので、
//   書いている間に固めた区切りと、離したあと・読み込み直したあとに計算した区切りは同じ形になる
const C3 = 64, C3W = 16, C3N = 24, C3KEEP = 72, COS50 = Math.cos(50 * Math.PI / 180);
function corner3(P, i, D){   // 前後 D（書いた画面で 2 画素）離れた点との向きで折れを判定（1 画素未満のぶれでは角にしない）
  const n = P.length, c = P[i]; if (i <= 0 || i >= n - 1) return false;
  let b = Math.max(0, i - C3W), f = Math.min(n - 1, i + C3W);
  for (let j = i - 1; j >= Math.max(0, i - C3W); j--) if (hyp(P[j][0] - c[0], P[j][1] - c[1]) >= D){ b = j; break; }
  for (let j = i + 1; j <= Math.min(n - 1, i + C3W); j++) if (hyp(P[j][0] - c[0], P[j][1] - c[1]) >= D){ f = j; break; }
  const ax = c[0] - P[b][0], ay = c[1] - P[b][1], bx = P[f][0] - c[0], by = P[f][1] - c[1], la = hyp(ax, ay), lb = hyp(bx, by);
  if (la < D * 0.5 || lb < D * 0.5) return false;
  return (ax * bx + ay * by) / (la * lb) < COS50;
}
function tan3(P, Q, i, D){   // Catmull-Rom の向き（短い側に合わせて、行き過ぎのふくらみを出さない）。端と角は 0。角の判定は書いた点 P で
  const n = P.length; if (i <= 0 || i >= n - 1 || corner3(P, i, D)) return null;
  const p0 = Q[i - 1], q = Q[i], p1 = Q[i + 1], la = hyp(q[0] - p0[0], q[1] - p0[1]), lb = hyp(p1[0] - q[0], p1[1] - q[1]);
  if (!la || !lb) return null;
  const m = Math.min(la, lb) / (la + lb); return [(p1[0] - p0[0]) * m, (p1[1] - p0[1]) * m];
}
// 「ぶれ取り」（オンにした線だけ、a.dj）：前後 2 画素の点を結ぶ線へ寄せる。寄せる量は書いた画面で 0.4 画素まで。
// 角（50° 以上の折れ）の前後では寄せない。書いている間も離した後も同じ計算なので、離しても形は変わらない
function dejit3(P, s, e, D, eps){
  const n = P.length, Q = P.slice(), cf = new Map(), cor = j => { let v = cf.get(j); if (v === undefined){ v = corner3(P, j, D); cf.set(j, v); } return v; };
  for (let i = Math.max(1, s); i <= Math.min(n - 2, e); i++){
    const c = P[i]; let b = -1, f = -1;
    for (let j = i - 1; j >= Math.max(0, i - C3W); j--) if (hyp(P[j][0] - c[0], P[j][1] - c[1]) >= D){ b = j; break; }
    for (let j = i + 1; j <= Math.min(n - 1, i + C3W); j++) if (hyp(P[j][0] - c[0], P[j][1] - c[1]) >= D){ f = j; break; }
    if (b < 0 || f < 0) continue;
    let k = b; for (; k <= f; k++) if (cor(k)) break; if (k <= f) continue;
    const vx = P[f][0] - P[b][0], vy = P[f][1] - P[b][1], L2 = vx * vx + vy * vy; if (!L2) continue;
    const t = ((c[0] - P[b][0]) * vx + (c[1] - P[b][1]) * vy) / L2;
    let dx = P[b][0] + vx * t - c[0], dy = P[b][1] + vy * t - c[1]; const d = hyp(dx, dy);
    if (d > eps){ dx *= eps / d; dy *= eps / d; }
    Q[i] = [c[0] + dx, c[1] + dy, c[2]];
  }
  return Q;
}
// 「画素刻みの戻し」（a.q：書いた画面の 1 画素をページ単位で、v1.0.82）：Safari はペンの位置を 1 画素刻み（整数）で渡すので、
// そのままつなぐと斜めの線・ゆるい曲線が階段状に波打つ。前後 6 画素の点に合う直線へ寄せ、寄せる量は元の 1 画素の枠の中（0.6 画素）まで。
// 角（50° 以上の折れ）の点は動かさず、角の向こうの点は使わない。書いている間も離した後も同じ計算
function dq3(P, s, e, D, q){
  const n = P.length, Q = P.slice(), W = q * 6, lim = q * 0.6, cf = new Map(), cor = j => { let v = cf.get(j); if (v === undefined){ v = corner3(P, j, D); cf.set(j, v); } return v; };
  for (let i = Math.max(0, s); i <= Math.min(n - 1, e); i++){
    if (cor(i)) continue;
    const c = P[i]; let b = i, f = i;
    while (b > 0 && i - b < C3W && hyp(P[b - 1][0] - c[0], P[b - 1][1] - c[1]) <= W){ b--; if (cor(b)) break; }
    while (f < n - 1 && f - i < C3W && hyp(P[f + 1][0] - c[0], P[f + 1][1] - c[1]) <= W){ f++; if (cor(f)) break; }
    if (f - b < 2) continue;
    let sw = 0, mx = 0, my = 0;
    for (let j = b; j <= f; j++){ const w = 1 - hyp(P[j][0] - c[0], P[j][1] - c[1]) / (W + q); sw += w; mx += w * P[j][0]; my += w * P[j][1]; }
    mx /= sw; my /= sw; let sxx = 0, sxy = 0, syy = 0;
    for (let j = b; j <= f; j++){ const w = 1 - hyp(P[j][0] - c[0], P[j][1] - c[1]) / (W + q), dx = P[j][0] - mx, dy = P[j][1] - my; sxx += w * dx * dx; sxy += w * dx * dy; syy += w * dy * dy; }
    if (sxx + syy < q * q * sw) continue;   // 広がりが 1 画素ほどしかない（止まっている所）
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), ux = Math.cos(th), uy = Math.sin(th), t = (c[0] - mx) * ux + (c[1] - my) * uy;
    const dx = Math.max(-lim, Math.min(lim, mx + ux * t - c[0])), dy = Math.max(-lim, Math.min(lim, my + uy * t - c[1]));
    Q[i] = [c[0] + dx, c[1] + dy, c[2]];
  }
  return Q;
}
function center3(a, s, e){   // 元の点 s〜e を通る中心線。idx[k]：元の点 s+k が中心線の何番目か
  const P = a.points, tol = a.tol || 0.4, D = a.q ? Math.max(tol * 2.5, a.q * 3) : tol * 2.5, step = tol * 0.75, Q = a.q ? dq3(P, s - 1, e + 1, D, a.q) : a.dj ? dejit3(P, s - 1, e + 1, D, tol * 0.5) : P;
  const C = [[Q[s][0], Q[s][1], P[s][2] ?? 0.5]], idx = [0];
  let t0 = s < e ? tan3(P, Q, s, D) : null;
  for (let i = s; i < e; i++){
    const p = Q[i], q = Q[i + 1], t1 = tan3(P, Q, i + 1, D), pp = p[2] ?? 0.5, qp = q[2] ?? 0.5;
    const k = (t0 || t1) ? Math.min(16, Math.max(1, Math.ceil(hyp(q[0] - p[0], q[1] - p[1]) / step))) : 1;
    const u0 = t0 || [0, 0], u1 = t1 || [0, 0];
    for (let j = 1; j < k; j++){
      const t = j / k, t2 = t * t, t3 = t2 * t, h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
      C.push([h00 * p[0] + h10 * u0[0] + h01 * q[0] + h11 * u1[0], h00 * p[1] + h10 * u0[1] + h01 * q[1] + h11 * u1[1], pp + (qp - pp) * t]);
    }
    C.push([q[0], q[1], qp]); idx.push(C.length - 1); t0 = t1;
  }
  return {C, idx};
}
function outline3(a, C, c0, c1){   // 中心線 C の c0〜c1 の輪郭（左側・終端の丸・右側・始端の丸）。向きは前後 24 点までで決める
  if (c1 <= c0){ const q = C[c0]; return circlePts(q[0], q[1], inkRadius(a, q[2]), 14); }
  const L = [], Rt = [], last = C.length - 1; let th0 = 0, th1 = 0;
  for (let i = c0; i <= c1; i++){
    const r = inkRadius(a, C[i][2]), dd = Math.max(1, r * 1.2), c = C[i], lo = Math.max(0, i - C3N), hi = Math.min(last, i + C3N);
    let j0 = i, j1 = i;
    while (j0 > lo && hyp(C[j0][0] - c[0], C[j0][1] - c[1]) < dd) j0--;
    while (j1 < hi && hyp(C[j1][0] - c[0], C[j1][1] - c[1]) < dd) j1++;
    let ix = c[0] - C[j0][0], iy = c[1] - C[j0][1], ox = C[j1][0] - c[0], oy = C[j1][1] - c[1];
    const li = hyp(ix, iy), lo2 = hyp(ox, oy);
    if (!li){ ix = ox; iy = oy; } if (!lo2){ ox = ix; oy = iy; }
    const la = li || lo2 || 1, lb = lo2 || li || 1;
    if (i === c0) th0 = Math.atan2(oy, ox); if (i === c1) th1 = Math.atan2(iy, ix);
    if ((ix * ox + iy * oy) / (la * lb) > 0.94){
      const dx = C[j1][0] - C[j0][0], dy = C[j1][1] - C[j0][1], d = hyp(dx, dy) || 1, nx = -dy / d * r, ny = dx / d * r;
      L.push([c[0] + nx, c[1] + ny]); Rt.push([c[0] - nx, c[1] - ny]); continue;
    }
    const ti = Math.atan2(iy, ix), to = Math.atan2(oy, ox);
    let turn = to - ti; while (turn > Math.PI) turn -= 2 * Math.PI; while (turn < -Math.PI) turn += 2 * Math.PI;
    const off = (t, sg) => [c[0] - Math.sin(t) * r * sg, c[1] + Math.cos(t) * r * sg];
    const k = Math.max(2, Math.ceil(Math.abs(turn) / 0.35)), arc = sg => { const o = []; for (let m = 0; m <= k; m++) o.push(off(ti + turn * m / k, sg)); return o; };
    if (turn > 0){ Rt.push(...arc(-1)); L.push(off(ti, 1), [c[0], c[1]], off(to, 1)); }
    else { L.push(...arc(1)); Rt.push(off(ti, -1), [c[0], c[1]], off(to, -1)); }
  }
  const cap = (c, r, th) => { const o = []; for (let k = 1; k < 8; k++){ const t = th - k * Math.PI / 8; o.push([c[0] + Math.cos(t) * r, c[1] + Math.sin(t) * r]); } return o; };
  const e = C[c1], st = C[c0], nrm = t => t + Math.PI / 2;
  return [...L, ...cap(e, inkRadius(a, e[2]), nrm(th1)), ...Rt.reverse(), ...cap(st, inkRadius(a, st[2]), nrm(th0) + Math.PI)];
}
function poly3(a, s, e){   // 元の点 s〜e の区切りの輪郭（前後 24 点は向きの計算にだけ使う）
  const n = a.points.length, cs = Math.max(0, s - C3N), ce = Math.min(n - 1, e + C3N), {C, idx} = center3(a, cs, ce);
  return outline3(a, C, idx[s - cs], idx[e - cs]);
}
function polys3(a, from){   // 線全体の輪郭（区切りごと）。from は C3 の倍数
  const n = a.points.length, out = []; if (!n) return out;
  if (n === 1) return [poly3(a, 0, 0)];
  for (let s = from || 0; s < n - 1; s += C3) out.push(poly3(a, s, Math.min(s + C3, n - 1)));
  return out;
}
// PDF への書き出し用：区切りを 1 つの輪郭につなぐ（行って戻る同じ辺でつなぐので、塗りの形は区切りの和と同じ）
function join3(ps){ if (ps.length === 1) return ps[0]; const o = [], h = ps[0][0]; for (const q of ps) o.push(...q, q[0], h); return o; }
// 本体の renderLayer から呼ばれる（手書きの SVG 中身）
const hlCenterD = a => { const c = inkCenter(a); return 'M' + c.map(q => f2(q[0]) + ' ' + f2(q[1])).join('L') + (c.length === 1 ? 'h0.01' : ''); };
const hlSVG = a => `<path d="${hlCenterD(a)}" fill="none" stroke="${a.stack ? a.color : flatColor(a.color, a.opacity)}" stroke-width="${a.width || 10}" stroke-linecap="round" stroke-linejoin="round"${a.stack ? ` stroke-opacity="${a.opacity ?? .4}"` : ''}/>`;
const inkSVG0 = a => a.hl ? hlSVG(a) : inkDashed(a)   // 点線・鎖線は太さ一定の線で描く
  ? `<path d="M${inkCenter(a).map(q => f2(q[0]) + ' ' + f2(q[1])).join('L')}" fill="none" stroke="${a.color}" stroke-width="${a.width || 2}" stroke-linecap="round" stroke-linejoin="round"${dashAttr(a)}${a.opacity != null ? ` stroke-opacity="${a.opacity}"` : ''}/>`
  : a.v === 3
  ? `<path d="${polys3(a).map(polyD).join('')}" fill="${a.color}"${a.opacity != null ? ` fill-opacity="${a.opacity}"` : ''}/>`
  : a.v === 2
  ? `<path d="${polyD(inkOutline(a))}" fill="${a.color}"${a.opacity != null ? ` fill-opacity="${a.opacity}"` : ''}/>`
  : `<polyline points="${a.points.map(q => q[0] + ',' + q[1]).join(' ')}" fill="none" stroke="${a.color}" stroke-width="${a.width}" stroke-linecap="round" stroke-linejoin="round"${a.opacity != null ? ` stroke-opacity="${a.opacity}"` : ''}/>`;
// 同じ線は輪郭を計算し直さない（点列は変えるとき必ず作り直すか点を足すので、点列と見た目の値が同じなら前の結果を使える）
const svgMemo = new WeakMap();
const svgKey = a => [a.points.length, a.color, a.width, a.opacity, a.dash, a.hl, a.stack, a.v, a.pen, a.pw, a.tape, a.open, a.dj, a.q].join('|');
// テープ：閉じているときは塗りつぶしの帯、開いているときは薄い帯と点線の枠（タップで切り替え）
const tapeSVG = a => { const d = hlCenterD(a), w = a.width || 14;
  return a.open ? `<path d="${d}" fill="none" stroke="${a.color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="0.16"/>`
    : `<path d="${d}" fill="none" stroke="${a.color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="${Math.max(1, w * 0.12)}" stroke-dasharray="${w * 0.5} ${w * 0.5}"/>`; };
window.inkSVG = a => {
  const pts = a.points; if (!Array.isArray(pts)) return inkSVG0(a);
  const k = svgKey(a), c = svgMemo.get(a);
  if (c && c.p === pts && c.k === k) return c.s;
  const s = a.tape ? tapeSVG(a) : inkSVG0(a); svgMemo.set(a, {p:pts, k, s}); return s;
};
// ===== 手書きを canvas に描く命令（v1.0.96）=====
// 1 本ずつの SVG 要素をやめ、ページ・レイヤーごとの canvas に描く（bake.js）。SVG の文字列を経ずに Path2D を直接作る。
// 形と丸めは inkSVG と同じ（polyD と同じ点・同じ 2 次曲線）
function polyPath(g, O){
  const n = O.length; if (n < 3) return;
  let p = O[1 % n], q = O[0];
  g.moveTo(f2((q[0] + p[0]) / 2), f2((q[1] + p[1]) / 2));
  for (let i = 1; i <= n; i++){ p = O[i % n]; q = O[(i + 1) % n]; g.quadraticCurveTo(f2(p[0]), f2(p[1]), f2((p[0] + q[0]) / 2), f2((p[1] + q[1]) / 2)); }
  g.closePath();
}
function centerPath(a, dot){ const c = inkCenter(a), g = new Path2D(); if (!c.length) return g;
  g.moveTo(f2(c[0][0]), f2(c[0][1])); for (let i = 1; i < c.length; i++) g.lineTo(f2(c[i][0]), f2(c[i][1]));
  if (c.length === 1 && dot) g.lineTo(f2(c[0][0]) + 0.01, f2(c[0][1])); return g; }
function inkCmd(a, polys){
  const op = a.opacity != null ? +a.opacity : 1;
  if (a.tape){ const w = a.width || 14, g = centerPath(a, true);
    return a.open ? {g, stroke:a.color, sa:0.16, sw:w} : {g, stroke:a.color, sa:1, sw:w, x:{stroke:'#fff', sa:0.35, sw:Math.max(1, w * 0.12), dash:[w * 0.5, w * 0.5]}}; }
  if (a.hl) return a.stack ? {g:centerPath(a, true), stroke:a.color, sa:a.opacity ?? .4, sw:a.width || 10}
    : {g:centerPath(a, true), stroke:flatColor(a.color, a.opacity), sa:1, sw:a.width || 10, blend:'darken'};
  if (inkDashed(a)){ const u = Math.max(+a.width || 1, 0.75); return {g:centerPath(a, false), stroke:a.color, sa:op, sw:a.width || 2, dash:DASH_PAT[a.dash].map(v => +(v * u).toFixed(2))}; }
  if (a.v === 3 || a.v === 2){ const g = new Path2D(); for (const O of (polys || (a.v === 3 ? polys3(a) : [inkOutline(a)]))) polyPath(g, O); return {g, fill:a.color, fa:op}; }
  const g = new Path2D(), P = a.points || []; if (P.length){ g.moveTo(P[0][0], P[0][1]); for (let i = 1; i < P.length; i++) g.lineTo(P[i][0], P[i][1]); }
  return {g, stroke:a.color, sa:op, sw:+a.width || 1};
}
const cmdMemo = new WeakMap();
window.INK = {
  cmd(a){
    const pts = a.points; if (!Array.isArray(pts)) return inkCmd(a);
    const k = svgKey(a), c = cmdMemo.get(a);
    if (c && c.p === pts && c.k === k) return c.c;
    const r = inkCmd(a); cmdMemo.set(a, {p:pts, k, c:r}); return r;
  },
  // 書き終わった線：書いている間に作った輪郭をそのまま使う（輪郭を計算し直さない）
  prime(a, polys){ if (Array.isArray(a.points)) cmdMemo.set(a, {p:a.points, k:svgKey(a), c:inkCmd(a, polys)}); },
  // 1 本描く（ctx の変換はページの単位）。dash の状態は ctx に覚えて、要らないときは触らない
  draw(ctx, a){
    const c = INK.cmd(a);
    const blend = c.blend || 'source-over'; if (ctx.globalCompositeOperation !== blend) ctx.globalCompositeOperation = blend;
    if (c.fill){ ctx.globalAlpha = c.fa; ctx.fillStyle = c.fill; ctx.fill(c.g, 'nonzero'); return; }
    const st = (s, sa, sw, dash) => { ctx.globalAlpha = sa; ctx.strokeStyle = s; ctx.lineWidth = sw;
      if (dash || ctx._dash){ ctx.setLineDash(dash || []); ctx._dash = !!dash; } ctx.stroke(c.g); };
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    st(c.stroke, c.sa, c.sw, c.dash);
    if (c.x) st(c.x.stroke, c.x.sa, c.x.sw, c.x.dash);
  },
};

// ===== ノートの紙（方眼・罫線・ドット）：pdfcore.py の draw_paper と同じ寸法 =====
const MMPT = 72 / 25.4;
const PAPERS = [['plain', '白紙'], ['grid', '方眼 5mm'], ['lined', '罫線 7mm'], ['dot', 'ドット 5mm'], ['cornell', 'コーネル'], ['music', '五線譜']];
function paperSVG(kind, W, H){
  let s = '';
  if (kind === 'grid'){
    const st = 5 * MMPT; let d = '';
    for (let x = st; x < W - 0.1; x += st) d += `M${f2(x)} 0V${f2(H)}`;
    for (let y = st; y < H - 0.1; y += st) d += `M0 ${f2(y)}H${f2(W)}`;
    s = `<path d="${d}" stroke="#cdd6e0" stroke-width="0.35" fill="none"/>`;
  } else if (kind === 'dot'){
    const st = 5 * MMPT; let d = '';
    for (let y = st; y < H - 0.1; y += st) for (let x = st; x < W - 0.1; x += st) d += `M${f2(x)} ${f2(y)}h0`;
    s = `<path d="${d}" stroke="#a3aebb" stroke-width="1.1" stroke-linecap="round" fill="none"/>`;
  } else if (kind === 'lined'){
    const st = 7 * MMPT; let d = '';
    for (let y = 22 * MMPT; y < H - 12 * MMPT; y += st) d += `M0 ${f2(y)}H${f2(W)}`;
    s = `<path d="${d}" stroke="#bcc9d8" stroke-width="0.45" fill="none"/>`;
  } else if (kind === 'cornell'){   // コーネル：罫線 7mm＋左のキーワード欄（60mm）＋下のまとめ欄（50mm）（v1.0.68）
    const st = 7 * MMPT, yb = H - 50 * MMPT; let d = '';
    for (let y = 22 * MMPT; y < yb - 0.1; y += st) d += `M0 ${f2(y)}H${f2(W)}`;
    s = `<path d="${d}" stroke="#bcc9d8" stroke-width="0.45" fill="none"/><path d="M${f2(60 * MMPT)} ${f2(22 * MMPT)}V${f2(yb)}M0 ${f2(yb)}H${f2(W)}" stroke="#8fa3b8" stroke-width="0.9" fill="none"/>`;
  } else if (kind === 'music'){     // 五線譜：線の間 2mm、段の間 16mm、左右 15mm あけ（v1.0.68）
    let d = '';
    for (let y = 22 * MMPT; y + 8 * MMPT < H - 12 * MMPT; y += 16 * MMPT) for (let i = 0; i < 5; i++) d += `M${f2(15 * MMPT)} ${f2(y + i * 2 * MMPT)}H${f2(W - 15 * MMPT)}`;
    s = `<path d="${d}" stroke="#8a96a3" stroke-width="0.45" fill="none"/>`;
  }
  return s;
}

// ===== 本体の関数を包む =====
const _renderLayer = window.renderLayer;
window.renderLayer = function(p, el){
  el = el || pageEl(p.id); if (!el || layerLazy(el)) return;
  _renderLayer(p, el);
  if (RL.done) return;   // 書き足した 1 本だけを足したとき（紙・枠はそのまま）
  const layer = el.querySelector('.layer'); if (!layer) return;
  if (p.paper && p.paper !== 'plain'){
    const [W, H] = vis(p), sv = document.createElementNS(SVGNS, 'svg');
    sv.setAttribute('class', 'nb-paper'); sv.setAttribute('viewBox', `0 0 ${W} ${H}`); sv.setAttribute('preserveAspectRatio', 'none');
    sv.innerHTML = paperSVG(p.paper, W, H);
    layer.insertBefore(sv, layer.firstChild);
  }
  lassoOverlay(p, layer);
  singleOverlay(p, layer);
};
const _setTool = window.setTool;
window.setTool = function(t){
  if (t === 'eraser' && ['ink', 'hlpen', 'tape'].includes(S.tool)) NB.prevTool = S.tool;   // 「消したら戻る」用
  if (t !== 'lasso') clearLasso();
  _setTool(t);
  syncViewer(); renderPenBar();
};
const _exportSpec = window.exportSpec;
// 手書きの輪郭は線ごとに覚えておき、変わった線だけ計算し直す。途中で何度か手を離して画面を止めない
// （書き込みの多いノートでは、ドライブ用 PDF を作るたびに全部の線を計算して数秒止まっていた。v1.0.67）
const outMemo = new WeakMap();
function outlineOf(o){
  const src = SPEC_SRC.get(o), k = [o.points.length, o.width, o.pen, o.v, o.pw, o.tol, o.color, o.dj].join('|'), c = src && outMemo.get(src);
  if (c && c.p === src.points && c.k === k) return c;
  const r = {p: src ? src.points : null, k, outline: inkOutline(o).map(q => [r2(q[0]), r2(q[1])]), points: o.points.map(q => [q[0], q[1]])};
  if (src) outMemo.set(src, r); return r;
}
window.exportSpec = async function(pages, opts){
  const spec = await _exportSpec(pages, opts);
  let t0 = performance.now();
  for (let k = 0; k < spec.pages.length; k++){
    if (performance.now() - t0 > 30){ await new Promise(r => setTimeout(r, 0)); t0 = performance.now(); }
    const sp = spec.pages[k], p = pages[k];
    if (p && p.paper && p.paper !== 'plain') sp.paper = p.paper;
    sp.annotations = sp.annotations.filter(o => !S.hideLayers.has(o.layer || '') && !(o.tape && o.open));
    for (const o of sp.annotations){
      if (performance.now() - t0 > 30){ await new Promise(r => setTimeout(r, 0)); t0 = performance.now(); }
      if (o.type === 'ink' && o.hl){ o.points = inkCenter(o).map(q => [r2(q[0]), r2(q[1])]); if (o.points.length === 1) o.points.push([o.points[0][0] + 0.01, o.points[0][1]]); delete o.pen; if (!o.stack) o.flat = true; continue; }
      if (o.type === 'highlight' && !o.stack){ o.flat = true; continue; }
      if (o.type === 'ink' && inkDashed(o)){ o.points = inkCenter(o).map(q => [r2(q[0]), r2(q[1])]); continue; }
      if (o.type === 'ink' && (o.v === 2 || o.v === 3)){ const m = outlineOf(o); if (o.pen) o.pr = o.points.map(q => Math.round((q[2] ?? 0.5) * 1000) / 1000); o.outline = m.outline; o.points = m.points; }   // pr：筆圧（注釈として保存したあと開き直しても戻るように。v1.0.95）
    }
    // 重なりの順は画面と同じ（v1.0.96）：レイヤー順。同じレイヤーでは 白塗り・墨消し・文字修正 → 蛍光ペン → 手書き → ほかの書き込み
    const rank = o => (['whiteout', 'redact', 'edittext'].includes(o.type) ? 0 : (o.type === 'ink' && o.hl) || o.type === 'highlight' ? 1 : o.type === 'ink' ? 2 : 3);
    const lyi = o => o.type === 'edittext' ? -1 : window.layerIndex ? layerIndex(o.layer) : 0;   // 文字修正は画面でも元の文字を隠す白がいちばん下
    sp.annotations = sp.annotations.map((o, i) => [o, i, lyi(o), rank(o)]).sort((x, y) => x[2] - y[2] || x[3] - y[3] || x[1] - y[1]).map(x => x[0]);
  }
  return spec;
};
const _updateButtons = window.updateButtons;
window.updateButtons = function(){ _updateButtons(); const ap = document.getElementById('nbAddPage'); if (ap) ap.style.display = S.pages.length ? '' : 'none'; };

// ===== 指とペンの切り分け =====
function syncViewer(){
  viewer.classList.toggle('nb-fingerdraw', !NB.pencilOnly && S.tool !== 'select');
  viewer.classList.toggle('nb-draw', DRAW.has(S.tool));
}
const PEN_UI = 'button, a[href], input, select, textarea, label, .nb-lmenu, .nx-chip, [contenteditable="true"]';
function setPencilOnly(on){ NB.pencilOnly = !!on; lsSet('pencilOnly', NB.pencilOnly); syncViewer(); renderPenBar(); }

// 指で軽くたたいた注釈を選ぶ（動かしたらスクロールなので選ばない。スクロールが始まると pointercancel が来る）
function fingerTap(e, annEl){
  const x0 = e.clientX, y0 = e.clientY, t0 = performance.now(), id = e.pointerId;
  const done = ev => {
    if (ev.pointerId !== id) return;
    removeEventListener('pointerup', done, true); removeEventListener('pointercancel', done, true);
    if (ev.type !== 'pointerup' || performance.now() - t0 > 400 || Math.hypot(ev.clientX - x0, ev.clientY - y0) > 10 || !annEl.isConnected) return;
    const pel = annEl.closest('.page'), p = pel && pageById(pel.dataset.pid); if (!p) return;
    const op = S.sel && S.sel.pid !== p.id && pageById(S.sel.pid);
    S.sel = {pid:p.id, aid:annEl.dataset.aid}; op && renderLayer(op); renderLayer(p); renderProps();
  };
  addEventListener('pointerup', done, true); addEventListener('pointercancel', done, true);
}
// 閲覧モード：書き込み・選択をしない（ペンでもスクロールできる）。v1.0.68
NB.view = ls('view', false);
function setView(on){ NB.view = !!on; lsSet('view', NB.view); viewer.classList.toggle('nb-viewonly', NB.view); renderPenBar(); }
viewer.classList.toggle('nb-viewonly', NB.view);
// 開いたら閲覧モード（v1.0.88）：資料を開くたびに閲覧モードから始める
NB.viewDef = ls('viewDef', false);
if (NB.viewDef){ NB.view = true; viewer.classList.add('nb-viewonly'); }
addEventListener('margin:docopen', () => { if (NB.viewDef && !NB.view) setView(true); });
viewer.addEventListener('pointerdown', e => {
  if (!e.target.closest('#pages')) return;
  if (tapeTap(e)) return;
  if (NB.view && !e.target.closest(PEN_UI)) e.stopImmediatePropagation();
}, true);
// テープ：指（ペンで書く設定のとき）か、閲覧モード・テープの道具でたたくと、隠す・見せるを切り替える
function tapeAt(p, x, y){
  for (let i = p.anns.length - 1; i >= 0; i--){
    const a = p.anns[i]; if (!a.tape || hiddenAnn(a)) continue;
    const lim = (a.width || 14) / 2 + 4 / S.zoom, P = a.points;
    if (P.length === 1 ? Math.hypot(P[0][0] - x, P[0][1] - y) < lim : P.some((q, k) => k && segDist(x, y, P[k - 1], q) < lim)) return a;
  }
  return null;
}
function toggleTape(p, a){ a.open = !a.open; if (!a.open) delete a.open; S.dirty = true; renderLayer(p); }
function tapeTap(e){
  const finger = e.pointerType === 'touch' && (NB.pencilOnly || NB.view), toolTap = S.tool === 'tape' || NB.view;
  if (!finger && !toolTap) return false;
  const pel = e.target.closest('.page'), p = pel && pageById(pel.dataset.pid); if (!p || !p.anns.some(a => a.tape)) return false;
  const [x, y] = ptFromEvent(e, pel), a = tapeAt(p, x, y); if (!a) return false;
  if (S.tool === 'tape' && !finger && !NB.view) return false;   // テープの道具でのペンのタップは、書き終わりで切り替える（startStroke）
  const x0 = e.clientX, y0 = e.clientY, t0 = performance.now(), id = e.pointerId;
  const done = ev => { if (ev.pointerId !== id) return; removeEventListener('pointerup', done, true); removeEventListener('pointercancel', done, true);
    if (ev.type === 'pointerup' && performance.now() - t0 < 450 && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 12) toggleTape(p, a); };
  addEventListener('pointerup', done, true); addEventListener('pointercancel', done, true);
  return false;
}
pagesEl.addEventListener('pointerdown', e => {
  if (e.pointerType === 'pen' && NB.pinch) abortPinch();   // 手のひらで始まった拡大は取り消す（v1.0.65）
  if (e.pointerType === 'pen' && !NB.penSeen){
    NB.penSeen = true; lsSet('penSeen', true);
    if (!NB.pencilOnly){ setPencilOnly(true); toast('ペンを検出しました：ペンで書き、指でスクロール・拡大します（切り替えはペンバー）', 5000); }
  }
  if (e.target.closest('.nb-lmenu')){ e.stopImmediatePropagation(); return; }   // 投げ縄メニューのボタン
  if (e.target.closest('.nb-lh')) return;   // 大きさのつまみ（つまみ自身で処理）
  if (e.target.closest(PEN_UI)) return;     // ページの上のボタン・入力欄は、書く道具でもペンで押せるように
  if (e.pointerType === 'touch'){
    NB.touches.add(e.pointerId);
    const end = ev => { if (ev.pointerId !== e.pointerId) return; NB.touches.delete(e.pointerId); removeEventListener('pointerup', end); removeEventListener('pointercancel', end); };
    addEventListener('pointerup', end); addEventListener('pointercancel', end);
    // ペンで書いている間の指・手のひらは無視（2 か所触れるとピンチ扱いで線が消える・途中で切れる原因だった。v1.0.64）
    if (NB.penActive){ e.stopImmediatePropagation(); e.preventDefault(); return; }
    if (NB.pinch || NB.touches.size > 1){ NB.stroke?.cancel(); e.stopImmediatePropagation(); return; }
    // 指はスクロール専用。選択の道具でも、指でつかめるのは選んである注釈（とそのつまみ）だけ。
    // 選んでいない線の上から指を動かすとスクロールになる（手書きの多いノートで、指で線をつかんでしまいスクロールできなかった）。指で軽くたたくと選べる
    const annEl = pickAnn(e), selHit = !!(annEl && S.sel && annEl.dataset.aid === S.sel.aid) || !!e.target.dataset.h;   // 手書きは canvas なので、線の近く（指 10px）かを調べる
    if (S.tool === 'select' && annEl && !selHit){ e.stopImmediatePropagation(); fingerTap(e, annEl); return; }
    if (NB.pencilOnly){
      if (!(S.tool === 'select' && selHit)) e.stopImmediatePropagation();
      return;
    }
  }
  const eraserBtn = e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32));
  if (!DRAW.has(S.tool) && !eraserBtn) return;          // ほかの道具は本体の処理へ
  if (e.button !== 0 && !eraserBtn) return;
  const pel = e.target.closest('.page'); if (!pel) return;
  e.stopImmediatePropagation(); e.preventDefault();
  const p = pageById(pel.dataset.pid); if (!p) return;
  setCurrent(p.id);
  if (document.activeElement?.isContentEditable) document.activeElement.blur();
  if (S.sel){ const op = pageById(S.sel.pid); S.sel = null; op && renderLayer(op); renderProps(); }
  const tool = eraserBtn ? 'eraser' : S.tool;
  NB.shield?.(e);
  if (tool === 'eraser') return startErase(e, pel, p);
  if (tool === 'lasso') return startLasso(e, pel, p);
  return startStroke(e, pel, p, tool);
}, true);

// Apple Pencil の操作でページがスクロールしないように（Safari は touch-action だけではペンでもスクロールする）
// ただしボタン・入力欄・メニューの上では止めない（touchstart を止めるとペンで押してもクリックにならない。指では押せるのにペンでは押せない原因）。
// 選択の道具で注釈をつかむときは、ダブルタップで文字を直せるよう touchstart は止めず、動かし始め（touchmove）で止める
// 取り残された状態の掃除（v1.0.70）：指を置いたとき、画面に触れているのがその指だけなのに
// 「書いている途中」「拡大中」「3 本指」「スクロール止め」「透明な板」が残っていたら外す。
// 離した合図（pointerup・touchend）が、ページの描き直しで触れていた要素が消えるなどして届かないと、指が効かない・ページを送れないままになっていた
NB.penLast = 0;
addEventListener('pointermove', e => { if (e.pointerType === 'pen') NB.penLast = performance.now(); }, {capture:true, passive:true});
addEventListener('pointerdown', e => { if (e.pointerType === 'pen') NB.penLast = performance.now(); }, {capture:true, passive:true});
function clearStale(){
  if (NB.penActive && performance.now() - NB.penLast > 800){ try { NB.stroke?.cancel?.(); } catch(_){} NB.penActive = false; NB.stroke = null; }
  if (NB.tri) NB.tri = null;
  if (NB.pinch) abortPinch();
  NB.pan = null; NB.touches.clear();
  lockScroll(false);
}
addEventListener('touchstart', e => {
  if ([...e.changedTouches].some(t => t.touchType === 'stylus')) return;
  if (e.touches.length === e.changedTouches.length) clearStale();   // 新しく触れた指しか無い＝前の操作は終わっている
}, {capture:true, passive:true});
viewer.addEventListener('touchstart', e => {
  const stylus = [...e.changedTouches].some(t => t.touchType === 'stylus');
  if (stylus){
    if (e.target.closest(PEN_UI)) return;
    if (e.target.closest('#pages') && S.tool !== 'select' && !NB.view) e.preventDefault();
    return;
  }
  // 3 本指タップでやり直し（GoodNotes と同じ。v1.0.68）
  if (e.touches.length >= 3){ if (NB.pinch) abortPinch(); NB.tri = {t0: performance.now(), moved: false, at: new Map([...e.touches].map(t => [t.identifier, [t.clientX, t.clientY]]))}; e.preventDefault(); return; }
  if (NB.tri) return;
  if (NB.penActive){ e.preventDefault(); return; }       // 書いている間の手のひら
  // ペンを使っているときの手のひら（v1.0.65）：書き終わった直後（0.3 秒）と、接触がとても大きいもの（手のひら）は無視する
  // iPad の指の接触は半径 20〜40 ほどあり、25 で切ると指まで無視していた（v1.0.70 で 60 に）
  if (NB.pencilOnly && (performance.now() - (NB.penUpAt || 0) < 300 || [...e.changedTouches].some(t => (t.radiusX || t.webkitRadiusX || 0) > 60))){ e.preventDefault(); return; }
  if (e.touches.length === 2 && !NB.pinch){ NB.pan = null; startPinch(e); }
}, {passive:false});
viewer.addEventListener('touchmove', e => {
  if (NB.tri){ e.preventDefault(); for (const t of e.touches){ const o = NB.tri.at.get(t.identifier); if (o && Math.hypot(t.clientX - o[0], t.clientY - o[1]) > 20) NB.tri.moved = true; } return; }
  if (NB.pinch){ e.preventDefault(); movePinch(e); }
  else if (NB.pan){   // ピンチのあと残った 1 本の指で、そのまま動かし続けられるように（ブラウザのスクロールは指を離すまで戻らない）
    e.preventDefault(); const P = NB.pan, t = [...e.touches].find(q => q.identifier === P.id); if (!t) return;
    viewer.scrollLeft = P.sl - (t.clientX - P.x); viewer.scrollTop = P.st - (t.clientY - P.y);
  }
  else if (NB.penActive) e.preventDefault();
  else if (S.tool === 'select' && (e.target.closest('#pages .ann') || window.ANNDRAG) && [...e.touches].some(t => t.touchType === 'stylus')) e.preventDefault();
}, {passive:false});
const touchEnd = e => {
  if (NB.tri){ if (!e.touches.length){ const T = NB.tri; NB.tri = null; lockScroll(false);
      if (!T.moved && performance.now() - T.t0 < 500 && S.redo.length){ redo(); toast('やり直しました（3本指タップ）', 1200); } } return; }
  if (NB.pinch && e.touches.length < 2){ endPinch(); const t = e.touches[0]; if (t) NB.pan = {id:t.identifier, x:t.clientX, y:t.clientY, sl:viewer.scrollLeft, st:viewer.scrollTop}; }
  if (!e.touches.length){ NB.pan = null; if (!NB.penActive) lockScroll(false); }
};
// ピンチ中と、ピンチのあと指が残っている間は、ブラウザのスクロールを止める。
// 止めないと、1 本目の指で始まったスクロールや残った指のスクロールが自前の移動と二重にかかり、ページが指の倍動いたり変な所へ飛んだりする
// （始まったスクロールは touchmove の preventDefault では止まらない）
const PINCH_OLD = /[?&]pinchold/.test(location.search);   // 比べる用：?pinchold で前の動き（スクロールを止めない）
function lockScroll(on){
  if (PINCH_OLD) return;
  if (on){ if (!NB.locked){ NB.locked = true; viewer.style.overflow = 'hidden'; } }
  else if (NB.locked){ NB.locked = false; const sl = viewer.scrollLeft, st = viewer.scrollTop; viewer.style.overflow = ''; viewer.scrollLeft = sl; viewer.scrollTop = st; }
}
viewer.addEventListener('touchend', touchEnd); viewer.addEventListener('touchcancel', touchEnd);
document.addEventListener('gesturestart', e => e.preventDefault());   // Safari の画面全体の拡大を止める
document.addEventListener('gesturechange', e => e.preventDefault());

// ---- 2本指：拡大縮小・移動、タップで元に戻す ----
const tdist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
const tmid = (a, b) => ({x:(a.clientX + b.clientX) / 2, y:(a.clientY + b.clientY) / 2});
function startPinch(e){
  e.preventDefault();
  NB.stroke?.cancel();
  if (!S.pages.length) return;
  pagesEl.style.transition = '';
  const [a, b] = e.touches, m0 = tmid(a, b), pr = pagesEl.getBoundingClientRect();
  // 指の間が近すぎる（同時に触れて位置がまだそろっていない）ときは、最初の動きで基準を取り直す（そのままだと一気に最大まで拡大される）
  lockScroll(true);
  NB.pinch = {d0: Math.max(10, tdist(a, b)), m0, z0: S.zoom, sl: viewer.scrollLeft, st: viewer.scrollTop, vr: viewer.getBoundingClientRect(), k: 1, tx: 0, ty: 0, moved: false, t0: performance.now(), lazy: tdist(a, b) < 30};
  pagesEl.style.transformOrigin = `${m0.x - pr.left}px ${m0.y - pr.top}px`;
  pagesEl.style.willChange = 'transform';
  NB.pinch.hit = pinchHit(m0);
}
// 指の間の点の下にあるページと、ページの中の割合（離したあと、この点が指の間に来るようにスクロールを合わせる。ページ間のすき間・余白は拡大しないので割合で持つ）
function pinchHit(m){
  let last = null;
  for (const el of pagesEl.children){ if (!el.classList.contains('page')) continue; const r = el.getBoundingClientRect(); last = [el, r]; if (m.y <= r.bottom + 8) break; }
  if (!last) return null; const [el, r] = last;
  return {el, fx:(m.x - r.left) / r.width, fy:(m.y - r.top) / r.height};
}
function movePinch(e){
  const P = NB.pinch; if (e.touches.length < 2) return;
  const [a, b] = e.touches, m = tmid(a, b);
  if (P.lazy){ if (tdist(a, b) < 30) return; P.lazy = false; P.d0 = tdist(a, b); P.m0 = m; P.hit = pinchHit(m); const pr = pagesEl.getBoundingClientRect(); pagesEl.style.transformOrigin = `${m.x - pr.left}px ${m.y - pr.top}px`; return; }
  P.k = Math.min(ZMAX, Math.max(0.2, P.z0 * tdist(a, b) / P.d0)) / P.z0;
  P.tx = m.x - P.m0.x; P.ty = m.y - P.m0.y;
  if (Math.abs(P.k - 1) > 0.04 || Math.hypot(P.tx, P.ty) > 10) P.moved = true;   // 2 本指タップ（元に戻す）と見分けるためだけに使う
  // 指の動きを次の描画で反映（1 コマに何回 touchmove が来ても 1 回だけ書く）。万一スクロールが動いていても、その分を足して指の間の点を動かさない
  if (!P.raf) P.raf = requestAnimationFrame(() => { P.raf = 0; if (NB.pinch !== P) return;
    pagesEl.style.transform = `translate(${P.tx + viewer.scrollLeft - P.sl}px,${P.ty + viewer.scrollTop - P.st}px) scale(${P.k})`;
    if (P.k < 1 || Math.hypot(P.tx, P.ty) > 100) window.nearVis?.(true); });   // 縮める・動かす途中に入ってくるページの書き込みを用意（v1.0.99）
}
// 拡大を、何も変えずに取り消す（手のひらで始まった拡大の上からペンで書き始めたとき）
function abortPinch(){
  const P = NB.pinch; NB.pinch = null; NB.pan = null; if (!P) return;
  if (P.raf) cancelAnimationFrame(P.raf);
  pagesEl.style.transform = ''; pagesEl.style.transformOrigin = ''; pagesEl.style.willChange = '';
  viewer.scrollLeft = P.sl; viewer.scrollTop = P.st;
}
function endPinch(){
  const P = NB.pinch; NB.pinch = null;
  pagesEl.style.transform = ''; pagesEl.style.transformOrigin = ''; pagesEl.style.willChange = '';
  if (!P) return;
  if (P.raf) cancelAnimationFrame(P.raf);
  if (!P.moved){ if (performance.now() - P.t0 < 350 && S.undo.length && P.t0 - (NB.penUpAt || -9e9) > 1000){ undo(); toast('元に戻しました（2本指タップ）', 1200); } return; }
  if (Math.abs(P.k - 1) > 0.01) setZoom(P.z0 * P.k, false);
  const h = P.hit, fx = P.m0.x + P.tx, fy = P.m0.y + P.ty;   // 離したときの指の間の位置
  if (h && h.el.isConnected){
    let r = h.el.getBoundingClientRect();
    viewer.scrollLeft += r.left + h.fx * r.width - fx; viewer.scrollTop += r.top + h.fy * r.height - fy;
    // 端に当たってスクロールで合わせきれない分は、一瞬で飛ばさずに短く滑らせて戻す
    r = h.el.getBoundingClientRect();
    const ex = fx - (r.left + h.fx * r.width), ey = fy - (r.top + h.fy * r.height);
    if (Math.hypot(ex, ey) > 1.5) settle(ex, ey);
  } else { viewer.scrollLeft = P.sl - P.tx; viewer.scrollTop = P.st - P.ty; }
  window.nearVis?.(true);
}
function settle(ex, ey){
  pagesEl.style.transition = 'none'; pagesEl.style.transform = `translate(${ex}px,${ey}px)`;
  pagesEl.getBoundingClientRect();
  pagesEl.style.transition = 'transform .18s ease-out'; pagesEl.style.transform = '';
  setTimeout(() => { if (!NB.pinch) pagesEl.style.transition = ''; }, 220);
}

// 位置の取得を軽く：書いている間はページの位置が変わらないので、getBoundingClientRect を毎回呼ばない（呼ぶたびにレイアウトの計算が走る）
{ let rc = null; const clr = () => { rc = null; };
  for (const t of ['pointerdown', 'pointerup', 'pointercancel', 'wheel', 'resize']) addEventListener(t, clr, {capture:true, passive:true});
  addEventListener('scroll', clr, {capture:true, passive:true});
  window.ptFromEvent = function(e, el){ if (!rc || rc.el !== el || NB.pinch || ZP) rc = {el, r: el.getBoundingClientRect()}; const r = rc.r; return [(e.clientX - r.left) / S.zoom, (e.clientY - r.top) / S.zoom]; };
}
// 書いている間は画面の一番上に透明な板を置く（ペン・マウスが動くたびに、数百本の線のどれの上かを調べ直す処理が走って重くなるのを防ぐ）
{ const shield = document.createElement('div'); shield.id = 'nbShield';
  // 板が取り残されていたら（書いていないのに残っている）、指を置いた時点で外し、その指の動きでそのままスクロールする（v1.0.70）
  let fpan = null;
  shield.addEventListener('touchstart', e => { e.preventDefault();
    const t = [...e.changedTouches].find(q => q.touchType !== 'stylus');
    if (t && !NB.penActive){ if (e.touches.length === 1) fpan = {id:t.identifier, x:t.clientX, y:t.clientY, sl:viewer.scrollLeft, st:viewer.scrollTop}; }
  }, {passive:false});
  shield.addEventListener('touchmove', e => { e.preventDefault();
    const t = fpan && [...e.touches].find(q => q.identifier === fpan.id); if (!t) return;
    viewer.scrollLeft = fpan.sl - (t.clientX - fpan.x); viewer.scrollTop = fpan.st - (t.clientY - fpan.y);
  }, {passive:false});
  const fend = e => { if (!e.touches.length && fpan){ fpan = null; shield.remove(); } };   // 板はこの指を離すまで残す（先に外すと続きの動きが届かない）
  shield.addEventListener('touchend', fend); shield.addEventListener('touchcancel', fend);
  // 念のため 1 秒ごとに見回る：書いていないのに板が残っていれば外す
  setInterval(() => { if (shield.isConnected && !NB.penActive && !NB.stroke && !fpan) shield.remove(); }, 1000);
  NB.shield = e => { document.body.appendChild(shield); try { viewer.setPointerCapture(e.pointerId); } catch(_){} };   // 書き始め（下の pointerdown）から呼ぶ
  const off = e => { if (e.pointerType !== 'touch') shield.remove(); };
  addEventListener('pointerup', off, true); addEventListener('pointercancel', off, true);
}
// ===== ペン・蛍光ペン =====
function liveSVG(pel, p){
  const [W, H] = vis(p), sv = document.createElementNS(SVGNS, 'svg');
  sv.setAttribute('class', 'nb-live'); sv.setAttribute('viewBox', `0 0 ${W} ${H}`); sv.setAttribute('preserveAspectRatio', 'none');
  pel.appendChild(sv); return sv;
}
// 書いている途中の線は canvas に描く（SVG の path を毎回書き換えると、ページ全体の描き直しと当たり判定が走ってかくつく）
// canvas は画面に見えている範囲だけの大きさにする（拡大しても重くならない）
function liveCanvas(pel, p){
  const [W] = vis(p), pr = pel.getBoundingClientRect(), vr = viewer.getBoundingClientRect();
  const x0 = Math.max(pr.left, vr.left), y0 = Math.max(pr.top, vr.top);
  const cw = Math.max(1, Math.min(pr.right, vr.right) - x0), ch = Math.max(1, Math.min(pr.bottom, vr.bottom) - y0);
  let dpr = Math.min(3, window.devicePixelRatio || 1); if (cw * ch * dpr * dpr > 12e6) dpr = Math.sqrt(12e6 / (cw * ch));
  const cv = document.createElement('canvas'); cv.className = 'nb-live nb-livec';
  cv.width = Math.ceil(cw * dpr); cv.height = Math.ceil(ch * dpr);
  Object.assign(cv.style, {inset:'auto', left:(x0 - pr.left) + 'px', top:(y0 - pr.top) + 'px', width:cw + 'px', height:ch + 'px'});
  pel.appendChild(cv);
  const rm = cv.remove.bind(cv); cv.remove = () => { rm(); cv.width = cv.height = 0; };   // 外したらすぐメモリを返す（v1.0.83）
  const ctx = cv.getContext('2d'), k = pr.width / W * dpr;
  const reset = () => ctx.setTransform(k, 0, 0, k, -(x0 - pr.left) * dpr, -(y0 - pr.top) * dpr);
  reset();
  return {cv, ctx, clear(){ ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height); reset(); },
    clearBox(x, y, w, h){ ctx.clearRect(x, y, w, h); }};   // 一部だけ消す（全体を消すと Safari では毎回 canvas 全体の描き直しになる）
}
// ===== 図形に整える（書いて止めると、直線・円・楕円・三角・四角に。GoodNotes の図形と同じ。v1.0.68） =====
function recogShape(P){
  const n = P.length; if (n < 5) return null;
  const avg = r3(P.reduce((s, q) => s + q[2], 0) / n), pt = (x, y) => [r2(x), r2(y), avg];
  let len = 0; for (let i = 1; i < n; i++) len += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
  if (len * S.zoom < 30) return null;
  const f = P[0], l = P[n - 1], chord = Math.hypot(l[0] - f[0], l[1] - f[1]);
  const dens = v => resample(v, Math.max(1, len / 200));
  if (chord / len > 0.94) return dens([pt(f[0], f[1]), pt(l[0], l[1])]);   // 直線
  if (chord > len * 0.22) return null;                                          // 閉じていない形はそのまま
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const q of P){ x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
  const w = x1 - x0, h = y1 - y0, diag = Math.hypot(w, h); if (diag < 1e-6) return null;
  // 角を探す：間引いた点のうち、曲がりの大きい所
  let v = inkRdp(P.map(q => [q[0], q[1]]), diag * 0.08);
  if (v.length > 2 && Math.hypot(v[0][0] - v[v.length - 1][0], v[0][1] - v[v.length - 1][1]) < diag * 0.2) v.pop();
  for (let changed = true; changed && v.length > 3;){
    changed = false;
    for (let i = 0; i < v.length; i++){
      const a = v[(i + v.length - 1) % v.length], b = v[i], c = v[(i + 1) % v.length];
      const ux = b[0] - a[0], uy = b[1] - a[1], wx = c[0] - b[0], wy = c[1] - b[1], cs = (ux * wx + uy * wy) / (Math.hypot(ux, uy) * Math.hypot(wx, wy) || 1);
      if (cs > 0.82 || Math.hypot(ux, uy) < diag * 0.08){ v.splice(i, 1); changed = true; break; }
    }
  }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = w / 2, ry = h / 2;
  const ellErr = P.reduce((s, q) => s + Math.abs(Math.hypot((q[0] - cx) / (rx || 1), (q[1] - cy) / (ry || 1)) - 1), 0) / n;
  const poly = vv => dens([...vv, vv[0]].map(q => pt(q[0], q[1])));
  if (v.length === 3 && ellErr > 0.08) return poly(v);                          // 三角
  if (v.length === 4 && ellErr > 0.07){                                          // 四角（ほぼ水平・垂直なら外形の四角に）
    const ax = v.every((q, i) => { const r = v[(i + 1) % 4], ang = Math.abs(Math.atan2(r[1] - q[1], r[0] - q[0])) % (Math.PI / 2); return Math.min(ang, Math.PI / 2 - ang) < 0.2; });
    return poly(ax ? [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] : v);
  }
  if (ellErr < 0.2){                                                             // 円・楕円（縦横がほぼ同じなら正円）
    let ex = rx, ey = ry; if (Math.abs(rx - ry) / Math.max(rx, ry) < 0.15) ex = ey = (rx + ry) / 2;
    const m = 72, o = []; for (let i = 0; i <= m; i++){ const t = i / m * Math.PI * 2 - Math.PI / 2; o.push(pt(cx + ex * Math.cos(t), cy + ey * Math.sin(t))); }
    return o;
  }
  return null;
}
// ===== ぐしゃぐしゃ書いて消す（GoodNotes の「なぐり書きで消去」。オンのときだけ。v1.0.68） =====
function scribbleTargets(p, a){
  const P = a.points, n = P.length; if (n < 12) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, len = 0;
  for (let i = 0; i < n; i++){ const q = P[i]; x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); if (i) len += Math.hypot(q[0] - P[i - 1][0], q[1] - P[i - 1][1]); }
  const w = x1 - x0, h = y1 - y0, big = Math.max(w, h); if (big * S.zoom < 25) return null;
  // 往復の回数（長い向きの折り返し）
  const hor = w >= h; let rev = 0, dir = 0, acc = 0;
  for (let i = 1; i < n; i++){ const d = hor ? P[i][0] - P[i - 1][0] : P[i][1] - P[i - 1][1]; acc += d;
    if (Math.abs(acc) > big * 0.15){ const s = Math.sign(acc); if (dir && s !== dir) rev++; dir = s; acc = 0; } }
  if (rev < 5 || len < big * 4) return null;
  const lim = (a.width || 2) * 2 + 2 / S.zoom;
  const hit = p.anns.filter(b => b !== a && b.type === 'ink' && !hiddenAnn(b) && b.points.length && (() => {
    const bb = annBox(b); if (bb.x > x1 || bb.x + bb.w < x0 || bb.y > y1 || bb.y + bb.h < y0) return false;
    const pd = Math.max(lim, Math.min(w, h) * 0.3);
    let inside = 0; for (const q of b.points) if (q[0] >= x0 - pd && q[0] <= x1 + pd && q[1] >= y0 - pd && q[1] <= y1 + pd) inside++;
    if (inside < b.points.length * 0.5) return false;
    for (let i = 0; i < b.points.length; i += Math.max(1, b.points.length >> 4)) for (let k = 1; k < n; k++) if (segDist(b.points[i][0], b.points[i][1], P[k - 1], P[k]) < lim + (b.width || 2)) return true;
    return false; })());
  return hit.length ? hit : null;
}
// 書き終わりに回したページの描き直しを済ませる（v1.0.74）
function flushInk(){
  const d = NB.pend; if (!d) return; NB.pend = null;
  cancelAnimationFrame(d.r); clearTimeout(d.s);
  if (d.prep) d.prep();
  const p = S.pages.find(q => q.id === d.p.id);   // 先に「元に戻す」などでページが作り直されていたら、今のページを描く
  if (p){ if (p === d.p && d.a && p.anns[p.anns.length - 1] === d.a) RL.add = d.a; renderLayer(p); RL.add = null; renderThumbBadge(p); }
  d.sv.remove();
}
function startStroke(e, pel, p, tool){
  flushInk();
  const st = S.styles[tool], hl = tool === 'hlpen', tape = tool === 'tape', pen = e.pointerType === 'pen';
  const a = {type:'ink', v:3, points:[], color:st.color, width:st.width, pen: pen && !hl && !tape, pw: pen && !hl && !tape ? 1 : undefined, tol: Math.round(0.8 / S.zoom * 1000) / 1000};   // v:3（v1.0.81）：書いた点を全部通る線。tol は書いたときの画面で 0.8 画素（角の判定と曲線の刻みにだけ使い、点は間引かない）
  if (!hl && !tape && st.dash && st.dash !== 'solid') a.dash = st.dash;
  if (st.dj && !hl && !tape && !a.dash) a.dj = 1;   // ぶれ取り（v1.0.81）
  const spd = !pen && !hl && !tape && !!st.spd;   // 速さで強弱（v1.0.95）：筆圧のない入力（マウス・指）で、速く書くと細く、ゆっくりだと太く
  if (spd){ a.pen = true; a.pw = 1; a.sp = 1; }
  if (!hl && !tape && Number.isInteger(e.clientX) && Number.isInteger(e.clientY)) a.q = Math.round(1 / S.zoom * 1000) / 1000;   // 位置が 1 画素刻みで届く端末（Safari・マウス）：画素刻みを戻す（v1.0.82）
  if (hl){ a.opacity = st.opacity; a.hl = true; if (st.stack) a.stack = true; }
  if (tape){ a.hl = true; a.stack = true; a.opacity = 1; a.tape = true; }
  if (a.layer === undefined) a.layer = S.layer || '';
  // 重ねない蛍光ペン：線は画面に出さない canvas に描き、下の PDF と「比較（暗）」で重ねた絵を見せる（v1.0.98：CSS の重ね方は iPad で遅れて出た）
  const LC0 = liveCanvas(pel, p), LC = hl && !a.stack && window.INKC && INKC.liveMask ? INKC.liveMask(LC0, pel, p, a.layer) : LC0;
  const sv = LC.cv, ctx = LC.ctx, dashed = inkDashed(a);
  if (hl && !a.stack && !LC.shape) sv.style.mixBlendMode = 'darken';
  let drawn = 0;
  const dot = (q, r) => { ctx.moveTo(q[0] + r, q[1]); ctx.arc(q[0], q[1], r, 0, Math.PI * 2); };
  const seg = (q0, q1) => {   // 筆圧で太さが変わる線：端の丸と、2 点をつなぐ四角形
    const r0 = inkRadius(a, q0[2]), r1 = inkRadius(a, q1[2]), dx = q1[0] - q0[0], dy = q1[1] - q0[1], d = Math.hypot(dx, dy);
    ctx.beginPath(); dot(q1, r1); ctx.fill();
    if (d > 1e-6){ const nx = -dy / d, ny = dx / d; ctx.beginPath();
      ctx.moveTo(q0[0] + nx * r0, q0[1] + ny * r0); ctx.lineTo(q1[0] + nx * r1, q1[1] + ny * r1); ctx.lineTo(q1[0] - nx * r1, q1[1] - ny * r1); ctx.lineTo(q0[0] - nx * r0, q0[1] - ny * r0); ctx.closePath(); ctx.fill(); }
  };
  if (hl){ if (a.stack) sv.style.opacity = a.opacity ?? .4; }   // 重ねる蛍光ペンは canvas ごと半透明にして、線は不透明で描き足す（継ぎ目が濃くならない）
  let dashLen = 0, box = null;
  const paintLive = sh => {
    const P = sh.points; if (!P.length) return;
    if (sh !== a && (hl || dashed)){ LC.clear(); drawn = 0; dashLen = 0; }   // 直線にしたときだけ描き直す
    if (hl || dashed){   // 太さ一定の線：増えた区間だけ引き足す（点線は続きの位置から）
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (hl){ ctx.lineWidth = a.width || 10; ctx.strokeStyle = a.stack ? a.color : flatColor(a.color, a.opacity); }
      else { ctx.lineWidth = a.width || 2; ctx.strokeStyle = a.color; const u = Math.max(+a.width || 1, 0.75); ctx.setLineDash((DASH_PAT[a.dash] || []).map(v => v * u)); }
      if (!drawn && !dashed){ ctx.beginPath(); ctx.moveTo(P[0][0], P[0][1]); ctx.lineTo(P[0][0] + 0.01, P[0][1]); ctx.stroke(); }
      if (LC.shape){   // 描き足す区間の形（端の丸と区間の四角）で切り抜いて、下の絵と重ねた色を塗る（v1.0.99）
        const R = (a.width || 10) / 2, w = R + 2 / S.zoom, g = new Path2D(); let r = null;
        const i0 = Math.max(0, drawn - 1);
        for (let i = i0; i < P.length; i++){
          const q = P[i]; g.moveTo(q[0] + R, q[1]); g.arc(q[0], q[1], R, 0, Math.PI * 2);
          r = r ? {x0: Math.min(r.x0, q[0] - w), y0: Math.min(r.y0, q[1] - w), x1: Math.max(r.x1, q[0] + w), y1: Math.max(r.y1, q[1] + w)} : {x0: q[0] - w, y0: q[1] - w, x1: q[0] + w, y1: q[1] + w};
          if (i > i0){ const o = P[i - 1], dx = q[0] - o[0], dy = q[1] - o[1], d = Math.hypot(dx, dy);
            if (d > 1e-6){ const nx = -dy / d * R, ny = dx / d * R; g.moveTo(o[0] + nx, o[1] + ny); g.lineTo(q[0] + nx, q[1] + ny); g.lineTo(q[0] - nx, q[1] - ny); g.lineTo(o[0] - nx, o[1] - ny); g.closePath(); } }
        }
        if (r) LC.shape(g, a.stack ? a.color : flatColor(a.color, a.opacity), r);
      }
      for (let i = Math.max(1, drawn); i < P.length; i++){
        const q0 = P[i - 1], q1 = P[i]; ctx.beginPath(); ctx.lineDashOffset = -dashLen; ctx.moveTo(q0[0], q0[1]); ctx.lineTo(q1[0], q1[1]); ctx.stroke();
        dashLen += Math.hypot(q1[0] - q0[0], q1[1] - q0[1]);
      }
      drawn = P.length; return;
    }
    // 書いている途中も、書き終わりと同じ輪郭（なめらかな曲線）で塗る（v1.0.65）。
    // 長い線で毎フレーム 1 画全体の輪郭を作り直すと重いので、書き終えた部分は区切って固め、先端だけ描き直す（v1.0.74）。
    // 固めた部分と先端は数点ずつ重ねて塗るので、つなぎ目は抜けない（不透明の塗りどうしなので濃くもならない）
    ctx.fillStyle = a.color;
    if (a.v === 3) return paint3(sh);
    if (sh !== a){   // 直線・図形にしたとき：全体を描き直す
      LC.clear(); chunks = []; F = 0; box = null;
      fillO(inkOutline(sh), P); drawn = P.length; return;
    }
    if (P.length - F > CH_MAX){   // 先端が長くなったら、手前を固める
      const nf = P.length - CH_KEEP, O = inkOutline({...a, points: P.slice(Math.max(0, F - CH_OV), nf + 1)});
      if (O.length > 2){ const c = {b: oBox(O), path: oPath(O), O}; chunks.push(c); ctx.fill(c.path, 'nonzero'); }
      F = nf;
    }
    if (box){   // 前の先端を消し、そこに掛かる固めた部分を塗り直す
      ctx.clearRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
      for (const c of chunks) if (!(c.b[0] > box[2] || c.b[2] < box[0] || c.b[1] > box[3] || c.b[3] < box[1])){
        ctx.save(); ctx.beginPath(); ctx.rect(box[0], box[1], box[2] - box[0], box[3] - box[1]); ctx.clip(); ctx.fill(c.path, 'nonzero'); ctx.restore(); }
    }
    const T = F ? P.slice(Math.max(0, F - CH_OV)) : P, O = inkOutline(F ? {...a, points: T} : a);
    box = fillO(O, T);
    drawn = P.length;
  };
  // v3：区切り（元の点 64 個）は、その先に 48 点届いたら形が決まるので固めて二度と描き直さない。先端の区切りだけ毎フレーム描く
  let F3 = 0, fr3 = [], tip3 = [], box3 = null;
  const pathOf = O => { const g = new Path2D(), n = O.length, R = q => [f2(q[0]), f2(q[1])];   // SVG（polyD）と同じ丸め・同じ曲線
    let p = R(O[0]), q; const M = (u, v) => [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2], m0 = M(p, R(O[1 % n])); g.moveTo(m0[0], m0[1]);
    for (let i = 1; i <= n; i++){ p = R(O[i % n]); q = R(O[(i + 1) % n]); const m = M(p, q); g.quadraticCurveTo(p[0], p[1], m[0], m[1]); } g.closePath(); return g; };
  const bx = (A, B) => !A ? B : !B ? A : [Math.min(A[0], B[0]), Math.min(A[1], B[1]), Math.max(A[2], B[2]), Math.max(A[3], B[3])];
  const paint3 = sh => {
    const P = sh.points, n = P.length;
    if (sh !== a){ LC.clear(); fr3 = []; F3 = 0; box3 = null; tip3 = polys3(sh); for (const O of tip3) ctx.fill(pathOf(O), 'nonzero'); drawn = n; return; }
    while (n - 1 - (F3 + C3) >= C3KEEP){ const O = poly3(a, F3, F3 + C3), c = {b: oBox(O), path: pathOf(O), O}; fr3.push(c); ctx.fill(c.path, 'nonzero'); F3 += C3; }
    if (box3){ ctx.clearRect(box3[0], box3[1], box3[2] - box3[0], box3[3] - box3[1]);
      for (const c of fr3) if (!(c.b[0] > box3[2] || c.b[2] < box3[0] || c.b[1] > box3[3] || c.b[3] < box3[1])){
        ctx.save(); ctx.beginPath(); ctx.rect(box3[0], box3[1], box3[2] - box3[0], box3[3] - box3[1]); ctx.clip(); ctx.fill(c.path, 'nonzero'); ctx.restore(); } }
    tip3 = polys3(a, F3); let b = null; for (const O of tip3){ ctx.fill(pathOf(O), 'nonzero'); b = bx(b, oBox(O)); } box3 = b; drawn = n;
  };
  const CH_MAX = 96, CH_KEEP = 32, CH_OV = 0;   // 先端の長さ（点）：これを超えたら手前を固める／固めたあと先端に残す点／重ねる点（0：つなぎ目の 1 点だけを共有。重ねると中心線が少しずれて細い線で太りが出た）
  let chunks = [], F = 0;
  const mx = (p, q) => (p[0] + q[0]) / 2, my = (p, q) => (p[1] + q[1]) / 2;
  const oBox = O => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const q of O){ if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; }
    const pad = 2 / S.zoom; return [x0 - pad, y0 - pad, x1 + pad, y1 + pad]; };
  const oPath = O => { const g = new Path2D(), n = O.length; g.moveTo(mx(O[0], O[1]), my(O[0], O[1]));
    for (let i = 1; i <= n; i++){ const p = O[i % n], q = O[(i + 1) % n]; g.quadraticCurveTo(p[0], p[1], mx(p, q), my(p, q)); } g.closePath(); return g; };
  const fillO = (O, P) => {
    if (!O.length) return null;
    if (O.length < 3){ ctx.beginPath(); ctx.arc(O[0][0], O[0][1], inkRadius(a, P[0][2]), 0, Math.PI * 2); ctx.fill(); }
    else ctx.fill(oPath(O), 'nonzero');
    return oBox(O);
  };
  let lastT = 0, pred = [];   // pred：ブラウザが予測した次の位置（getPredictedEvents）。書いている途中だけ先に描いて遅れを詰める（v1.0.95）
  const minD = a.v === 3 ? 0.25 / S.zoom : 0.6 / S.zoom;   // v1.0.81：間引かない（同じ位置に重なった点だけ除く）
  const add = ev => {
    const [x, y] = ptFromEvent(ev, pel), l = a.points[a.points.length - 1];
    if (l && Math.hypot(x - l[0], y - l[1]) < minD) return;
    // 筆圧は急に跳ねることがあるので、前の点となだらかにつなぐ（0 は読めなかった値なので前の値を使う）
    let pr = pen ? (ev.pressure > 0 ? Math.max(0.1, ev.pressure) : (l ? l[2] : 0.5)) : 0.5;   // 0 付近は 0.1 に揃える（書き出し・書き終わりで細くなりすぎない、v1.0.73）
    if (spd){ const t = ev.timeStamp || performance.now();   // 画面上の速さ（画素/ms）から 0.15〜0.9 の筆圧の代わりを作る
      pr = l && lastT ? Math.min(0.9, Math.max(0.15, 0.9 - 0.45 * Math.hypot(x - l[0], y - l[1]) * S.zoom / Math.max(4, t - lastT))) : 0.7; lastT = t; }
    if ((pen || spd) && l) pr = l[2] * 0.7 + pr * 0.3;
    a.points.push([r2(x), r2(y), r3(pr)]);
  };
  // 「止めて直線」をオンにしたときだけ、書き終わりでペンを止めると直線になる（Shift はいつでも直線）
  // 「図形」をオンにしたときは、止めると直線・円・三角・四角に整える
  const shapeOn = !!st.shape && !hl && !tape, snapOn = !!st.snap || shapeOn || (!!S.angleLock && !tape);   // 角度ロック中は止めると直線（水平・鉛直・45°）
  let straight = null, fixed = null, holdT = 0, armAt = null, raf = 0;
  const shape = () => fixed ? {...a, points:fixed} : straight ? {...a, points:[a.points[0], straight]} : a;
  const draw = () => { const t0 = DBG && performance.now(); raf = 0; const sh = shape();
    if (sh === a && pred.length && a.v === 3 && !hl && !dashed){ const k = a.points.length, l = a.points[k - 1]; for (const q of pred) a.points.push([q[0], q[1], l[2]]); paintLive(a); a.points.length = k; } else paintLive(sh); sv.dataset.n = sh.points.length + (straight ? 's' : ''); window.NBX?.onLive?.(p.id, sh); if (DBG) DBG.frame(performance.now() - t0); };
  const arm = (x, y) => {
    armAt = [x, y]; clearTimeout(holdT);
    if (!snapOn) return;
    holdT = setTimeout(() => {
      if (straight || fixed || a.points.length < 5) return;
      if (shapeOn){ const r = recogShape(a.points); if (r){ fixed = r; draw(); } return; }
      const f = a.points[0], l = a.points[a.points.length - 1];
      if (Math.hypot(l[0] - f[0], l[1] - f[1]) * S.zoom < 30) return;
      const avg = a.points.reduce((s, q) => s + q[2], 0) / a.points.length;
      const [lx, ly] = S.angleLock ? lockAng(f[0], f[1], l[0], l[1]) : l;
      a.points[0] = [f[0], f[1], r3(avg)]; straight = [r2(lx), r2(ly), r3(avg)]; draw();
    }, 600);
  };
  if (DBG) DBG.strokeStart();
  add(e); arm(...ptFromEvent(e, pel)); draw();
  NB.penActive = pen;
  const lk = pen && viewer.offsetWidth - viewer.clientWidth < 2;   // スクロールバーが重なって出る端末（iPad）だけ。PC は幅が変わって図面が動くのでしない
  if (lk) lockScroll(true);   // 手のひらで画面が動いて線がずれないように
  // Safari が途中で pointercancel を出しても線を切らず、ペンのタッチ（touchmove）で続きを書く（v1.0.64）
  let tmode = false, tT = 0;
  const tmv = ev => {
    const t = [...ev.changedTouches].find(q => q.touchType === 'stylus') || (!pen ? ev.changedTouches[0] : null); if (!t) return;
    ev.preventDefault(); clearTimeout(tT);
    const o = {clientX:t.clientX, clientY:t.clientY, pressure:t.force || 0, shiftKey:false};
    add(o); if (!raf) raf = requestAnimationFrame(draw);
  };
  const tend = ev => { if ([...ev.changedTouches].some(q => q.touchType === 'stylus' || !pen)) finish(false); };
  const toTouch = () => {
    tmode = true; removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', cc);
    addEventListener('touchmove', tmv, {passive:false, capture:true}); addEventListener('touchend', tend, true); addEventListener('touchcancel', tend, true);
    tT = setTimeout(() => finish(false), 400);   // 続きが来なければ、そこまでで残す
  };
  // v1.0.83：iPad（Apple Pencil Pro など）では pointermove より touchmove の方が点が多く届くことがある。書き始めから両方を数え、
  // touchmove の方が明らかに多ければ、以後の点は touchmove から取る（点を足すだけなので、描いた形は変わらない）
  let src = 'p', nP = 0, nT = 0;
  const tpar = ev => {
    if (tmode || fixed || straight) return;
    const t = [...ev.changedTouches].find(q => q.touchType === 'stylus'); if (!t) return;
    nT++;
    if (src === 'p'){ if (nT >= 6 && nT > nP * 1.3) src = 't'; else return; }
    add({clientX:t.clientX, clientY:t.clientY, pressure:t.force || 0});
    const [x, y] = ptFromEvent(t, pel); if (Math.hypot(x - armAt[0], y - armAt[1]) * S.zoom > 4) arm(x, y);
    if (!raf) raf = requestAnimationFrame(draw);
  };
  if (pen) addEventListener('touchmove', tpar, {passive:true, capture:true});
  const mv = ev => {
    if (ev.pointerId !== e.pointerId) return;
    if (DBG){ const t0 = performance.now(); mv0(ev); DBG.mv(performance.now() - t0); } else mv0(ev);
  };
  const mv0 = ev => {
    const [x, y] = ptFromEvent(ev, pel);
    if (fixed) return;
    if (straight || ev.shiftKey){
      if (!straight){ const f = a.points[0]; straight = [x, y, f[2]]; }
      const [sx, sy] = S.angleLock ? lockAng(a.points[0][0], a.points[0][1], x, y) : [x, y];
      straight = [r2(sx), r2(sy), straight[2]];
    } else {
      const evs = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [];
      nP += evs.length || 1;
      if (src === 'p') for (const c of (evs.length ? evs : [ev])) add(c);
      pred = [];
      if (ev.getPredictedEvents){ const l = a.points[a.points.length - 1]; for (const c of ev.getPredictedEvents().slice(0, 2)){ const [px, py] = ptFromEvent(c, pel);
        if (l && Math.hypot(px - l[0], py - l[1]) * S.zoom < 40) pred.push([r2(px), r2(py)]); } }
      if (Math.hypot(x - armAt[0], y - armAt[1]) * S.zoom > 4) arm(x, y);
    }
    if (!raf) raf = requestAnimationFrame(draw);
  };
  const finish = cancel => {
    if (DBG){ const t0 = performance.now(); finish0(cancel); DBG.upDone(performance.now() - t0); } else finish0(cancel);
  };
  const finish0 = cancel => {
    pred = [];
    removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', cc);
    if (pen){ removeEventListener('touchmove', tpar, {capture:true}); if (window.NBX) NBX.penStat = {pointer: nP, touch: nT, src, q: a.q || 0, n: a.points.length}; }
    clearTimeout(holdT); cancelAnimationFrame(raf); NB.penActive = false; NB.stroke = null; if (pen) NB.penUpAt = performance.now();
    if (tmode){ tmode = false; clearTimeout(tT); removeEventListener('touchmove', tmv, {capture:true}); removeEventListener('touchend', tend, true); removeEventListener('touchcancel', tend, true); }
    if (lk && !NB.pinch && !NB.touches.size) lockScroll(false);
    window.NBX?.onLive?.(p.id, null);
    if (cancel || !a.points.length){ sv.remove(); return; }
    // テープの道具でのタップ：テープの上なら隠す・見せるを切り替える
    if (tape && !straight){ let L2 = 0; for (let i = 1; i < a.points.length; i++) L2 += Math.hypot(a.points[i][0] - a.points[i - 1][0], a.points[i][1] - a.points[i - 1][1]);
      if (L2 * S.zoom < 8){ const t = tapeAt(p, a.points[0][0], a.points[0][1]); if (t){ sv.remove(); toggleTape(p, t); return; } } }
    if (fixed) a.points = fixed;
    if (straight) a.points = [a.points[0], straight];
    if (false && !fixed && !straight && !hl && !tape && st.scrib){   // ぐしゃ消しは外した（v1.0.72）
    const del = scribbleTargets(p, a); if (del){ pushUndo(); const ds = new Set(del); p.anns = p.anns.filter(b => !ds.has(b)); renderLayer(p); renderThumbBadge(p); updateButtons(); toast(`${del.length} 本を消しました（ぐしゃぐしゃ消し）`, 1500); return; } }
    if (a.points.length === 1){ const q = a.points[0]; a.points.push([q[0] + 0.01, q[1], q[2]]); }   // 点
    pushUndo(); a.id = nid(); p.anns.push(a);
    // 離した瞬間は線を登録するだけにして、書いた線は canvas のまま見せておく。ページの描き直し（輪郭の計算と SVG）は
    // 次のフレームのあとに回す（v1.0.74：離すたびに 50〜200ms 止まっていた）。次の線を書き始めたらすぐ済ませる
    if (fixed || straight){ sv.remove(); renderLayer(p); renderThumbBadge(p); return; }
    if (a.v === 3 && !hl && !dashed){   // 書いている間の絵と同じ輪郭（固めた区切り＋先端）をそのまま SVG にする
      paint3(a);
      const S3 = [...fr3.map(c => c.O), ...tip3];
      const prep3 = () => INK.prime(a, S3);   // canvas に描く命令（v1.0.96。SVG の文字列は要るときに作る）
      flushInk(); const d = {p, sv, s: 0, prep: prep3, a}; d.r = requestAnimationFrame(() => { if (NB.pend === d) d.s = setTimeout(flushInk, 0); }); NB.pend = d; return;
    }
    if (a.v === 3) paintLive(a);   // 蛍光ペン・点線：離すまでに届いた点まで描いてから残す
    // 長い線は、書いている間に固めた部分の輪郭をそのまま使う（1 画全体の輪郭を計算し直さない。見えていた形のまま残る）
    const prep = F && chunks.length && a.v === 2 ? () => { const T = inkOutline({...a, points: a.points.slice(Math.max(0, F - CH_OV))}); INK.prime(a, [...chunks.map(c => c.O), T]); } : null;
    flushInk(); const d = {p, sv, s: 0, prep, a}; d.r = requestAnimationFrame(() => { if (NB.pend === d) d.s = setTimeout(flushInk, 0); }); NB.pend = d;
  };
  const up = ev => { if (ev.pointerId === e.pointerId) finish(false); };
  const cc = ev => { if (ev.pointerId !== e.pointerId) return; if (pen && !straight) return toTouch(); finish(a.points.length < 3); };
  NB.stroke = {cancel: () => finish(true)};
  addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', cc);
}

// ===== 消しゴム =====
function segDist(px, py, a, b){
  const vx = b[0] - a[0], vy = b[1] - a[1], L = vx * vx + vy * vy;
  const t = L ? Math.max(0, Math.min(1, ((px - a[0]) * vx + (py - a[1]) * vy) / L)) : 0;
  return Math.hypot(px - a[0] - t * vx, py - a[1] - t * vy);
}
function resample(pts, step){
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++){
    const a = pts[i - 1], b = pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.floor(L / step);
    for (let k = 1; k <= n; k++){ const t = k * step / L; out.push(a.map((v, j) => j < 2 ? r2(v + (b[j] - v) * t) : (b[j] ?? v))); }
    if (L - n * step > 0.01) out.push(b);
  }
  return out;
}
function eraseAt(p, x, y, r, mode, before){
  let changed = false;
  for (const a of [...p.anns]){
    if (a.type !== 'ink' || !a.points.length || hiddenAnn(a)) continue;
    if (S.styles.eraser.hlOnly && (!a.hl || a.tape)) continue;   // 蛍光ペンだけ消す
    const b = annBox(a);
    if (x < b.x - r || x > b.x + b.w + r || y < b.y - r || y > b.y + b.h + r) continue;
    const lim = r + (a.width || 2) / 2 * (a.pen ? 1.2 : 1);
    if (mode !== 'part'){
      let hit = a.points.length === 1 ? Math.hypot(a.points[0][0] - x, a.points[0][1] - y) < lim : false;
      for (let i = 1; i < a.points.length && !hit; i++) hit = segDist(x, y, a.points[i - 1], a.points[i]) < lim;
      if (hit){ before(); p.anns.splice(p.anns.indexOf(a), 1); changed = true; }
      continue;
    }
    // v3 の線は、消しゴムに近い区間だけ細かく刻み、離れた所は書いた点をそのまま残す（残した線の形が変わらない。v1.0.81）
    const stp = Math.max(0.4, r / 3), pts = a.v !== 3 ? resample(a.points, stp) : (() => { const o = [a.points[0]];
      for (let i = 1; i < a.points.length; i++){ const A = a.points[i - 1], B = a.points[i];
        if (segDist(x, y, A, B) < lim + stp){ const sub = resample([A, B], stp); for (let k = 1; k < sub.length; k++) o.push(sub[k]); } else o.push(B); }
      return o; })();
    const keep = pts.map(q => Math.hypot(q[0] - x, q[1] - y) > lim);
    if (keep.every(Boolean)) continue;
    before();
    const runs = []; let cur = [];
    pts.forEach((q, i) => { if (keep[i]) cur.push(q); else { if (cur.length > 1) runs.push(cur); cur = []; } });
    if (cur.length > 1) runs.push(cur);
    const at = p.anns.indexOf(a);
    p.anns.splice(at, 1, ...runs.map(run => ({...a, id:nid(), points:run})));
    changed = true;
  }
  return changed;
}
function startErase(e, pel, p){
  const st = S.styles.eraser, r = st.r / S.zoom, byTool = S.tool === 'eraser';
  // 消しゴムの丸は canvas に描く（要素を動かすとページ全体の合成し直しが毎回走る）
  const LC = liveCanvas(pel, p), cur = LC.cv, cctx = LC.ctx;
  let rb = null;
  const ring = (x, y) => { const m = r + 3 / S.zoom; if (rb) LC.clearBox(...rb); rb = [x - m, y - m, m * 2, m * 2]; cctx.beginPath(); cctx.arc(x, y, r, 0, Math.PI * 2); cctx.fillStyle = 'rgba(255,255,255,.45)'; cctx.fill(); cctx.lineWidth = 1.5 / S.zoom; cctx.strokeStyle = '#555'; cctx.stroke(); };
  let pushed = false, last = null, rq = 0;
  const before = () => { if (!pushed){ pushUndo(); pushed = true; } };
  // 描き直しは 1 フレームに 1 回。要素は作り直さず、canvas の消えた・分かれた線の範囲だけ描き直す（v1.0.96）。離したときに 1 回描き直す
  const paint = () => { rq = 0; if (window.INKC) INKC.cut(pel); else renderLayer(p); };
  const at = ev => {
    const [x, y] = ptFromEvent(ev, pel);
    ring(x, y);
    let changed = false;
    const from = last || [x, y], L = Math.hypot(x - from[0], y - from[1]), n = Math.max(1, Math.ceil(L / (r / 2)));
    for (let k = 1; k <= n; k++) changed = eraseAt(p, from[0] + (x - from[0]) * k / n, from[1] + (y - from[1]) * k / n, r, st.mode, before) || changed;
    last = [x, y];
    if (changed && !rq) rq = requestAnimationFrame(paint);
  };
  at(e);
  NB.penActive = e.pointerType === 'pen';
  const mv = ev => { if (ev.pointerId === e.pointerId) at(ev); };
  const up = ev => {
    if (ev.pointerId !== e.pointerId) return;
    removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
    cur.remove(); NB.penActive = false; NB.stroke = null;
    if (rq) cancelAnimationFrame(rq);
    if (pushed){ renderLayer(p); renderThumbBadge(p); updateButtons(); }
    if (byTool && st.back && NB.prevTool && S.tool === 'eraser') setTool(NB.prevTool);   // 消し終わったら前のペンに戻る
  };
  NB.stroke = {cancel: () => up({pointerId: e.pointerId})};
  addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
}

// ===== 投げ縄 =====
const L = {pid:null, ids:[]};
function clearLasso(){ if (!L.pid) return; const op = pageById(L.pid); L.pid = null; L.ids = []; op && renderLayer(op); }
function inPoly(x, y, poly){
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++){
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (((yi > y) !== (yj > y)) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}
function lassoHit(a, poly, bb){
  if (a.pc && !window.PCX) return false;   // PC で入れた新しい種類は iPad では表示だけ
  if (bb){ const b = annBox(a); if (b.x > bb[2] || b.y > bb[3] || b.x + b.w < bb[0] || b.y + b.h < bb[1]) return false; }   // 囲みの外の線は点を調べない
  if ((a.type === 'ink' || a.type === 'area') && a.points.length){
    const n = a.points.filter(q => inPoly(q[0], q[1], poly)).length; return n >= a.points.length * 0.5;
  }
  const b = annBox(a); return inPoly(b.x + b.w / 2, b.y + b.h / 2, poly);
}
function lassoSel(p){ return L.pid === p.id ? L.ids.map(id => p.anns.find(a => a.id === id)).filter(Boolean) : []; }
function lassoBox(p){
  const sel = lassoSel(p); if (!sel.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const a of sel){ const b = annBox(a); x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
  return {x:x0 - 4, y:y0 - 4, w:x1 - x0 + 8, h:y1 - y0 + 8};
}
function startLasso(e, pel, p){
  const [x0, y0] = ptFromEvent(e, pel);
  const box = lassoBox(p);
  if (box && x0 >= box.x && x0 <= box.x + box.w && y0 >= box.y && y0 <= box.y + box.h) return moveLasso(e, pel, p, x0, y0);
  clearLasso();
  const LC = liveCanvas(pel, p), sv = LC.cv, ctx = LC.ctx, z = S.zoom;
  const pts = [[x0, y0]]; let raf = 0;
  let drawnL = 1, dl = 0;   // 囲みの線は増えた区間だけ描き足す
  const rect = !!S.styles.lasso.rect; let cur = [x0, y0];
  const rectPts = () => [[x0, y0], [cur[0], y0], [cur[0], cur[1]], [x0, cur[1]]];
  const show = () => { raf = 0;
    if (rect){ LC.clear(); ctx.lineWidth = 1.2 / z; ctx.setLineDash([5 / z, 4 / z]); ctx.strokeStyle = '#1a73e8'; ctx.lineDashOffset = 0; ctx.strokeRect(Math.min(x0, cur[0]), Math.min(y0, cur[1]), Math.abs(cur[0] - x0), Math.abs(cur[1] - y0)); return; } ctx.lineWidth = 1.2 / z; ctx.setLineDash([5 / z, 4 / z]); ctx.strokeStyle = '#1a73e8';
    for (let i = drawnL; i < pts.length; i++){ const q0 = pts[i - 1], q1 = pts[i]; ctx.beginPath(); ctx.lineDashOffset = -dl; ctx.moveTo(q0[0], q0[1]); ctx.lineTo(q1[0], q1[1]); ctx.stroke(); dl += Math.hypot(q1[0] - q0[0], q1[1] - q0[1]); }
    drawnL = pts.length; sv.dataset.n = pts.length; };
  const mv = ev => {
    if (ev.pointerId !== e.pointerId) return;
    const [x, y] = ptFromEvent(ev, pel), l = pts[pts.length - 1];
    if (rect){ cur = [x, y]; if (!raf) raf = requestAnimationFrame(show); return; }
    if (Math.hypot(x - l[0], y - l[1]) * z < 2) return;
    pts.push([x, y]); if (!raf) raf = requestAnimationFrame(show);
  };
  const up = ev => {
    if (ev.pointerId !== e.pointerId) return;
    removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
    cancelAnimationFrame(raf); sv.remove(); NB.penActive = false; NB.stroke = null;
    if (rect){ if (Math.abs(cur[0] - x0) * z < 3 || Math.abs(cur[1] - y0) * z < 3) return; pts.splice(0, pts.length, ...rectPts()); }
    if (pts.length < 3) return;
    const bb = [Math.min(...pts.map(q => q[0])), Math.min(...pts.map(q => q[1])), Math.max(...pts.map(q => q[0])), Math.max(...pts.map(q => q[1]))];
    const sel = p.anns.filter(a => !hiddenAnn(a) && lassoHit(a, pts, bb));
    if (!sel.length) return;
    L.pid = p.id; L.ids = sel.map(a => a.id); renderLayer(p);
  };
  NB.penActive = e.pointerType === 'pen';
  NB.stroke = {cancel: () => up({pointerId: e.pointerId})};
  addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
}
// 動かしている間は選んだ要素を transform でずらすだけにし（描き直さない）、離したときに位置を書き換えて 1 回描く
function moveLasso(e, pel, p, x0, y0){
  // 選んだ要素は 1 つの入れ物に移して入れ物だけを動かす（要素ごとに動かすと、合成のし直しが要素数×線の数で重くなる）
  let dx = 0, dy = 0, moved = false, els = [], raf = 0, wrap = null;
  const show = () => { raf = 0; if (wrap) wrap.style.transform = `translate(${dx * S.zoom}px,${dy * S.zoom}px)`; };
  const unwrap = () => { if (!wrap) return; const ly = wrap.parentNode; for (const el of els) ly.insertBefore(el, wrap); wrap.remove(); wrap = null; };
  const mv = ev => {
    if (ev.pointerId !== e.pointerId) return;
    const [x, y] = ptFromEvent(ev, pel);
    if (!moved){
      if (Math.hypot(x - x0, y - y0) * S.zoom < 3) return; pushUndo(); moved = true;
      els = [...pel.querySelectorAll('.layer > .ann.lsel, .layer > .nb-lbox, .layer > .nb-lmenu, .layer > .nb-lh')];
      const ly = pel.querySelector('.layer');
      if (ly && els.length){ wrap = document.createElement('div'); wrap.className = 'nb-movewrap'; ly.appendChild(wrap); for (const el of els) wrap.appendChild(el); }
    }
    dx = x - x0; dy = y - y0;
    if (!raf) raf = requestAnimationFrame(show);
  };
  const up = ev => {
    if (ev.pointerId !== e.pointerId) return;
    removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
    NB.penActive = false; NB.stroke = null;
    if (raf) cancelAnimationFrame(raf);
    if (moved){
      for (const a of lassoSel(p)) moveAnn(a, dx, dy);
      unwrap();
      renderLayer(p); renderThumbBadge(p); updateButtons();
    }
  };
  NB.penActive = e.pointerType === 'pen';
  addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
}
function lassoOverlay(p, layer){
  if (L.pid !== p.id) return;
  const b = lassoBox(p); if (!b){ L.pid = null; L.ids = []; return; }
  const z = S.zoom;
  layer.querySelectorAll('.ann').forEach(d => { if (L.ids.includes(d.dataset.aid)) d.classList.add('lsel'); });
  const bx = document.createElement('div'); bx.className = 'nb-lbox';
  Object.assign(bx.style, {left:b.x * z + 'px', top:b.y * z + 'px', width:b.w * z + 'px', height:b.h * z + 'px'});
  layer.appendChild(bx);
  scaleHandle(p, layer, b, () => lassoSel(p));
  selMenu(p, layer, lassoSel(p), b, {
    del(){ p.anns = p.anns.filter(a => !L.ids.includes(a.id)); L.pid = null; L.ids = []; },
    dup(sel){ const cp = sel.map(a => { const c = JSON.parse(JSON.stringify(a)); c.id = nid(); moveAnn(c, 12, 12); return c; }); p.anns.push(...cp); L.ids = cp.map(a => a.id); },
    mirrored(cp){ L.ids = cp.map(a => a.id); },
    count: L.ids.length,
  });
}

// ===== 選んだものの色・太さ・文字の大きさ・全体の大きさ・線種（投げ縄と、選択ツールで 1 つ選んだとき） =====
const SEL_COLS = ['#1a1a1a', '#0033cc', '#e00000', '#0a8a3a', '#ff8c00', '#ffe600'];
const WSTEPS = [0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 30];
const TXT_TYPES = ['text', 'edittext', 'stamp', 'note'];
const hasColor = a => 'color' in a && a.type !== 'image';
const hasWidth = a => 'width' in a && !['image', 'text', 'edittext', 'stamp', 'note'].includes(a.type);
const fmtN = v => String(Math.round(v * 100) / 100);
// 大きさを変える（ox, oy を中心に s 倍）。手書きは線の太さも、文字は文字の大きさも一緒に変える
// sy を渡すと縦だけ別の倍率（横だけ・縦だけ伸ばす。v1.0.90）。そのときは線の太さと文字の大きさは変えず、文字は位置だけ動かす
function scaleAnn(a, s, ox, oy, sy){
  if (sy != null && Math.abs(sy - s) > 1e-9) return stretchAnn(a, s, sy, ox, oy);
  const X = v => ox + (v - ox) * s, Y = v => oy + (v - oy) * s;
  if (a.type === 'line' || a.type === 'arrow' || a.type === 'dim'){ a.x1 = X(a.x1); a.y1 = Y(a.y1); a.x2 = X(a.x2); a.y2 = Y(a.y2); }
  else if (a.type === 'callout'){ a.x1 = X(a.x1); a.y1 = Y(a.y1); a.x = X(a.x); a.y = Y(a.y); if (a.size) a.size = Math.max(4, Math.round(a.size * s * 2) / 2); fitStamp(a); a.w = Math.max(a.w, a.size * 3); }
  else if (a.type === 'ink' || a.type === 'area' || a.type === 'angle'){
    a.points = a.points.map(([x, y, ...r]) => [r2(X(x)), r2(Y(y)), ...r]);
    if (a.type === 'ink') a.width = Math.max(0.25, r2((a.width || 2) * s));
  } else if (a.type !== 'edittext'){
    a.x = X(a.x); a.y = Y(a.y);
    if (a.w != null){ a.w *= s; a.h *= s; }
    if (a.size) a.size = Math.max(4, Math.round(a.size * s * 2) / 2);
  }
}
function stretchAnn(a, sx, sy, ox, oy){
  const X = v => ox + (v - ox) * sx, Y = v => oy + (v - oy) * sy;
  if (a.type === 'line' || a.type === 'arrow' || a.type === 'dim'){ a.x1 = X(a.x1); a.y1 = Y(a.y1); a.x2 = X(a.x2); a.y2 = Y(a.y2); return; }
  if (a.type === 'ink' || a.type === 'area' || a.type === 'angle'){ a.points = a.points.map(([x, y, ...r]) => [r2(X(x)), r2(Y(y)), ...r]); return; }
  if (a.type === 'callout'){ a.x1 = X(a.x1); a.y1 = Y(a.y1); a.x = X(a.x); a.y = Y(a.y); return; }
  if (a.type === 'edittext') return;
  if (a.w != null && !['text', 'stamp', 'note', 'dateseal'].includes(a.type)){ a.x = X(a.x); a.y = Y(a.y); a.w *= sx; a.h *= sy; return; }
  const b = annBox(a);   // 文字・スタンプなど：中心の位置だけ動かす
  moveAnn(a, X(b.x + b.w / 2) - (b.x + b.w / 2), Y(b.y + b.h / 2) - (b.y + b.h / 2));
}
// ミラー：左右（fx）または上下に反転する。手書き・線・面積は点ごとに折り返し、文字・画像・スタンプ・四角などは中身はそのままで位置だけ折り返す
function flipAnn(a, horiz, c){
  const F = v => 2 * c - v;
  if (a.type === 'line' || a.type === 'arrow' || a.type === 'dim'){ if (horiz){ a.x1 = F(a.x1); a.x2 = F(a.x2); } else { a.y1 = F(a.y1); a.y2 = F(a.y2); } return; }
  if (a.type === 'ink' || a.type === 'area' || a.type === 'angle'){ a.points = a.points.map(([x, y, ...r]) => horiz ? [r2(F(x)), y, ...r] : [x, r2(F(y)), ...r]); return; }
  const b = annBox(a);
  if (a.type === 'callout'){ if (horiz) a.x1 = F(a.x1); else a.y1 = F(a.y1); }
  if (horiz) moveAnn(a, F(b.x + b.w) - b.x, 0); else moveAnn(a, 0, F(b.y + b.h) - b.y);
  if (a.type === 'callout'){ if (horiz) a.x1 -= F(b.x + b.w) - b.x; else a.y1 -= F(b.y + b.h) - b.y; }
}
// 回転：(cx, cy) を中心に 90° 回す（cw = 右回り）。手書き・線・面積は点ごと、四角・楕円・雲・マーカーは縦横を入れ替え、文字・画像・スタンプ・付箋は向きはそのままで位置だけ回す
function rotAnn(a, cw, cx, cy){
  const R = (x, y) => cw ? [r2(cx - (y - cy)), r2(cy + (x - cx))] : [r2(cx + (y - cy)), r2(cy - (x - cx))];
  if (a.type === 'line' || a.type === 'arrow' || a.type === 'dim'){ [a.x1, a.y1] = R(a.x1, a.y1); [a.x2, a.y2] = R(a.x2, a.y2); return; }
  if (a.type === 'ink' || a.type === 'area' || a.type === 'angle'){ a.points = a.points.map(([x, y, ...r]) => [...R(x, y), ...r]); return; }
  const b = annBox(a), [nx, ny] = R(b.x + b.w / 2, b.y + b.h / 2);
  if (a.type === 'callout'){ const [px, py] = R(a.x1, a.y1); moveAnn(a, nx - (b.x + b.w / 2), ny - (b.y + b.h / 2)); a.x1 = px; a.y1 = py; return; }
  if (['rect', 'ellipse', 'cloud', 'highlight', 'whiteout', 'redact'].includes(a.type) && a.w != null){ const w = a.w; a.w = a.h; a.h = w; a.x = nx - a.w / 2; a.y = ny - a.h / 2; return; }
  moveAnn(a, nx - (b.x + b.w / 2), ny - (b.y + b.h / 2));
}
const STRETCHY = new Set(['ink', 'area', 'line', 'arrow', 'rect', 'ellipse', 'cloud', 'highlight', 'image', 'whiteout', 'redact', 'tape']);   // 横だけ・縦だけ伸ばせるもの
function boxOf(list){
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const a of list){ const b = annBox(a); x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
  return {x:x0, y:y0, w:x1 - x0, h:y1 - y0};
}
const dashIcon = k => { const pat = DASH_PAT[k]; return `<svg viewBox="0 0 44 8" width="44" height="8"><line x1="3" y1="4" x2="41" y2="4" stroke="currentColor" stroke-width="2" stroke-linecap="round"${pat ? ` stroke-dasharray="${pat.map(v => v * 2).join(' ')}"` : ''}/></svg>`; };
// 選んだものを、ほかのページの同じ位置に貼る（v1.0.88）。大きさの違うページでは位置を比率で合わせる
function toPages(p, cur){
  const n = S.pages.length, me = S.pages.indexOf(p);
  if (!cur.length || n < 2) return;
  const v = prompt(`同じ位置に貼るページを入れてください（例：2-5, 8）
「すべて」で今のページ以外の全ページ（今は ${me + 1} ページ目／全 ${n} ページ）`, 'すべて');
  if (v == null) return;
  let idx = [];
  if (/^\s*(すべて|全部|全て|all)?\s*$/i.test(v)) idx = S.pages.map((_, i) => i);
  else { try { for (const [a, b] of parseRanges(v, n)) for (let i = a; i <= b; i++) idx.push(i); } catch(err){ toast(err.message, 3000); return; } }
  idx = [...new Set(idx)].filter(i => i !== me);
  if (!idx.length){ toast('貼るページがありません', 2000); return; }
  pushUndo();
  // 大きさ・向きの違うページには、ページの幅・高さの比率で位置を合わせる（問い合わせ 行7）。中身の大きさはそのまま。
  // 選んだもの全体の中心を比率で移し、はみ出すときはページの中へ寄せる
  const [W0, H0] = vis(p), bb = boxOf(cur), cx = bb.x + bb.w / 2, cy = bb.y + bb.h / 2;
  for (const i of idx){
    const q = S.pages[i], [W, H] = vis(q);
    let dx = 0, dy = 0;
    if (Math.abs(W - W0) > 0.5 || Math.abs(H - H0) > 0.5){
      dx = cx * W / W0 - cx; dy = cy * H / H0 - cy;
      const fit = (lo, sz, d, M) => sz >= M ? d : Math.min(Math.max(d, -lo), M - (lo + sz));
      dx = fit(bb.x, bb.w, dx, W); dy = fit(bb.y, bb.h, dy, H);
    }
    for (const a of cur){
      const c = JSON.parse(JSON.stringify(a)); c.id = nid();
      if (c.type === 'edittext'){ c.type = 'text'; delete c.ox0; }
      if (dx || dy) moveAnn(c, dx, dy);
      q.anns.push(c);
    }
    if (pageEl(q.id)) renderLayer(q); renderThumbBadge(q);
  }
  S.dirty = true; updateButtons();
  toast(`${idx.length} ページに貼りました`, 2500);
}
function selMenu(p, layer, sel, b, ops){
  if (!sel.length) return;
  const z = S.zoom, sep = '<span class="nb-sep"></span>';
  const cs = sel.filter(hasColor), ws = sel.filter(hasWidth), ts = sel.filter(a => TXT_TYPES.includes(a.type)), ds = sel.filter(DASHABLE);
  const col = cs[0] ? cs[0].color : '#000000', dash = ds[0] ? (ds[0].dash || 'solid') : 'solid';
  const m = document.createElement('div'); m.className = 'nb-lmenu nb-smenu';
  let h = `<button data-act="del">削除</button><button data-act="dup">複製</button>${S.pages.length > 1 ? '<button data-act="topages" title="選んだものを、ほかのページの同じ位置に貼る">ほかのページへ</button>' : ''}`;
  if (cs.length) h += sep + SEL_COLS.map(c => `<button class="nb-sw sm${col.toLowerCase() === c ? ' on' : ''}" data-col="${c}" style="background:${c}" title="色を変える"></button>`).join('') +
    `<input type="color" class="nb-cc sm" value="${/^#[0-9a-f]{6}$/i.test(col) ? col : '#000000'}" title="ほかの色">`;
  if (ws.length) h += sep + `<span class="nb-lbl">太さ</span><button class="nb-pm" data-act="w-" title="細く">−</button><span class="nb-val">${fmtN(ws[0].width || 1)}</span><button class="nb-pm" data-act="w+" title="太く">＋</button>`;
  if (ts.length) h += sep + `<span class="nb-lbl">文字</span><button class="nb-pm" data-act="t-" title="文字を小さく">−</button><span class="nb-val">${fmtN(ts[0].size || 12)}</span><button class="nb-pm" data-act="t+" title="文字を大きく">＋</button>`;
  h += sep + `<span class="nb-lbl">大きさ</span><button class="nb-pm" data-act="s-" title="小さく">−</button><button class="nb-pm" data-act="s+" title="大きく">＋</button>`;
  if (sel.some(a => a.type === 'ink' && a.points && a.points.length > 2)) h += sep + `<button data-act="straight" title="選んだ手書きの線を、始点と終点を結ぶ直線にする">直線に</button>`;
  h += sep + `<span class="nb-lbl">回転</span><button class="nb-pm nb-flip" data-act="rl" title="左に 90° 回転">↺</button><button class="nb-pm nb-flip" data-act="rr" title="右に 90° 回転">↻</button>`;
  h += sep + `<span class="nb-lbl">ミラー</span><button class="nb-pm nb-flip" data-act="fx" title="左右反転（ミラー）">⇋</button><button class="nb-pm nb-flip" data-act="fy" title="上下反転">⇅</button><button class="nb-pm nb-flip" data-act="fxc" title="左右反転したコピーを右に作る">⇋＋</button>`;
  if (ds.length) h += sep + `<span class="nb-dashw"><button class="nb-dashb" data-act="dashmenu" title="線の種類">${dashIcon(dash)}<i>▾</i></button><span class="nb-dashl">${DASH_NAMES.map(([k, l]) => `<button data-dash="${k}"${k === dash ? ' class="on"' : ''}>${dashIcon(k)}<span>${l}</span></button>`).join('')}</span></span>`;
  const lys = layerList();
  if (lys.length > 1){ const cur = sel[0].layer || ''; h += sep + `<select class="nb-lysel" title="レイヤーを移す">${lys.map(n => `<option value="${esc(n)}"${n === cur ? ' selected' : ''}>${esc(layerLabel(n))}</option>`).join('')}</select>`; }
  if (ops.count > 1) h += `<span class="nb-cnt">${ops.count} 個</span>`;
  m.innerHTML = h;
  const done = () => { renderLayer(p); renderThumbBadge(p); updateButtons(); renderProps(); };
  const apply = f => { const cur = ops.get ? ops.get() : sel; if (!cur.length) return; pushUndo(); f(cur); done(); };
  m.addEventListener('pointerdown', ev => ev.stopPropagation());
  m.addEventListener('dblclick', ev => ev.stopPropagation());
  m.onclick = ev => {
    ev.stopPropagation();
    const btn = ev.target.closest('button'); if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'dashmenu'){ m.classList.toggle('dash-open'); return; }
    if (act === 'del') return apply(() => ops.del());
    if (act === 'straight') return apply(cur => cur.forEach(a => {
      if (a.type !== 'ink' || !a.points || a.points.length < 3) return;
      const f = a.points[0], l = a.points[a.points.length - 1], avg = Math.round(a.points.reduce((s2, q) => s2 + (q[2] || 0.5), 0) / a.points.length * 1000) / 1000;
      a.points = [[f[0], f[1], avg], [l[0], l[1], avg]];
    }));
    if (act === 'dup') return apply(cur => ops.dup(cur));
    if (act === 'topages') return toPages(p, ops.get ? ops.get() : sel);
    if (btn.dataset.col) return apply(cur => cur.forEach(a => { if (hasColor(a)) a.color = btn.dataset.col; }));
    if (btn.dataset.dash) return apply(cur => cur.forEach(a => { if (DASHABLE(a)) a.dash = btn.dataset.dash === 'solid' ? undefined : btn.dataset.dash; if (a.dash === undefined) delete a.dash; }));
    if (act === 'w+' || act === 'w-') return apply(cur => cur.forEach(a => {
      if (!hasWidth(a)) return; const w = +a.width || 1;
      a.width = act === 'w+' ? (WSTEPS.find(v => v > w + 1e-6) || w) : ([...WSTEPS].reverse().find(v => v < w - 1e-6) || w);
    }));
    if (act === 't+' || act === 't-') return apply(cur => cur.forEach(a => {
      if (!TXT_TYPES.includes(a.type)) return;
      a.size = Math.max(4, Math.min(300, Math.round((a.size || 12) * (act === 't+' ? 1.15 : 1 / 1.15) * 2) / 2));
      if (a.type === 'stamp' || a.type === 'note' || a.type === 'callout'){ fitStamp(a); if (a.type === 'callout') a.w = Math.max(a.w, a.size * 3); }
    }));
    if (act === 'fx' || act === 'fy') return apply(cur => { const bb = boxOf(cur); cur.forEach(a => flipAnn(a, act === 'fx', act === 'fx' ? bb.x + bb.w / 2 : bb.y + bb.h / 2)); });
    if (act === 'rl' || act === 'rr') return apply(cur => { const bb = boxOf(cur); cur.forEach(a => rotAnn(a, act === 'rr', bb.x + bb.w / 2, bb.y + bb.h / 2)); });
    if (act === 'fxc') return apply(cur => {   // 右隣に左右反転のコピー（右端を軸に折り返す）
      const bb = boxOf(cur), cp = cur.map(a => { const c = JSON.parse(JSON.stringify(a)); c.id = nid(); flipAnn(c, true, bb.x + bb.w); return c; });
      p.anns.push(...cp); if (ops.mirrored) ops.mirrored(cp);
    });
    if (act === 's+' || act === 's-') return apply(cur => { const bb = boxOf(cur), k = act === 's+' ? 1.15 : 1 / 1.15; cur.forEach(a => scaleAnn(a, k, bb.x + bb.w / 2, bb.y + bb.h / 2)); });
  };
  m.addEventListener('change', ev => {
    if (ev.target.classList.contains('nb-lysel')){ const v = ev.target.value; return apply(cur => cur.forEach(a => { a.layer = v; })); }
    if (!ev.target.classList.contains('nb-cc')) return;
    const c = ev.target.value; apply(cur => cur.forEach(a => { if (hasColor(a)) a.color = c; }));
  });
  layer.appendChild(m);
  // 位置：選んだものの上（入らなければ下）、ページの幅に収める
  const W = layer.clientWidth || pageEl(p.id)?.clientWidth || 0;
  const placeMenu = () => {
    const mw = m.offsetWidth, mh = m.offsetHeight || 40;
    let top = b.y * z - mh - 8; if (top < 2) top = (b.y + b.h) * z + 8;
    const left = Math.max(2, Math.min(b.x * z, W - mw - 2));
    Object.assign(m.style, {left:left + 'px', top:top + 'px'});
    return {mw, top};
  };
  placeMenu();
  // 見えている範囲（画面の中・ページの中）で、浮かぶ道具箱に重ならない所へずらす。入りきらないときは折り返して幅を縮める
  // （描き直しの途中ではまだ画面に付いていないことがあるので、付いてからもう一度）
  const avoid = () => {
    if (!m.isConnected || !layer.isConnected) return;
    const lr = layer.getBoundingClientRect(), vr = viewer.getBoundingClientRect();
    let lo = Math.max(lr.left, vr.left) + 2, hi = Math.min(lr.right, vr.left + viewer.clientWidth) - 2;
    m.style.maxWidth = ''; let {mw, top} = placeMenu();
    const tb = document.getElementById('tbox'), tr = tb && getComputedStyle(tb).display !== 'none' ? tb.getBoundingClientRect() : null;
    if (tr && tr.width){
      const y0 = lr.top + top, y1 = y0 + m.offsetHeight;
      if (y1 > tr.top - 6 && y0 < tr.bottom + 6){   // 道具箱と同じ高さにかかる
        if (tr.left + tr.width / 2 > (lo + hi) / 2) hi = Math.min(hi, tr.left - 8); else lo = Math.max(lo, tr.right + 8);
      }
    }
    if (hi - lo < 120) return;
    if (mw > hi - lo){ m.style.maxWidth = Math.floor(hi - lo) + 'px'; ({mw, top} = placeMenu()); }
    const x = lr.left + parseFloat(m.style.left), nx = Math.max(lo, Math.min(x, hi - mw));
    if (Math.abs(nx - x) > 0.5) m.style.left = (nx - lr.left) + 'px';
  };
  avoid(); requestAnimationFrame(avoid);
}
// 右下のつまみをドラッグして大きさを変える（左上を基準に縦横同じ比率）
// 右辺のつまみは横だけ、下辺のつまみは縦だけ伸ばす（v1.0.90）
function scaleHandle(p, layer, b, getSel, mode = 'xy'){
  if (mode === 'xy' && getSel().some(a => STRETCHY.has(a.type))){ scaleHandle(p, layer, b, getSel, 'x'); scaleHandle(p, layer, b, getSel, 'y'); }
  const z = S.zoom, h = document.createElement('div'); h.className = 'nb-lh' + (mode === 'xy' ? '' : ' ' + mode);
  h.title = mode === 'x' ? 'ドラッグで横だけ伸ばす' : mode === 'y' ? 'ドラッグで縦だけ伸ばす' : 'ドラッグで大きさを変える';
  Object.assign(h.style, {left:(b.x + (mode === 'y' ? b.w / 2 : b.w)) * z + 'px', top:(b.y + (mode === 'x' ? b.h / 2 : b.h)) * z + 'px'});
  h.addEventListener('pointerdown', e => {
    e.preventDefault(); e.stopPropagation();
    const pel = pageEl(p.id), sel = getSel(); if (!sel.length) return;
    const orig = sel.map(a => JSON.stringify(a)), ox = b.x, oy = b.y, w0 = Math.max(4, b.w), h0 = Math.max(4, b.h);
    let pushed = false, k = 1, raf = 0;
    const apply = () => {   // 大きさの反映と描き直しは 1 フレームに 1 回
      raf = 0;
      orig.forEach(js => { const c = JSON.parse(js); if (mode === 'xy') scaleAnn(c, k, ox, oy); else scaleAnn(c, mode === 'x' ? k : 1, ox, oy, mode === 'y' ? k : 1); const i = p.anns.findIndex(a => a.id === c.id); if (i >= 0) p.anns[i] = c; });
      renderLayer(p);
    };
    const mv = ev => {
      if (ev.pointerId !== e.pointerId) return;
      const [x, y] = ptFromEvent(ev, pel);
      k = Math.max(0.1, mode === 'x' ? (x - ox) / w0 : mode === 'y' ? (y - oy) / h0 : Math.max((x - ox) / w0, (y - oy) / h0));
      if (!pushed){ if (Math.abs(k - 1) < 0.01) return; pushUndo(); pushed = true; }
      if (!raf) raf = requestAnimationFrame(apply);
    };
    const up = ev => {
      if (ev.pointerId !== e.pointerId) return;
      removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      if (raf){ cancelAnimationFrame(raf); apply(); }
      NB.penActive = false;
      if (pushed){ renderThumbBadge(p); updateButtons(); renderProps(); }
    };
    NB.penActive = e.pointerType === 'pen';
    addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  });
  layer.appendChild(h);
}
// 直線（角度ロック・「直線に」で 2 点になったペンの線）の両端のつまみ（問い合わせ 行18）。
// 端だけを動かす。線の点を書き換えて描き直すだけで、ペンの描き方は使わない。角度ロック中か Shift で水平・鉛直・45°
function endHandles(p, layer, a){
  const z = S.zoom;
  a.points.forEach((pt, k) => {
    const h = document.createElement('div'); h.className = 'nb-lh ep'; h.title = 'ドラッグで線の端を動かす（伸ばす・縮める）';
    Object.assign(h.style, {left:pt[0] * z + 'px', top:pt[1] * z + 'px'});
    h.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation();
      const pel = pageEl(p.id); if (!pel) return;
      let pushed = false, raf = 0;
      const mv = ev => {
        if (ev.pointerId !== e.pointerId) return;
        let [x, y] = ptFromEvent(ev, pel);
        const o = a.points[1 - k];
        if (S.angleLock || ev.shiftKey) [x, y] = lockAng(o[0], o[1], x, y);
        if (!pushed){ if (Math.hypot(x - a.points[k][0], y - a.points[k][1]) * S.zoom < 2) return; pushUndo(); pushed = true; }
        const pts = a.points.map(q => q.slice()); pts[k] = [Math.round(x * 100) / 100, Math.round(y * 100) / 100, ...a.points[k].slice(2)];
        a.points = pts;   // 新しい配列にする（大きさの計算の使い回しを外すため）
        if (!raf) raf = requestAnimationFrame(() => { raf = 0; renderLayer(p); });
      };
      const up = ev => {
        if (ev.pointerId !== e.pointerId) return;
        removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
        if (raf){ cancelAnimationFrame(raf); raf = 0; renderLayer(p); }
        NB.penActive = false;
        if (pushed){ S.dirty = true; renderThumbBadge(p); updateButtons(); renderProps(); }
      };
      NB.penActive = e.pointerType === 'pen';
      addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
    });
    layer.appendChild(h);
  });
}
// 選択ツールで 1 つ選んだときも同じメニュー（手書き・文字・付箋・面積は大きさのつまみも出す）
function singleOverlay(p, layer){
  if (!S.sel || S.sel.pid !== p.id || S.tool !== 'select' || L.pid) return;
  const a = p.anns.find(x => x.id === S.sel.aid); if (!a) return;
  if (layer.querySelector('[contenteditable=true]')) return;   // 文字を入力中
  const b = annBox(a);
  if (a.type === 'ink' && a.points && a.points.length === 2) endHandles(p, layer, a);   // 2 点の直線は両端をつかんで伸ばす
  else if (['ink', 'text', 'note', 'area'].includes(a.type)) scaleHandle(p, layer, b, () => { const x = p.anns.find(q => q.id === S.sel?.aid); return x ? [x] : []; });
  selMenu(p, layer, [a], b, {
    get(){ const x = S.sel && p.anns.find(q => q.id === S.sel.aid); return x ? [x] : []; },
    del(){ p.anns = p.anns.filter(x => x.id !== S.sel.aid); S.sel = null; },
    dup(cur){ const c = JSON.parse(JSON.stringify(cur[0])); c.id = nid(); if (c.type === 'edittext'){ c.type = 'text'; delete c.ox0; } moveAnn(c, 12, 12); p.anns.push(c); S.sel = {pid:p.id, aid:c.id}; },
    count: 1,
  });
}
// 投げ縄で選んだものを Delete で消す（本体の Delete はページ削除になるので先に処理）
document.addEventListener('keydown', e => {
  if (!L.pid || e.target.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  const k = e.key.toLowerCase();
  if (k === 'delete' || k === 'backspace'){
    e.preventDefault(); e.stopPropagation();
    const p = pageById(L.pid); if (!p) return;
    pushUndo(); p.anns = p.anns.filter(a => !L.ids.includes(a.id)); L.pid = null; L.ids = [];
    renderLayer(p); renderThumbBadge(p); updateButtons();
  } else if (k === 'escape'){ e.preventDefault(); e.stopPropagation(); clearLasso(); }
}, true);
// 元に戻す・やり直しで選択が消えたものを外す
['undo', 'redo'].forEach(fn => { const f = window[fn]; window[fn] = function(){ L.pid = null; L.ids = []; return f(); }; });

// ===== ペンバー（色・太さ・消しゴムの種類・ペンだけで書く） =====
const PB_COLORS = {ink:['#1a1a1a', '#0033cc', '#e00000', '#0a8a3a', '#ff8c00'], hlpen:['#ffe600', '#ff7eb6', '#6fd3ff', '#9cf06b', '#ffb347'], tape:['#7fb2e5', '#f4a6c0', '#ffd45e', '#93d3a2', '#b0b0b0']};
const PB_WIDTH = {ink:[1, 2, 3.5], hlpen:[6, 10, 16], tape:[8, 14, 22]};
const ER_SIZE = [[6, '小'], [12, '中'], [24, '大']];
const bar = document.createElement('div'); bar.id = 'penBar'; ($('#toolbar') || document.body).appendChild(bar);
const lyPop = document.createElement('div'); lyPop.id = 'lyPop'; lyPop.hidden = true; document.body.appendChild(lyPop);
// v1.0.63：上の帯の 2 段目に固定（データを開いている間はいつも出し、道具を変えても図面がずれない）
// パレットはつまみ（⠿）をドラッグで動かせる。位置は端末に残し、つまみのダブルクリック（ダブルタップ）で元の位置へ
let barPos = ls('barPos', null);
function clampBar(){
  if (!barPos) return;
  const r = bar.getBoundingClientRect(), W = innerWidth, H = innerHeight;
  barPos.x = Math.min(Math.max(0, barPos.x), Math.max(0, W - Math.min(r.width || 200, W)));
  barPos.y = Math.min(Math.max(0, barPos.y), Math.max(0, H - 40));
  bar.style.left = barPos.x + 'px'; bar.style.top = barPos.y + 'px';
}
function placeBar(){
  if (bar.parentNode && bar.parentNode.id === 'toolbar'){ bar.style.left = bar.style.top = ''; bar.classList.remove('moved'); return; }
  if (!bar.querySelector('.nb-grip')) bar.insertAdjacentHTML('afterbegin', '<span class="nb-grip" title="ドラッグで移動（ダブルクリックで元の位置）">⠿</span>');
  bar.classList.toggle('moved', !!barPos);
  if (barPos){ clampBar(); return; }
  bar.style.left = ''; bar.style.top = ($('#toolbar').getBoundingClientRect().bottom + 8) + 'px';
}
bar.addEventListener('pointerdown', e => {
  const g = e.target.closest('.nb-grip'); if (!g) return;
  e.preventDefault(); e.stopPropagation();
  const r = bar.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
  barPos = {x:r.left, y:r.top}; bar.classList.add('moved', 'dragging'); clampBar();
  g.setPointerCapture(e.pointerId);
  const mv = ev => { barPos.x = ev.clientX - dx; barPos.y = ev.clientY - dy; clampBar(); };
  const up = () => { g.removeEventListener('pointermove', mv); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up); bar.classList.remove('dragging'); lsSet('barPos', barPos); };
  g.addEventListener('pointermove', mv); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
});
bar.addEventListener('dblclick', e => { if (!e.target.closest('.nb-grip')) return; barPos = null; lsSet('barPos', null); placeBar(); });
// お気に入りのペン（GoodNotes の「お気に入り」。押すとその道具・色・太さに切り替わる、長押しで外す。v1.0.68）
let FAVS = ls('favs', []);
const favKey = f => [f.t, String(f.color).toLowerCase(), +f.width, f.dash || 'solid'].join('|');
const curFav = () => { const t = S.tool, st = S.styles[t]; return {t, color:st.color, width:+st.width, ...(t === 'ink' && st.dash && st.dash !== 'solid' ? {dash:st.dash} : {})}; };
function favHTML(){
  const cur = ['ink', 'hlpen', 'tape'].includes(S.tool) ? favKey(curFav()) : '';
  const ico = f => { const sz = Math.max(5, Math.min(14, (f.t === 'ink' ? f.width * 2.4 : f.width * 0.7))); return f.t === 'ink' ? `<i style="width:${sz}px;height:${sz}px;background:${f.color};border-radius:50%"></i>` : `<i style="width:16px;height:${Math.max(5, sz * 0.8)}px;background:${f.color};opacity:${f.t === 'hlpen' ? .6 : 1};border-radius:2px"></i>`; };
  const nm = {ink:'ペン', hlpen:'蛍光ペン', tape:'テープ'};
  return FAVS.map((f, i) => `<button class="nb-fav${favKey(f) === cur ? ' on' : ''}" data-fav="${i}" title="お気に入り：${nm[f.t]} ${f.width}pt（長押しで外す）">${ico(f)}</button>`).join('')
    + (cur ? `<button class="nb-fav nb-favadd" data-favadd title="今のペンをお気に入りに入れる">☆</button>` : '');
}
const viewBtn = () => `<span class="nb-sep"></span><button class="nb-tx nb-viewbtn${NB.view ? ' on' : ''}" data-view title="オン：書き込み・選択をせず見るだけ（ペンでもスクロール）">閲覧</button><button class="nb-tx${NB.viewDef ? ' on' : ''}" data-viewdef title="オン：資料を開くたびに閲覧モードから始める（書くときは「閲覧」を押して戻す）">開いたら閲覧</button>`;
function renderPenBar(){
  const t = S.tool, sh = shapeTarget();
  if (NB.view){ bar.innerHTML = '<span class="nb-hint">閲覧モード：書き込みできません（テープはタップで開閉）</span>' + viewBtn(); placeBar(); bar.classList.add('show'); return; }
  if (!DRAW.has(t) && !sh){
    bar.innerHTML = '<span class="nb-hint">' + (t === 'select' ? '選択：書いた線や図形を選ぶと、ここで色・太さを直せます' : '') + '</span>' + (FAVS.length ? '<span class="nb-sep"></span>' + favHTML() : '') + viewBtn();
    bar.classList.add('show'); return;
  }
  const sep = '<span class="nb-sep"></span>';
  let h = '';
  if (sh){ bar.innerHTML = shapeBarHTML(sh, sep); placeBar(); bar.classList.add('show'); return; }
  if (FAVS.length || ['ink', 'hlpen', 'tape'].includes(t)) h += favHTML() + sep;
  if (t === 'ink' || t === 'hlpen' || t === 'tape'){
    const st = S.styles[t];
    h += PB_COLORS[t].map(c => `<button class="nb-sw${st.color.toLowerCase() === c ? ' on' : ''}" data-c="${c}" style="background:${c}" title="${c}"></button>`).join('');
    h += `<input type="color" class="nb-cc" value="${st.color}" title="ほかの色">` + sep;
    if (t === 'ink') h += `<select class="nb-dsel" title="線の種類">${DASH_NAMES.map(([k, l]) => `<option value="${k}"${(st.dash || 'solid') === k ? ' selected' : ''}>${l}</option>`).join('')}</select>` + sep;
    h += PB_WIDTH[t].map((w, i) => `<button class="nb-wd${+st.width === w ? ' on' : ''}" data-w="${w}" title="太さ ${w}pt"><i style="width:${[4, 7, 11][i] + (t === 'hlpen' ? 4 : 0)}px;height:${[4, 7, 11][i] + (t === 'hlpen' ? 4 : 0)}px;background:${st.color}"></i></button>`).join('');
    if (t !== 'tape') h += sep + `<button class="nb-tx${st.snap ? ' on' : ''}" data-snap title="オン：書き終わりでペンを少し止めると直線になる（Shift を押しながらでも直線）">直線</button><button class="nb-tx${S.angleLock ? ' on' : ''}" data-alock title="オン：直線を水平・鉛直・45° にそろえる（書き終わりで止めるか Shift で直線）">角度ロック</button>`;
    if (t === 'ink') h += `<button class="nb-tx${st.spd ? ' on' : ''}" data-spd title="オン：マウスや指で書くとき、速く書くと細く、ゆっくり書くと太くなる（Apple Pencil は筆圧で変わるので関係なし）">速さで強弱</button>`;
    if (t === 'ink') h += `<button class="nb-tx${st.dj ? ' on' : ''}" data-dj title="オン：書いた線のふちが細かく波打つときに、1 画素未満のぶれだけを取る（点を動かすのは 0.4 画素まで・角はそのまま）。オフ：書いた点をそのまま通る">ぶれ取り</button>`;
    if (t === 'ink') h += `<button class="nb-tx${st.shape ? ' on' : ''}" data-shape title="オン：書き終わりでペンを少し止めると、直線・円・楕円・三角・四角に整える">図形</button>`;
    if (t === 'tape') h += sep + '<span class="nb-hint">タップで隠す・見せる</span><button class="nb-tx" data-tapeall="1" title="このページのテープを全部隠す">全部隠す</button><button class="nb-tx" data-tapeall="0" title="このページのテープを全部見せる">全部見せる</button>';
    if (t === 'hlpen') h += sep + `<button class="nb-tx${st.stack ? ' on' : ''}" data-stack title="オン：重なった所が濃くなる　オフ：重なっても同じ濃さ">重ね塗り</button>`;
  } else if (t === 'eraser'){
    const st = S.styles.eraser;
    h += `<button class="nb-tx${st.mode !== 'part' ? ' on' : ''}" data-em="stroke" title="触れた線を1本まるごと消す">線ごと</button><button class="nb-tx${st.mode === 'part' ? ' on' : ''}" data-em="part" title="なぞった所だけ消す">部分</button>` + sep;
    h += ER_SIZE.map(([r, l]) => `<button class="nb-tx${st.r === r ? ' on' : ''}" data-er="${r}">${l}</button>`).join('');
    h += sep + `<button class="nb-tx${st.hlOnly ? ' on' : ''}" data-ehl title="オン：蛍光ペンだけ消す（ペンの線は残す）">蛍光ペンだけ</button><button class="nb-tx${st.back ? ' on' : ''}" data-eback title="オン：消し終わったら前のペンに戻る">消したら戻る</button>`;
  } else if (t === 'lasso'){
    h += `<button class="nb-tx${S.styles.lasso.rect ? '' : ' on'}" data-lrect="0" title="自由な形で囲む">自由</button><button class="nb-tx${S.styles.lasso.rect ? ' on' : ''}" data-lrect="1" title="ドラッグした四角で囲む">四角</button>` + sep + '<span class="nb-hint">囲んで選択 → 中をドラッグで移動</span>';
  }
  const lys = layerList();
  if (lys.length > 1) h += sep + `<select class="nb-lsel" title="書くレイヤー">${lys.map(n => `<option value="${esc(n)}"${n === (S.layer || '') ? ' selected' : ''}>${esc(layerLabel(n))}</option>`).join('')}</select>`;
  h += sep + `<button class="nb-tx${lyPop.hidden ? '' : ' on'}" data-lypop title="レイヤー：書き込みを分けて、表示・非表示を切り替える">レイヤー${lys.length > 1 ? ' ' + lys.length : ''}</button>`;
  // 「ペンだけで書く」ボタンは外した（Apple Pencil を使うと自動でオン）
  bar.innerHTML = h + viewBtn(); placeBar(); bar.classList.add('show');
}
bar.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b._long){ b._long = false; return; }
  if ('lypop' in b.dataset){ lyPopToggle(b); b.classList.toggle('on', !lyPop.hidden); return; }
  if ('viewdef' in b.dataset){ NB.viewDef = !NB.viewDef; lsSet('viewDef', NB.viewDef); if (NB.viewDef && !NB.view) setView(true); else renderPenBar(); toast(NB.viewDef ? '開いたら閲覧：オン（資料を開くたびに閲覧モードから始める）' : '開いたら閲覧：オフ', 2200); return; }
  if ('view' in b.dataset){ setView(!NB.view); toast(NB.view ? '閲覧モード：書き込みできません（もう一度押すと戻ります）' : '閲覧モードを終えました', 2000); return; }
  if (b.dataset.fav){ const f = FAVS[+b.dataset.fav]; if (!f) return; if (S.tool !== f.t) setTool(f.t); Object.assign(S.styles[f.t], {color:f.color, width:f.width}); if (f.t === 'ink') S.styles.ink.dash = f.dash || 'solid'; saveStyles(); renderPenBar(); renderProps(); return; }
  if ('favadd' in b.dataset){ const f = curFav(); if (!FAVS.some(x => favKey(x) === favKey(f))){ FAVS.push(f); if (FAVS.length > 10) FAVS.shift(); lsSet('favs', FAVS); toast('お気に入りに入れました（長押しで外す）', 1500); } renderPenBar(); return; }
  if (b.dataset.tapeall){ const p = pageById(S.cur) || S.pages[0]; if (!p) return; const hide = b.dataset.tapeall === '1'; let n = 0; for (const a of p.anns) if (a.tape){ if (hide) delete a.open; else a.open = true; n++; } if (n){ S.dirty = true; renderLayer(p); } toast(n ? (hide ? 'テープを全部隠しました' : 'テープを全部見せました') : 'このページにテープはありません', 1500); return; }
  if (b.dataset.sc){ shSet(o => { o.color = b.dataset.sc; }); return; }
  if (b.dataset.sw){ shSet(o => { o.width = +b.dataset.sw; }); return; }
  if ('tbg' in b.dataset){ const v = b.dataset.tbg; shSet(o => { if (v) o.bg = v; else { delete o.bg; delete o.bga; } }); return; }
  if (b.dataset.ts){ const n = +b.dataset.ts; shSet(o => { o.size = n; }); return; }
  if ('sf' in b.dataset){ shSet(o => { o.fill = b.dataset.sf; }); return; }
  const t = S.tool, st = S.styles[t];
  if (b.dataset.c){ st.color = b.dataset.c; }
  else if (b.dataset.w){ st.width = +b.dataset.w; }
  else if (b.dataset.em){ st.mode = b.dataset.em; }
  else if (b.dataset.er){ st.r = +b.dataset.er; }
  else if ('spd' in b.dataset){ st.spd = !st.spd; if (!st.spd) delete st.spd; toast(st.spd ? '速さで強弱：オン（マウス・指で速く書くと細く、ゆっくりだと太く）' : '速さで強弱：オフ（太さ一定）', 2200); }
  else if ('dj' in b.dataset){ st.dj = !st.dj; if (!st.dj) delete st.dj; toast(st.dj ? 'ぶれ取り：オン（1 画素未満のぶれだけを取る。角はそのまま）' : 'ぶれ取り：オフ（書いた点をそのまま通る）', 2200); }
  else if ('shape' in b.dataset){ st.shape = !st.shape; if (!st.shape) delete st.shape; toast(st.shape ? '図形：オン（書き終わりで止めると直線・円・四角などに整える）' : '図形：オフ', 2000); }
  else if ('scrib' in b.dataset){ st.scrib = !st.scrib; if (!st.scrib) delete st.scrib; toast(st.scrib ? 'ぐしゃ消し：オン（線の上をぐしゃぐしゃ書くと消える）' : 'ぐしゃ消し：オフ', 2000); }
  else if ('ehl' in b.dataset){ st.hlOnly = !st.hlOnly; if (!st.hlOnly) delete st.hlOnly; }
  else if ('eback' in b.dataset){ st.back = !st.back; if (!st.back) delete st.back; }
  else if ('stack' in b.dataset){ st.stack = !st.stack; if (!st.stack) delete st.stack; }
  else if (b.dataset.lrect){ S.styles.lasso.rect = b.dataset.lrect === '1'; if (!S.styles.lasso.rect) delete S.styles.lasso.rect; lsSet('lasso', S.styles.lasso); renderPenBar(); return; }
  else if ('alock' in b.dataset){ setAngleLock(!S.angleLock); toast(S.angleLock ? '角度ロック：オン（止めるか Shift で、水平・鉛直・45° の直線）' : '角度ロック：オフ'); }
  else if ('snap' in b.dataset){ st.snap = !st.snap; if (!st.snap) delete st.snap; toast(st.snap ? '直線：オン（書き終わりで止めると直線）' : '直線：オフ（書いたとおりの線）'); }
  else if ('pencil' in b.dataset){ setPencilOnly(!NB.pencilOnly); toast(NB.pencilOnly ? 'ペンで書き、指はスクロール・拡大' : '指でも書けます（2本指で拡大・移動）'); return; }
  saveStyles(); renderPenBar(); renderProps();
});
// お気に入りの長押しで外す（iPad でも効くよう pointer で見る）
bar.addEventListener('pointerdown', e => {
  const b = e.target.closest('[data-fav]'); if (!b) return;
  const tm = setTimeout(() => { const i = +b.dataset.fav; b._long = true; if (confirm('このお気に入りを外しますか？')){ FAVS.splice(i, 1); lsSet('favs', FAVS); renderPenBar(); } }, 650);
  const off = () => { clearTimeout(tm); removeEventListener('pointerup', off, true); removeEventListener('pointercancel', off, true); };
  addEventListener('pointerup', off, true); addEventListener('pointercancel', off, true);
});
bar.addEventListener('pointerdown', e => { if (e.target.closest('[data-ts],[data-sc],[data-tbg]') && document.activeElement?.isContentEditable) e.preventDefault(); });
bar.addEventListener('contextmenu', e => { if (e.target.closest('[data-fav]')) e.preventDefault(); });
bar.addEventListener('input', e => { if (e.target.classList.contains('nb-cc')){ S.styles[S.tool].color = e.target.value; saveStyles(); renderProps(); } });
bar.addEventListener('change', e => { if (e.target.classList.contains('nb-lsel')) setLayer(e.target.value); });
bar.addEventListener('change', e => { if (e.target.classList.contains('nb-cc')) renderPenBar(); if (e.target.classList.contains('nb-dsel')){ S.styles.ink.dash = e.target.value; saveStyles(); renderProps(); } });
addEventListener('resize', placeBar);
// プロパティ欄で色・太さを変えたときもペンバーに反映
$('#props').addEventListener('input', () => {
  if (DRAW.has(S.tool) && !S.sel) saveStyles();
  else if (SHAPES.has(S.tool) && !S.sel) saveShapes();
  else if ((S.tool === 'text' || S.tool === 'callout') && !S.sel) saveTexts();
  if (DRAW.has(S.tool) || shapeTarget()){ clearTimeout(bar._t); bar._t = setTimeout(renderPenBar, 150); }
});

// ===== 図形（四角・楕円・線・矢印・雲マーク）：色・線の太さ・線の種類・塗りつぶし =====
// 図形の道具を選んだとき（これから描く図形）と、描いた図形を選んだとき（その図形を直す）にペンバーへ出す
const SH_COLORS = ['#1a1a1a', '#e00000', '#0033cc', '#0a8a3a', '#ff8c00'];
const SH_FILLS = ['#ffffff', '#fff59d', '#ffd6d6', '#d6e8ff', '#d9f5d0', '#1a1a1a'];
const SH_WIDTH = [1, 2, 4, 8];
const SH_NAME = {rect:'四角', ellipse:'楕円', line:'線', arrow:'矢印', cloud:'雲'};
function shapeTarget(){
  if (S.sel){
    const p = pageById(S.sel.pid), a = p?.anns.find(x => x.id === S.sel.aid);
    if (a && (SHAPES.has(a.type) || TEXTK.has(a.type))) return {o:a, kind:a.type, p};
    if (a) return null;
  }
  if ((S.tool === 'text' || S.tool === 'callout') && S.styles[S.tool]) return {o:S.styles[S.tool], kind:S.tool, p:null};
  return SHAPES.has(S.tool) ? {o:S.styles[S.tool], kind:S.tool, p:null} : null;
}
const TX_SIZES = [8, 10.5, 14, 20, 28];
const TX_BGS = ['#ffffff', '#fff59d', '#ffd6d6', '#d6e8ff', '#d9f5d0', '#1a1a1a'];
const TX_BGA = [1, 0.75, 0.5, 0.25];
const TX_NAME = {text:'文字', edittext:'書き換えた文字', callout:'引出線付きの文字'};
function textBarHTML(sh, sep){
  const o = sh.o, z = +o.size || 10.5, c = (o.color || '#000000').toLowerCase();
  let h = `<span class="nb-hint">${sh.p ? '選択中の' : ''}${TX_NAME[sh.kind]}</span>` + sep;
  h += SH_COLORS.map(v => `<button class="nb-sw${c === v ? ' on' : ''}" data-sc="${v}" style="background:${v}" title="文字の色 ${v}"></button>`).join('');
  h += `<input type="color" class="nb-scc" value="${o.color || '#000000'}" title="文字の色（ほかの色）">` + sep;
  h += TX_SIZES.map((v, i) => `<button class="nb-tx nb-ts${z === v ? ' on' : ''}" data-ts="${v}" title="文字の大きさ ${v}pt" style="font-size:${[10, 12, 14, 16, 18][i]}px;min-width:30px">A</button>`).join('');
  h += `<label class="nb-num" title="文字の大きさ（pt）"><input type="number" class="nb-tsn" min="4" max="300" step="0.5" value="${z}">pt</label>`;
  if (sh.kind === 'text'){   // 背景色と背景だけの透過（v1.0.89）
    const bg = (o.bg || '').toLowerCase(), ba = o.bga == null ? 1 : +o.bga;
    h += sep + '<span class="nb-hint">背景</span>' + `<button class="nb-sw nb-nofill${bg ? '' : ' on'}" data-tbg="" title="背景なし"></button>`;
    h += TX_BGS.map(v => `<button class="nb-sw sm${bg === v ? ' on' : ''}" data-tbg="${v}" style="background:${v}" title="背景 ${v}"></button>`).join('');
    h += `<input type="color" class="nb-tbgc" value="${o.bg || '#ffffff'}" title="背景（ほかの色）">`;
    h += `<select class="nb-tbga" title="背景の濃さ（文字は透けない）"${bg ? '' : ' disabled'}>${TX_BGA.map(v => `<option value="${v}"${Math.abs(ba - v) < 0.01 ? ' selected' : ''}>${Math.round(v * 100)}%</option>`).join('')}${TX_BGA.some(v => Math.abs(ba - v) < 0.01) ? '' : `<option value="${ba}" selected>${Math.round(ba * 100)}%</option>`}</select>`;
  }
  if (!sh.p) h += sep + '<span class="nb-hint">これから書く文字に使う。書いた文字は選ぶと直せる</span>';
  return h;
}
function shapeBarHTML(sh, sep){
  if (TEXTK.has(sh.kind)) return textBarHTML(sh, sep);
  const o = sh.o, w = +o.width || 1;
  let h = `<span class="nb-hint">${sh.p ? '選択中の' : ''}${SH_NAME[sh.kind]}</span>` + sep;
  h += SH_COLORS.map(c => `<button class="nb-sw${(o.color || '').toLowerCase() === c ? ' on' : ''}" data-sc="${c}" style="background:${c}" title="線の色 ${c}"></button>`).join('');
  h += `<input type="color" class="nb-scc" value="${o.color || '#000000'}" title="線の色（ほかの色）">` + sep;
  h += SH_WIDTH.map(v => `<button class="nb-wd${w === v ? ' on' : ''}" data-sw="${v}" title="線の太さ ${v}pt"><i class="ln" style="height:${Math.min(v, 8) * 0.9 + 1}px;background:${o.color}"></i></button>`).join('');
  h += `<label class="nb-num" title="線の太さ（pt）"><input type="number" class="nb-swn" min="0.25" max="30" step="0.25" value="${w}">pt</label>`;
  if (['rect', 'ellipse', 'line', 'arrow'].includes(sh.kind)) h += sep + `<select class="nb-sdsel" title="線の種類">${DASH_NAMES.map(([k, l]) => `<option value="${k}"${(o.dash || 'solid') === k ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
  if (FILLABLE.has(sh.kind)){
    const f = (o.fill || '').toLowerCase();
    h += sep + '<span class="nb-hint">塗り</span>' + `<button class="nb-sw nb-nofill${f ? '' : ' on'}" data-sf="" title="塗りつぶしなし"></button>`;
    h += SH_FILLS.map(c => `<button class="nb-sw sm${f === c ? ' on' : ''}" data-sf="${c}" style="background:${c}" title="塗りつぶし ${c}"></button>`).join('');
    h += `<input type="color" class="nb-sfc" value="${o.fill || '#ffffff'}" title="塗りつぶし（ほかの色）">`;
  }
  return h;
}
function saveTexts(){ const o = {}; for (const k of ['text', 'callout']){ const st = S.styles[k]; if (st) o[k] = {color:st.color, size:st.size, ...(k === 'text' ? {bg:st.bg || '', bga:st.bga == null ? 1 : st.bga} : {})}; } lsSet('texts', o); }
function saveShapes(){ const o = {}; for (const k of SHAPES){ const st = S.styles[k]; if (st) o[k] = {color:st.color, width:st.width, ...('dash' in st ? {dash:st.dash} : {}), ...('fill' in st ? {fill:st.fill} : {})}; } lsSet('shapes', o); }
// 図形を直す（選択中の図形なら元に戻せるように、色の連続入力は最初の 1 回だけ記録）
let shPushed = false;
function shSet(fn, live){
  const sh = shapeTarget(); if (!sh) return;
  if (sh.p){ if (!shPushed) pushUndo(); shPushed = !!live; }
  // 文字を入力している途中なら、入力を続けられるようにその場で見た目だけ直す
  const ed = document.activeElement?.isContentEditable && sh.p ? document.activeElement : null;
  fn(sh.o);
  if (sh.p && sh.kind === 'callout' && typeof fitStamp === 'function'){ fitStamp(sh.o); sh.o.w = Math.max(sh.o.w, sh.o.size*3); }
  if (ed && TEXTK.has(sh.kind)){ ed.style.color = sh.o.color; ed.style.fontSize = sh.o.size * S.zoom + 'px'; ed.style.background = txtBg(sh.o); S.dirty = true; if (!live) renderPenBar(); return; }
  if (sh.p){ renderLayer(sh.p); renderThumbBadge(sh.p); } else if (TEXTK.has(sh.kind)) saveTexts(); else saveShapes();
  if (!live) renderPenBar();
  renderProps();
}
bar.addEventListener('input', e => {
  const c = e.target.classList;
  if (c.contains('nb-scc')) shSet(o => { o.color = e.target.value; }, true);
  else if (c.contains('nb-tbgc')) shSet(o => { o.bg = e.target.value; }, true);
  else if (c.contains('nb-sfc')) shSet(o => { o.fill = e.target.value; }, true);
});
bar.addEventListener('change', e => {
  const c = e.target.classList, v = e.target.value;
  if (c.contains('nb-scc')) shSet(o => { o.color = v; });
  else if (c.contains('nb-sfc')) shSet(o => { o.fill = v; });
  else if (c.contains('nb-sdsel')) shSet(o => { o.dash = v; });
  else if (c.contains('nb-tbgc')) shSet(o => { o.bg = v; });
  else if (c.contains('nb-tbga')) shSet(o => { o.bga = +v; });
  else if (c.contains('nb-tsn')){ const n = Math.min(300, Math.max(4, +v || 10.5)); shSet(o => { o.size = n; }); }
  else if (c.contains('nb-swn')){ const n = Math.min(30, Math.max(0.25, +v || 1)); shSet(o => { o.width = n; }); }
});
// 図形を選んだ・選択を外したときもペンバーを出し直す
const _renderPropsSh = window.renderProps;
window.renderProps = function(){ const r = _renderPropsSh.apply(this, arguments); if (!bar.contains(document.activeElement)) renderPenBar(); return r; };

// ===== レイヤー：書き込みを分けて、表示・非表示を切り替える =====
// 書き込みごとに a.layer（名前、'' は「レイヤー 1」）。名前は書き込みと一緒に保存・共有され、表示・非表示はこの端末だけ。
// 隠したレイヤーは画面にも保存する PDF にも出ない。並びは「レイヤー 1」→名前順で、後ろほど上に描く。
const LY0 = 'レイヤー 1';
const layerLabel = n => n || LY0;
const hiddenAnn = a => S.hideLayers.has(a.layer || '') || !!(a.by && S.hideBy.has(a.by));
function layerCounts(){ const m = new Map(); for (const p of S.pages) for (const a of p.anns){ const k = a.layer || ''; m.set(k, (m.get(k) || 0) + 1); } return m; }
function layerList(){
  const set = new Set(['', ...layerCounts().keys(), ...S.layerExtra, S.layer || '']);
  return [...set].sort((x, y) => (x === '' ? -1 : y === '' ? 1 : x.localeCompare(y, 'ja', {numeric:true})));
}
window.layerList = layerList;
let lyIdx = null, lyIdxAt = 0;
// 並びはレイヤーが増えたとき・名前を変えたとき（reLayer）だけ作り直す（前は 0.5 秒ごとに全ページの書き込みを数え直し、5000 本のページの描き直しで数 ms かかっていた。v1.0.96）
window.layerIndex = n => { let i = lyIdx ? lyIdx.get(n || '') : undefined; if (i === undefined){ lyIdx = new Map(layerList().map((k, j) => [k, j])); lyIdxAt = performance.now(); i = lyIdx.get(n || ''); } return i ?? 0; };
const reLayer = () => { lyIdx = null; window.LYGEN = (window.LYGEN || 0) + 1; S.pages.forEach(pp => renderLayer(pp)); renderProps(); renderPenBar(); };
function setLayer(n){ S.layer = n || ''; S.hideLayers.delete(S.layer); reLayer(); }
function addLayer(){
  const have = new Set(layerList()); let k = 2; while (have.has('レイヤー ' + k)) k++;
  const n = (prompt('新しいレイヤーの名前', 'レイヤー ' + k) || '').trim(); if (!n) return;
  if (n === LY0 || have.has(n)){ toast('同じ名前のレイヤーがあります'); return; }
  S.layerExtra.push(n); setLayer(n);
}
function renameLayer(o){
  const n = (prompt('レイヤーの名前', o) || '').trim(); if (!n || n === o) return;
  if (n === LY0 || layerList().includes(n)){ toast('同じ名前のレイヤーがあります'); return; }
  pushUndo();
  for (const p of S.pages) for (const a of p.anns) if ((a.layer || '') === o) a.layer = n;
  S.layerExtra = S.layerExtra.map(x => x === o ? n : x);
  if (S.hideLayers.delete(o)) S.hideLayers.add(n);
  if (S.layer === o) S.layer = n;
  updateButtons(); reLayer();
}
function deleteLayer(o){
  const c = layerCounts().get(o) || 0;
  if (c && !confirm(`「${o}」の書き込み ${c} 個も消します。よろしいですか？`)) return;
  if (c){ pushUndo(); for (const p of S.pages) p.anns = p.anns.filter(a => (a.layer || '') !== o); S.pages.forEach(p => renderThumbBadge(p)); }
  S.layerExtra = S.layerExtra.filter(x => x !== o); S.hideLayers.delete(o);
  if (S.layer === o) S.layer = '';
  if (S.sel && !pageById(S.sel.pid)?.anns.some(a => a.id === S.sel.aid)) S.sel = null;
  L.ids = []; L.pid = null;
  updateButtons(); reLayer();
}
function layerPanel(){
  if (!S.pages.length) return '';
  const cnt = layerCounts(), cur = S.layer || '';
  return `<div class="props-layer"><h3 style="margin-top:14px">レイヤー</h3>` + layerList().map(n => `<div class="ly-row${n === cur ? ' cur' : ''}" data-ly="${esc(n)}">
      <input type="checkbox" data-lyvis title="${n === cur ? '書いているレイヤーは隠せません' : '表示する'}" ${S.hideLayers.has(n) ? '' : 'checked'} ${n === cur ? 'disabled' : ''}>
      <button class="ly-name" data-lycur title="このレイヤーに書く">${n === cur ? '✎ ' : ''}${esc(layerLabel(n))}<small>${cnt.get(n) || 0}</small></button>
      ${n ? `<button class="ly-b" data-lyren title="名前を変える">名前</button><button class="ly-b" data-lydel title="レイヤーを消す">×</button>` : ''}</div>`).join('') +
    `<button class="tb ly-add" data-lyadd>＋ レイヤーを追加</button>
    <div class="hint" style="margin-top:4px">✎ のレイヤーに書きます。チェックを外したレイヤーは隠れ、保存する PDF にも入りません。選んだものはメニューでレイヤーを移せます。</div></div>`;
}
const _renderProps = window.renderProps;
window.renderProps = function(){
  _renderProps.apply(this, arguments);
  lyPopRender();
  const box = $('#props'), html = layerPanel(); if (!html) return;
  const hint = [...box.children].reverse().find(el => el.classList && el.classList.contains('hint') && el.querySelector('kbd'));
  if (hint) hint.insertAdjacentHTML('beforebegin', html); else box.insertAdjacentHTML('beforeend', html);
};
// 道具欄の「レイヤー」から開く小さな欄（v1.0.88：右の欄を閉じていてもレイヤーを使える）
function lyPopRender(){ if (lyPop.hidden) return; const h = layerPanel(); if (!h){ lyPop.hidden = true; return; } lyPop.innerHTML = '<button class="ly-close" data-lyclose title="閉じる">×</button>' + h; }
function lyPopToggle(btn){
  if (!lyPop.hidden){ lyPop.hidden = true; return; }
  lyPop.hidden = false; lyPopRender(); if (lyPop.hidden) return;
  const r = (btn || bar).getBoundingClientRect();
  lyPop.style.left = Math.max(8, Math.min(innerWidth - 290, r.left)) + 'px'; lyPop.style.top = (r.bottom + 6) + 'px';
}
lyPop.addEventListener('pointerdown', e => e.stopPropagation());
lyPop.addEventListener('click', e => { if (e.target.closest('[data-lyclose]')) lyPop.hidden = true; });
addEventListener('margin:home', () => { lyPop.hidden = true; });
for (const box of [$('#props'), lyPop]) box.addEventListener('click', e => {
  if (e.target.closest('[data-lyadd]')) return addLayer();
  const row = e.target.closest('.ly-row'); if (!row) return;
  const n = row.dataset.ly;
  if (e.target.closest('[data-lycur]')) setLayer(n);
  else if (e.target.closest('[data-lyren]')) renameLayer(n);
  else if (e.target.closest('[data-lydel]')) deleteLayer(n);
});
for (const box of [$('#props'), lyPop]) box.addEventListener('change', e => {
  if (!e.target.matches('[data-lyvis]')) return;
  const n = e.target.closest('.ly-row').dataset.ly;
  e.target.checked ? S.hideLayers.delete(n) : S.hideLayers.add(n);
  if (L.pid) clearLasso();
  if (S.sel && S.hideLayers.has(n)){ const sa = pageById(S.sel.pid)?.anns.find(a => a.id === S.sel.aid); if (sa && (sa.layer || '') === n) S.sel = null; }
  reLayer();
});
const resetLayers = () => { S.layer = ''; S.hideLayers.clear(); S.layerExtra = []; lyIdx = null; };
addEventListener('margin:docopen', () => { resetLayers(); renderProps(); renderPenBar(); });
addEventListener('margin:home', resetLayers);

// ===== 左右のパネルを隠す（iPad で紙を広く） =====
const app = $('#app');
const setCompact = on => { app.classList.toggle('compact', on); lsSet('compact', on); $('#bPanels')?.classList.toggle('on', !on); setTimeout(placeBar, 0); };
setCompact(ls('compact', COARSE && innerWidth < 1400));
// 左の欄・右の欄を 1 つずつ閉じる（問い合わせ 行20）。「パネル」ボタンは今までどおりで、片方だけ閉じているときは両方を出す
const setOneOff = (side, props) => {
  app.classList.toggle('no-side', side); app.classList.toggle('no-props', props);
  lsSet('noSide', side); lsSet('noProps', props); setTimeout(placeBar, 0);
};
setOneOff(ls('noSide', false), ls('noProps', false));
const isFitW = () => S.pages.length && Math.abs(S.zoom - ((viewer.clientWidth - 60) / vis(pageById(S.cur) || S.pages[0])[0])) < 0.02;
$('#bPanels') && ($('#bPanels').onclick = () => {
  const keepFit = isFitW();
  if (!app.classList.contains('compact') && (app.classList.contains('no-side') || app.classList.contains('no-props'))) setOneOff(false, false);
  else { setOneOff(false, false); setCompact(!app.classList.contains('compact')); }
  if (keepFit) fitWidth();
});
const panelX = (id, title, off) => {
  const b = document.createElement('button'); b.type = 'button'; b.id = id; b.className = 'pnl-x'; b.title = title; b.textContent = '×';
  b.onclick = e => { e.stopPropagation(); const keepFit = isFitW(); off(); if (keepFit) fitWidth(); };
  return b;
};
$('#sideTabs')?.appendChild(panelX('side-x', '左の欄を閉じる（メニューの「パネル」でまた出せます）', () => setOneOff(true, app.classList.contains('no-props'))));
const propsX = panelX('props-x', '右の欄を閉じる（メニューの「パネル」でまた出せます）', () => setOneOff(app.classList.contains('no-side'), true));
const _renderPropsX = window.renderProps;
window.renderProps = function(){ const r = _renderPropsX.apply(this, arguments); const box = $('#props'); if (box && box.firstChild !== propsX) box.prepend(propsX); return r; };
$('#props')?.prepend(propsX);
// 色の欄が色見本にならない端末（色の選択に対応していないブラウザ）では、#0033cc の文字が欄からはみ出して切れていた。文字が入る幅にする
{ const ci = document.createElement('input'); ci.type = 'color'; if (ci.type !== 'color') document.documentElement.classList.add('no-colorpick'); }

// ===== ノートページ =====
S.paper = ls('paper', 'grid');
const paperOpts = sel => PAPERS.map(([k, l]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${l}</option>`).join('');
const addEl = document.createElement('div'); addEl.id = 'nbAddPage'; addEl.style.display = 'none';
addEl.innerHTML = `<button class="tb" id="nbAddBtn">＋ ページを追加</button><select id="nbAddPaper" title="追加するページの紙">${paperOpts(S.paper)}</select>`;
viewer.appendChild(addEl);
$('#nbAddPaper').onchange = e => { S.paper = e.target.value; lsSet('paper', S.paper); };
$('#nbAddBtn').onclick = () => {
  const last = S.pages[S.pages.length - 1]; const [w, h] = last ? vis(last) : [595.28, 841.89];
  pushUndo();
  const p = {id:nid(), src:'blank', index:0, bw:w, bh:h, rot:0, anns:[], name:'ノート', paper:S.paper};
  S.pages.push(p); S.selPages = new Set([p.id]);
  if (!S.fileName) S.fileName = 'ノート.pdf';
  renderAll(); scrollToPage(p.id);
};
// 最初の画面に「新しいノート」
const SIZES = {a4p:[595.28, 841.89], a4l:[841.89, 595.28], a3l:[1190.55, 841.89], b5p:[515.91, 728.5]};
const nn = document.createElement('div'); nn.className = 'nb-new';
nn.innerHTML = `<b>新しいノート</b><select id="nbNewPaper">${paperOpts(S.paper)}</select><select id="nbNewSize"><option value="a4p">A4 縦</option><option value="a4l">A4 横</option><option value="b5p">B5 縦</option><option value="a3l">A3 横</option></select><button class="tb primary" id="nbNew">作成</button>`;
($('#welNote') || $('#empty')).appendChild(nn);
$('#nbNew').onclick = async () => {
  if (!window.LIB_OK && S.dirty && S.pages.length && !confirm('編集中の内容は破棄されます。新しいノートを作りますか？')) return;
  if (S.pages.length) await autosave(true);
  dispatchEvent(new Event('margin:switch'));
  resetDoc();
  const old = new Set(S.pages.map(p => p.src)); old.delete('blank'); old.forEach(src => call('close', {src}).catch(() => {}));
  const [w, h] = SIZES[$('#nbNewSize').value] || SIZES.a4p, kind = $('#nbNewPaper').value;
  S.paper = kind; lsSet('paper', kind); $('#nbAddPaper').value = kind;
  const d = new Date(), ymd = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  S.pages = [{id:nid(), src:'blank', index:0, bw:w, bh:h, rot:0, anns:[], name:'ノート', paper:kind}];
  S.undo = []; S.redo = []; S.dirty = false; S.sel = null; S.handle = null; S.selPages = new Set();
  S.fileName = `ノート_${ymd}.pdf`;
  fitWidth(false); renderAll(); setTool('ink');
  await autosave(true); dispatchEvent(new CustomEvent('margin:docopen', {detail:AS.meta}));
};

// ===== iPad での保存：共有シート（「ファイル」に保存・AirDrop など） =====
const _saveBlob = window.saveBlob;
window.saveBlob = async function(name, getBlob, type){
  if (window.showSaveFilePicker || !IOS) return _saveBlob(name, getBlob, type);
  const blob = await getBlob(); if (!blob) return false;
  const file = new File([blob], name, {type: blob.type || 'application/octet-stream'});
  return new Promise(resolve => {
    const d = document.createElement('div'); d.className = 'nb-sheet';
    const mb = blob.size > 1e6 ? (blob.size / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(blob.size / 1e3)) + ' KB';
    d.innerHTML = `<div class="nb-sheet-in"><b>保存の準備ができました</b><div class="nb-fn">${esc(name)}（${mb}）</div>
      <button class="tb primary" data-share>共有・「ファイル」に保存</button><button class="tb" data-dl>ダウンロード</button><button class="tb" data-x>閉じる</button></div>`;
    document.body.appendChild(d);
    const done = v => { d.remove(); resolve(v); };
    d.querySelector('[data-share]').onclick = async () => {
      try {
        if (!navigator.canShare || !navigator.canShare({files:[file]})) throw new Error('nos');
        await navigator.share({files:[file], title:name}); done(name);
      } catch(e){ if (e.name === 'AbortError') return; toast('共有できません。「ダウンロード」を使ってください'); }
    };
    d.querySelector('[data-dl]').onclick = () => {
      const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000); done(name);
    };
    d.querySelector('[data-x]').onclick = () => done(false);
  });
};

// ===== 保存したデータ（この端末の IndexedDB。開いているデータをノートごとに自動保存） =====
// doc:<id> に状態、meta:<id> に一覧用の情報（名前・日時・ページ数・サムネイル・使うファイル・共有の設定）、file:<key> に元のファイル
const IDB = (() => {
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((res, rej) => { const r = indexedDB.open('tecfolio-notebook', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
  const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction('kv', mode); const st = t.objectStore('kv'); const r = fn(st); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }); };
  return {
    get: k => tx('readonly', st => st.get(k)),
    put: (k, v) => tx('readwrite', st => st.put(v, k)),
    del: k => tx('readwrite', st => st.delete(k)),
    keys: () => tx('readonly', st => st.getAllKeys()),
  };
})();
const AS = {files:new Map(), images:new Map(), stored:new Set(), last:'', busy:null, off:false, docId:null, meta:null, thumbAt:0, keys:''};
const LS_OPEN = 'margin.open', LS_TABS = 'margin.tabs', LS_FOLDER = 'margin.folder';
const lsg = k => { try { return localStorage.getItem(k); } catch(e){ return null; } };
const lss = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch(e){} };
try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch(e){}   // 端末の容量が減っても消されにくくする
const _uploadFiles = window.uploadFiles;
window.uploadFiles = async function(files){
  const res = await _uploadFiles(files);
  res.forEach((s, i) => {
    const f = files[i]; if (!s || !f) return;
    const srcs = [...new Set((s.pages || []).map(pg => pg.src))]; if (!srcs.length) return;
    const key = 'file:' + Date.now().toString(36) + '_' + srcs[0];
    srcs.forEach((src, k) => AS.files.set(src, {key, k, name:f.name, blob:f}));
  });
  return res;
};
const _call = window.call;
window.call = function(cmd, args, transfer){
  const blob = (cmd === 'image' && args && args.data) ? new Blob([args.data]) : null;
  const pr = _call(cmd, args, transfer);
  if (blob) pr.then(info => { if (info && info.id) AS.images.set(info.id, blob); }).catch(() => {});
  return pr;
};
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
function resetDoc(){ AS.docId = null; AS.meta = null; AS.last = ''; AS.savedAt = 0; AS.thumbAt = 0; lss(LS_OPEN, null); }
// 1 ページ目のサムネイル（元のページ＋手書き・紙の SVG）
async function makeThumb(){
  const p = S.pages[0]; if (!p) return '';
  const [W, H] = vis(p), sc = 260 / Math.max(W, H);
  const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(W * sc)); cv.height = Math.max(1, Math.round(H * sc));
  const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  const lim = (pr, ms) => Promise.race([pr, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);   // 返ってこないと自動保存が止まるので時間で切る
  const load = url => lim(new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = url; }), 4000);
  try { if (p.src !== 'blank') g.drawImage(await load(await lim(pageImage(p, sc * 1.5), 6000)), 0, 0, cv.width, cv.height); } catch(e){}
  const el = pageEl(p.id);
  if (el){
    if (el._ldirty || !el.querySelector('.layer')?.firstChild){ const nr = el._near; el._near = true; renderLayer(p, el); el._near = nr; }   // 離れていて描いていないページも、サムネイル用に描く
    const r0 = el.getBoundingClientRect(), k = r0.width ? cv.width / r0.width : 0;
    // 線ごとに画像にすると数百本で数秒かかるので、1 枚の SVG にまとめて 1 回で描く（v1.0.67）。紙 → 手書き → ほかの書き込みの順
    const svgs = paper => { let body = '';
      if (k) for (const sv of el.querySelectorAll('svg')){
        if (sv.classList.contains('sy-rlive') || sv.closest('button') || sv.closest('.ann.ink') || sv.classList.contains('nb-paper') !== paper) continue;
        const r = sv.getBoundingClientRect(); if (!r.width || !r.height) continue;
        const c = sv.cloneNode(true); c.removeAttribute('style'); c.setAttribute('x', r.left - r0.left); c.setAttribute('y', r.top - r0.top); c.setAttribute('width', r.width); c.setAttribute('height', r.height);
        body += new XMLSerializer().serializeToString(c);
      }
      return body; };
    const put = async body => { if (body) try { g.drawImage(await load('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${r0.width}" height="${r0.height}" viewBox="0 0 ${r0.width} ${r0.height}">${body}</svg>`)), 0, 0, cv.width, cv.height); } catch(e){} };
    await put(svgs(true));
    // 手書きはデータから描く（canvas は写せない。前は絵に焼いた線がサムネイルに出なかった。v1.0.96）。蛍光ペンは比較（暗）で紙の絵に重なる
    if (window.INKC) for (const o of INKC.pageLists(p)) INKC.paintList(g, o.list, sc);
    await put(svgs(false));
  } else if (window.INKC) for (const o of INKC.pageLists(p)) INKC.paintList(g, o.list, sc);
  return cv.toDataURL('image/jpeg', 0.8);
}
async function listDocs(){
  const out = [];
  for (const k of await IDB.keys()) if (String(k).startsWith('meta:')){ const m = await IDB.get(k); if (m && m.id) out.push(m); }
  return out.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
}
async function gcFiles(){
  const used = new Set(); for (const m of await listDocs()) (m.fileKeys || []).forEach(k => used.add(k));
  if (AS.meta) (AS.meta.fileKeys || []).forEach(k => used.add(k));
  for (const k of await IDB.keys()) if (String(k).startsWith('file:') && !used.has(k)){ await IDB.del(k); AS.stored.delete(k); }
  // 見る用 PDF（out:）は、ノートが無くなったら消す
  const ids = new Map(); for (const m of await listDocs()) ids.set(m.id, m); if (AS.meta) ids.set(AS.meta.id, AS.meta);
  for (const k of await IDB.keys()) if (String(k).startsWith('out:')){ const m = ids.get(String(k).slice(4)); if (!m) await IDB.del(k); }
}
// どのノートも、書き込みごと PDF にして out:<id> に置く（ドライブのフォルダに「ノート名.pdf」で出すため。v1.0.58 から元の PDF のノートも）
// 書くたびには作らず、手が止まって 8 秒たったら作る。書いている途中なら待つ。作れなくても保存は止めない
function queueOut(id, snap){
  if (AS.outSnap && AS.outSnap[id] === snap) return;
  clearTimeout(AS.outT);
  AS.outT = setTimeout(async () => {
    if (AS.docId !== id || !S.pages.length || typeof exportPDF !== 'function') return;
    // 作っている間（数秒）はページの描画が後回しになり止まって見えるので、操作が 20 秒止まってから作る（v1.0.66）
    if (NB.stroke || NB.pinch || (typeof UI === 'object' && performance.now() - UI.t < 20000)){ AS.outSnap && delete AS.outSnap[id]; return queueOut(id, snap); }
    const cur = snapshot();
    try {
      const blob = await Promise.race([exportPDF(S.pages, {}), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 90000))]);
      if (AS.docId !== id || !(await IDB.get('meta:' + id))) return;
      await IDB.put('out:' + id, blob); (AS.outSnap = AS.outSnap || {})[id] = cur;
    } catch(e){ console.warn('見る用 PDF を作れませんでした', e); }
  }, 8000);
}
// 前回保存したときと同じかを、ページごとの文字列で比べる（ノート全体の文字列を作って比べると、書き込みが多いと毎回数百 ms かかる。v1.0.67）
function saveSig(){ const SY = window.SYNC, u = undoPeek(); return {u, head: S.fileName + '|' + S.dirty + '|' + (u.tail || '') + (SY ? (SY.role || '') + SY.code + (SY.hdoc || '') + (SY.hdocs || []).join() : '')}; }
function sameSig(a, b){ return !!(a && b && a.u && b.u && a.head === b.head && a.u.parts && b.u.parts && a.u.parts.length === b.u.parts.length && a.u.parts.every((x, i) => x === b.u.parts[i])); }
// 保存（force：変わっていなくてもサムネイルまで作り直す）。同時に走らないよう 1 本にまとめる
function autosave(force){
  if (AS.busy) return AS.busy.then(() => force ? autosave(force) : undefined);
  const t0 = performance.now();
  AS.busy = doSave(force).finally(() => { AS.busy = null; if (DBG) DBG.time('save', performance.now() - t0); });
  return AS.busy;
}
async function doSave(force){
  if (AS.off || !S.pages.length) return;
  try {
    const SY = window.SYNC, sg = saveSig();
    if (sameSig(sg, AS.last) && AS.docId && !force) return;
    const snap = String(sg.u);
    if (!AS.docId){ AS.docId = newId(); AS.meta = {id:AS.docId, created:Date.now()}; const fd = lsg(LS_FOLDER); if (fd) AS.meta.folder = fd; }
    const id = AS.docId, meta = AS.meta;
    const files = [], seen = new Set();
    for (const p of S.pages){
      if (p.src === 'blank' || seen.has(p.src)) continue;
      seen.add(p.src);
      const f = AS.files.get(p.src);
      if (!f) return;   // 受け取り途中などで元のファイルがまだ無い
      files.push({src:p.src, key:f.key, k:f.k, name:f.name});
      if (!AS.stored.has(f.key)){ await IDB.put(f.key, f.blob); AS.stored.add(f.key); }
    }
    const imgs = [];
    for (const p of S.pages) for (const a of p.anns) if (a.type === 'image' && AS.images.has(a.img) && !imgs.some(x => x.id === a.img)) imgs.push({id:a.img, blob:AS.images.get(a.img)});
    const savedAt = Date.now();
    await IDB.put('doc:' + id, {v:2, id, savedAt, fileName:S.fileName, dirty:S.dirty, zoom:S.zoom, cur:S.cur, state:snap, files, imgs});
    if (AS.docId === id){ AS.savedAt = savedAt; AS.slen = snap.length; }
    if (force || !meta.thumb || Date.now() - AS.thumbAt > 15000){ AS.thumbAt = Date.now(); meta.thumb = (await makeThumb().catch(() => '')) || meta.thumb || ''; }
    meta.title = S.fileName; meta.savedAt = Date.now(); meta.pages = S.pages.length; meta.fileKeys = [...new Set(files.map(f => f.key))];
    if (SY && SY.role === 'host' && SY.code && SY.isHostDoc && SY.isHostDoc(id)) meta.share = {code:SY.code, token:SY.token, on:true};
    if (SY && SY.role === 'guest' && SY.code && SY.curShared && SY.curShared()) meta.join = {code:SY.code, token:SY.token};
    await IDB.put('meta:' + id, meta);
    if (AS.docId === id){ lss(LS_OPEN, id); AS.last = sg; if (TABS.has(id) && TABS.title(id) !== meta.title) TABS.setTitle(id, meta.title); }
    const ks = meta.fileKeys.join(','); if (ks !== AS.keys){ AS.keys = ks; await gcFiles(); }
    queueOut(id, snap);
  } catch(e){ console.warn('自動保存できませんでした', e); }
}
// タブの切り替えを速く：直前に開いていたノートを 2 つまで手元に残し、戻ったときは PDF を開き直さず・線を計算し直さずに出す（v1.0.79）
// ドライブから受け取るなどで保存データが変わっていたら使わない（保存した時刻と長さで確かめる）
const WARM = new Map(), WARM_N = 2;
const warmClose = w => w.srcs.forEach(src => _call('close', {src}).catch(() => {}));
function warmKeep(){
  const old = new Set(S.pages.map(p => p.src)); old.delete('blank');
  const id = AS.docId, ok = id && S.pages.length && AS.savedAt && typeof PJ === 'object' && [...old].every(src => AS.files.has(src) && PJ.src.has(src));
  if (!ok){ old.forEach(src => _call('close', {src}).catch(() => {})); return; }
  const prev = WARM.get(id); if (prev){ WARM.delete(id); prev.srcs.forEach(src => old.has(src) || _call('close', {src}).catch(() => {})); }
  WARM.set(id, {savedAt:AS.savedAt, slen:AS.slen, srcs:old, pages:S.pages, marks:S.marks, fileName:S.fileName, dirty:S.dirty, zoom:S.zoom, cur:S.cur, last:AS.last});
  while (WARM.size > WARM_N){ const [k, w] = WARM.entries().next().value; WARM.delete(k); warmClose(w); }
}
function warmTake(id, rec){
  const w = WARM.get(id); if (!w) return null;
  WARM.delete(id);
  if (rec.savedAt === w.savedAt && (w.slen == null || String(rec.state || '').length === w.slen)) return w;
  warmClose(w); return null;
}
async function restoreSession(rec, id){
  const w = warmTake(id, rec);
  warmKeep();
  AS.off = true; busy(true);
  let warmed = false;
  try {
    if (w){
      S.pages = w.pages; S.marks = w.marks; S.fileName = rec.fileName || w.fileName;   /* 一覧で名前を変えたときは保存データの名前 */ S.dirty = w.dirty;
      S.undo = []; S.redo = []; S.sel = null; S.handle = null; S.selPages = new Set();
      S.zoom = w.zoom; S.cur = w.cur && w.pages.some(p => p.id === w.cur) ? w.cur : (w.pages[0] && w.pages[0].id);
      AS.docId = id; AS.meta = (await IDB.get('meta:' + id)) || {id, created:Date.now()}; AS.thumbAt = Date.now(); AS.keys = (AS.meta.fileKeys || []).join(',');
      AS.savedAt = w.savedAt; AS.slen = w.slen;
      lss(LS_OPEN, id);
      renderAll();
      if (S.cur) setTimeout(() => scrollToPage(S.cur), 50);
      AS.last = w.last; warmed = true;
      dispatchEvent(new CustomEvent('margin:docopen', {detail:AS.meta}));
      return true;
    }
    const srcMap = {}, byKey = new Map();
    for (const f of rec.files){
      if (!byKey.has(f.key)){
        const blob = await IDB.get(f.key); if (!blob) throw new Error('元のファイルが見つかりません: ' + f.name);
        const s = await _call('open', {file:blob, name:f.name, keep:1});
        byKey.set(f.key, {s, blob, srcs:[...new Set((s.pages || []).map(pg => pg.src))]});
      }
      const o = byKey.get(f.key), ns = o.srcs[f.k || 0] || o.srcs[0];
      srcMap[f.src] = ns; AS.files.set(ns, {key:f.key, k:f.k || 0, name:f.name, blob:o.blob}); AS.stored.add(f.key);
    }
    const imgMap = {};
    for (const im of (rec.imgs || [])){
      const info = await _call('image', {data:new Uint8Array(await im.blob.arrayBuffer())});
      imgMap[im.id] = info.id; imageURLs[info.id] = URL.createObjectURL(im.blob); AS.images.set(info.id, im.blob);
    }
    const st = JSON.parse(rec.state);
    for (const p of st.pages){
      if (p.src !== 'blank') p.src = srcMap[p.src] || p.src;
      for (const a of p.anns) if (a.type === 'image' && imgMap[a.img]) a.img = imgMap[a.img];
    }
    S.pages = st.pages; S.marks = st.marks || []; S.fileName = rec.fileName || '復元.pdf'; S.dirty = !!rec.dirty;
    S.undo = []; S.redo = []; S.sel = null; S.handle = null; S.selPages = new Set();
    S.zoom = rec.zoom || 1; S.cur = rec.cur && st.pages.some(p => p.id === rec.cur) ? rec.cur : (st.pages[0] && st.pages[0].id);
    AS.docId = id; AS.meta = (await IDB.get('meta:' + id)) || {id, created:Date.now()}; AS.thumbAt = Date.now(); AS.keys = (AS.meta.fileKeys || []).join(',');
    AS.savedAt = rec.savedAt; AS.slen = String(rec.state || '').length;
    lss(LS_OPEN, id);
    renderAll();
    if (AS.meta.thumb){ AS.last = saveSig(); warmed = true; }   // 開いた直後は保存データと同じ。離れるときに保存し直さないよう覚えておく（v1.0.79）
    if (S.pages.length) IDB.get('out:' + id).then(b => { if (!b) queueOut(id, ''); }).catch(() => {});   // 前の版で作ったノートにも見る用 PDF を
    if (S.cur) setTimeout(() => scrollToPage(S.cur), 50);
    dispatchEvent(new CustomEvent('margin:docopen', {detail:AS.meta}));
    return true;
  } catch(e){ alert('開けませんでした: ' + e.message); return false; }
  finally { busy(false); AS.off = false; if (!warmed) AS.last = ''; }
}
// 新しく開いたファイルは新しいデータとして保存する（前のデータは先に保存しておく）
const _openFiles = window.openFiles;
window.openFiles = async function(files, mode){
  if (mode === 'open' && S.pages.length) await autosave(true);
  const before = S.pages;
  if (mode === 'open') dispatchEvent(new Event('margin:switch'));
  let r;
  try { r = await _openFiles(files, mode); }
  finally {
    if (mode === 'open'){
      if (S.pages !== before){ resetDoc(); await autosave(true); }
      dispatchEvent(new CustomEvent('margin:docopen', {detail:AS.meta}));
    }
  }
  return r;
};
// 開いているノートを離れる前の保存。前の保存から変わっていなければ（サムネイルもあれば）保存し直さない（v1.0.79）
async function saveBeforeLeave(){
  if (!S.pages.length) return;
  if (AS.busy) await AS.busy.catch(() => {});
  if (AS.docId && AS.meta && AS.meta.thumb && AS.last && sameSig(saveSig(), AS.last)) return;
  await autosave(true);
}
async function openDoc(id){
  if (AS.docId === id && S.pages.length) return;
  await saveBeforeLeave();
  const rec = await IDB.get('doc:' + id); if (!rec){ toast('データが見つかりません'); renderLib(); return; }
  await restoreSession(rec, id);
}
// 最初の画面は 2 つ：スタート（案内＋一覧）と一覧だけ。上段の「一覧」で一覧、左上のアプリ名でスタート
function setHomeMode(m){ const e = $('#empty'); if (e) e.classList.toggle('libmode', m === 'lib'); document.body.dataset.home = m; }
async function goHome(mode){
  setHomeMode(mode === 'start' ? 'start' : 'lib');
  if (!S.pages.length && !AS.docId){ renderLib(); TABS.render(); try { window.CLOUD && CLOUD.email && CLOUD.state !== 'need' && CLOUD.run(); } catch(_){} return; }   // 一覧を押したらドライブからも受け取る（v1.0.77）
  // 共有中でも接続は切らない（相手には「一覧を表示中」と伝わる）
  dispatchEvent(new Event('margin:home'));
  await saveBeforeLeave();
  warmKeep();
  S.pages = []; S.marks = []; S.fileName = ''; S.undo = []; S.redo = []; S.sel = null; S.selPages = new Set(); S.handle = null; S.dirty = false; S.cur = null;
  resetDoc(); if (typeof setTool === 'function') setTool('select'); renderAll(); renderLib(); TABS.render();
}
// 一覧（最初の画面）
const fmtWhen = t => { const d = new Date(t), now = new Date(), hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; return d.toDateString() === now.toDateString() ? '今日 ' + hm : `${d.getFullYear() !== now.getFullYear() ? d.getFullYear() + '/' : ''}${d.getMonth() + 1}/${d.getDate()} ${hm}`; };
const ICO = {
  ren:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  del:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
  dir:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/></svg>',
  grid:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
};
// フォルダ：データの meta.folder に名前を持つ。空のフォルダも残るよう、名前の一覧は IDB の folders に置く
async function folderList(list){
  const names = new Set((await IDB.get('folders').catch(() => null)) || []);
  (list || []).forEach(m => m.folder && names.add(m.folder));
  return [...names].sort((a, b) => a.localeCompare(b, 'ja'));
}
async function saveFolders(names){ await IDB.put('folders', [...new Set(names)]); }
async function setDocFolder(id, f){
  const m = await IDB.get('meta:' + id); if (!m) return;
  if (f) m.folder = f; else delete m.folder;
  await IDB.put('meta:' + id, m);
  if (AS.docId === id && AS.meta){ if (f) AS.meta.folder = f; else delete AS.meta.folder; }
}
const askFolderName = def => { let t = prompt('フォルダの名前', def || ''); if (t == null || !(t = t.trim())) return null; return t.slice(0, 60); };
async function newFolder(){ const t = askFolderName(); if (!t) return null; await saveFolders([...(await folderList(await listDocs())), t]); return t; }
async function renderLib(){
  const box = $('#welLib'); if (!box) return;
  let list = []; try { list = await listDocs(); } catch(e){ box.innerHTML = ''; return; }
  const SY = window.SYNC, nowId = SY && SY.role && SY.sharedLocalId ? SY.sharedLocalId() : null, nLive = SY ? SY.conns.filter(c => c.ok && c.up).length : 0;
  const folders = await folderList(list);
  let cur = lsg(LS_FOLDER) || ''; if (cur && !folders.includes(cur)){ cur = ''; lss(LS_FOLDER, null); }
  if (!list.length && !folders.length){ box.innerHTML = document.body.dataset.home === 'lib' ? '<div class="lib-none big">保存したデータはまだありません。「PDF を開く」か「新しいノート」から始めてください。</div>' : ''; return; }
  const shown = cur ? list.filter(m => m.folder === cur) : list;
  const cnt = f => list.filter(m => m.folder === f).length;
  box.innerHTML = `<div class="lib-head"><b>保存したデータ</b><span>${list.length} 件・${window.CLOUD && CLOUD.email ? 'この端末に保存・一覧へ戻るとドライブへ送ります' : 'この端末に自動で保存されます'}</span></div>
    <div class="lib-folders">
      <button class="lib-fd${cur ? '' : ' on'}" data-fd="">すべて <i>${list.length}</i></button>
      ${folders.map(f => `<button class="lib-fd${f === cur ? ' on' : ''}" data-fd="${esc(f)}">${ICO.dir}${esc(f)} <i>${cnt(f)}</i></button>`).join('')}
      <button class="lib-fd add" data-fdnew title="フォルダを作る">＋ フォルダ</button>
      ${cur ? `<span class="lib-fdops"><button data-fdren title="フォルダの名前を変える">${ICO.ren}</button><button data-fddel title="フォルダを削除（中のデータは「すべて」に残ります）">${ICO.del}</button></span>` : ''}
    </div>
    ${shown.length || !cur ? '' : '<div class="lib-none">このフォルダは空です。データのフォルダボタンか、ドラッグで入れられます。このフォルダを表示中に開いたデータは、このフォルダに入ります。</div>'}
    <div class="lib-grid">${shown.map(m => `
    <div class="lib-item" data-id="${esc(m.id)}" title="開く" draggable="true">
      <div class="lib-th">${m.thumb ? `<img src="${m.thumb}" alt="" draggable="false">` : ''}</div>
      <div class="lib-t">${esc(String(m.title || '無題').replace(/\.pdf$/i, ''))}</div>
      <div class="lib-d">${fmtWhen(m.savedAt)}・${m.pages || 0} ページ${m.id === nowId || (SY && SY.isHostDoc && SY.isHostDoc(m.id)) ? `<i class="lib-tag on">${nLive ? '共有中・接続' : '共有中'}</i>` : m.share && m.share.on ? '<i class="lib-tag">共有</i>' : m.join ? '<i class="lib-tag g">受け取り</i>' : ''}${!cur && m.folder ? `<i class="lib-tag f">${esc(m.folder)}</i>` : ''}</div>
      <div class="lib-ops"><button data-mv title="フォルダに入れる">${ICO.dir}</button><button data-ren title="名前を変える">${ICO.ren}</button><button data-del title="削除">${ICO.del}</button></div>
    </div>`).join('')}</div>`;
}
document.addEventListener('click', async e => {
  const fd = e.target.closest('.lib-folders');
  if (fd){
    const b = e.target.closest('button'); if (!b) return;
    const cur = lsg(LS_FOLDER) || '';
    if (b.hasAttribute('data-fd')){ lss(LS_FOLDER, b.dataset.fd || null); renderLib(); return; }
    if (b.hasAttribute('data-fdnew')){ const t = await newFolder(); if (t){ lss(LS_FOLDER, t); renderLib(); } return; }
    if (b.hasAttribute('data-fdren') && cur){
      const t = askFolderName(cur); if (!t || t === cur) return;
      for (const m of await listDocs()) if (m.folder === cur) await setDocFolder(m.id, t);
      await saveFolders(((await IDB.get('folders').catch(() => null)) || []).filter(f => f !== cur).concat(t)); lss(LS_FOLDER, t); renderLib(); return;
    }
    if (b.hasAttribute('data-fddel') && cur){
      if (!confirm(`フォルダ「${cur}」を削除しますか？（中のデータは消えず、「すべて」に残ります）`)) return;
      for (const m of await listDocs()) if (m.folder === cur) await setDocFolder(m.id, null);
      await saveFolders(((await IDB.get('folders').catch(() => null)) || []).filter(f => f !== cur)); lss(LS_FOLDER, null); renderLib(); return;
    }
    return;
  }
  const it = e.target.closest('.lib-item'); if (!it) return;
  const id = it.dataset.id;
  if (e.target.closest('[data-mv]')){
    const m = await IDB.get('meta:' + id); if (!m) return;
    const items = (await folderList(await listDocs())).map(f => [(f === m.folder ? '✓ ' : '') + f, async () => { await setDocFolder(id, f); renderLib(); }]);
    if (m.folder) items.push(['フォルダから出す', async () => { await setDocFolder(id, null); renderLib(); }]);
    if (items.length) items.push('-');
    items.push(['新しいフォルダ…', async () => { const t = await newFolder(); if (t){ await setDocFolder(id, t); renderLib(); } }]);
    showMenu(e.target.closest('[data-mv]'), items); return;
  }
  if (e.target.closest('[data-del]')){
    const m = await IDB.get('meta:' + id);
    if (!confirm(`「${String((m && m.title) || '無題').replace(/\.pdf$/i, '')}」を削除しますか？（元に戻せません）`)) return;
    await IDB.del('doc:' + id); await IDB.del('meta:' + id); await IDB.del('out:' + id); await gcFiles(); TABS.remove(id); renderLib(); return;
  }
  if (e.target.closest('[data-ren]')){
    const m = await IDB.get('meta:' + id); if (!m) return;
    let t = prompt('名前', String(m.title || '').replace(/\.pdf$/i, '')); if (t == null || !(t = t.trim())) return;
    t = t.replace(/[\\/:*?"<>|]/g, '_') + '.pdf';
    m.title = t; await IDB.put('meta:' + id, m);
    const rec = await IDB.get('doc:' + id); if (rec){ rec.fileName = t; await IDB.put('doc:' + id, rec); }
    if (AS.docId === id){ S.fileName = t; if (AS.meta) AS.meta.title = t; try { updateButtons(); } catch(_){} }   // 開いているノートは次の自動保存で古い名前に戻さない
    TABS.setTitle(id, t); renderLib(); return;
  }
  openDoc(id);
});
// ドラッグでフォルダに入れる（PC）
document.addEventListener('dragstart', e => { const it = e.target.closest && e.target.closest('.lib-item'); if (it){ e.dataTransfer.setData('text/x-margin-doc', it.dataset.id); e.dataTransfer.effectAllowed = 'move'; } });
document.addEventListener('dragover', e => { const b = e.target.closest && e.target.closest('.lib-fd[data-fd]'); if (b && [...e.dataTransfer.types].includes('text/x-margin-doc')){ e.preventDefault(); b.classList.add('drop'); } });
document.addEventListener('dragleave', e => { const b = e.target.closest && e.target.closest('.lib-fd'); b && b.classList.remove('drop'); });
document.addEventListener('drop', async e => {
  const b = e.target.closest && e.target.closest('.lib-fd[data-fd]'), id = e.dataTransfer.getData('text/x-margin-doc'); if (!b || !id) return;
  e.preventDefault(); e.stopPropagation(); await setDocFolder(id, b.dataset.fd || null); renderLib();
}, true);

// ===== タブ（開いているデータを上に並べて切り替え、× で閉じる。閉じても一覧には残る） =====
const TABS = (() => {
  let ids = []; try { ids = JSON.parse(lsg(LS_TABS) || '[]').filter(x => typeof x === 'string'); } catch(e){}
  const titles = new Map();
  const save = () => lss(LS_TABS, JSON.stringify(ids));
  const name = t => String(t || '無題').replace(/\.pdf$/i, '');
  async function render(){
    const el = $('#tabBar'); if (!el) return;
    for (const id of [...ids]) if (!titles.has(id)){
      const m = await IDB.get('meta:' + id).catch(() => null);
      if (m) titles.set(id, m.title); else if (id !== AS.docId){ ids = ids.filter(x => x !== id); save(); }
    }
    const act = S.pages.length ? AS.docId : null;
    el.classList.toggle('none', !ids.length);
    el.innerHTML = `<button class="tab home${act ? '' : ' on'}" data-tabhome title="保存したデータの一覧">${ICO.grid}<span>一覧</span></button>` + ids.map(id => {
      const t = name(id === act && S.fileName ? S.fileName : titles.get(id));
      return `<div class="tab${id === act ? ' on' : ''}" data-tab="${esc(id)}" title="${esc(t)}"><span>${esc(t)}</span><button data-tabx title="閉じる（データは一覧に残ります）">×</button></div>`;
    }).join('');
    const on = el.querySelector('.tab.on'); on && on.scrollIntoView({block:'nearest', inline:'nearest'});
  }
  function add(id){
    if (!id) return;
    if (!ids.includes(id)){ const i = ids.indexOf(AS.prevTab); ids.splice(i < 0 ? ids.length : i + 1, 0, id); save(); }
    if (AS.docId === id) titles.set(id, (AS.meta && AS.meta.title) || S.fileName);
  }
  function remove(id){ ids = ids.filter(x => x !== id); titles.delete(id); save(); render(); }
  async function close(id){
    const i = ids.indexOf(id), next = ids[i + 1] || ids[i - 1];
    ids = ids.filter(x => x !== id); titles.delete(id); save();
    if (id === AS.docId && S.pages.length){ if (next) await openDoc(next); else await goHome(); }
    render();
  }
  return {render, add, remove, close, list: () => [...ids], has: id => ids.includes(id), title: id => titles.get(id), setTitle(id, t){ titles.set(id, t); render(); }};
})();
addEventListener('margin:switch', () => { AS.prevTab = AS.docId; });
addEventListener('margin:docopen', () => { if (AS.docId) TABS.add(AS.docId); AS.prevTab = null; TABS.render(); });
document.addEventListener('click', e => {
  if (!e.target.closest('#tabBar')) return;
  if (e.target.closest('[data-tabhome]')){ goHome('lib'); return; }
  const t = e.target.closest('[data-tab]'); if (!t) return;
  if (e.target.closest('[data-tabx]')){ TABS.close(t.dataset.tab); return; }
  if (t.dataset.tab !== AS.docId || !S.pages.length){ AS.prevTab = AS.docId; openDoc(t.dataset.tab); }
});
// Ctrl+Tab／Ctrl+Shift+Tab（Ctrl+PageDown／PageUp も）で隣のタブへ（v1.0.88）。ふつうのブラウザのタブで開いているときは、ブラウザが先に取るので効かない
addEventListener('keydown', e => {
  if (!e.ctrlKey || e.altKey || e.metaKey) return;
  const k = e.key, back = (k === 'Tab' && e.shiftKey) || k === 'PageUp', fwd = (k === 'Tab' && !e.shiftKey) || k === 'PageDown';
  if (!back && !fwd) return;
  const ids = TABS.list(); if (!ids.length) return;
  e.preventDefault(); e.stopPropagation();
  if (NB.stroke) return;
  const cur = S.pages.length ? ids.indexOf(AS.docId) : -1;
  const i = cur < 0 ? (fwd ? 0 : ids.length - 1) : (cur + (fwd ? 1 : -1) + ids.length) % ids.length;
  if (ids[i] === AS.docId && S.pages.length) return;
  AS.prevTab = AS.docId; openDoc(ids[i]);
}, true);
document.addEventListener('auxclick', e => { const t = e.button === 1 && e.target.closest('#tabBar [data-tab]'); if (t){ e.preventDefault(); TABS.close(t.dataset.tab); } });
$('#bHome') && ($('#bHome').onclick = () => goHome('lib'));
{ const br = document.querySelector('.brand'); if (br){ br.style.cursor = 'pointer'; br.title = 'スタート画面に戻る（開いているデータは自動で保存されています）'; br.onclick = () => goHome('start'); } }
document.addEventListener('click', e => { const b = e.target.closest('[data-libgo]'); if (!b) return; const k = b.dataset.libgo; if (k === 'start') goHome('start'); else if (k === 'open') $('#bOpen2').click(); else if (k === 'note'){ const n = document.querySelector('#welNote .nb-new button, #nbNew'); n && n.click(); } });
// 自動保存は、書く・スクロール・拡大の手が 2.5 秒止まってからまとめて行う（v1.0.74：前は 4 秒ごとの見回りで 1.5 秒）。ただし 20 秒以上たまったら区切りで保存
const UI = {t: 0, saved: Date.now()};
const touchUI = e => { if (e.type !== 'pointermove' || e.buttons) UI.t = performance.now(); };
for (const ev of ['pointerdown', 'pointermove', 'wheel', 'keydown', 'touchstart', 'touchmove', 'scroll']) addEventListener(ev, touchUI, {capture:true, passive:true});
setInterval(() => {
  const mid = NB.stroke || NB.pend || NB.pinch || NB.penActive || window.ZP;
  if (mid || Date.now() - UI.saved < 3000 || (performance.now() - UI.t < 2500 && Date.now() - UI.saved < 20000)) return;
  UI.saved = Date.now(); autosave();
}, 1000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') autosave(true); });
addEventListener('pagehide', () => autosave());
// 起動時：前の形式（1 件だけの session）を一覧に移し、最初の画面を出す
const LIB_READY = (async () => {
  try {
    const rec = await IDB.get('session');
    if (rec && rec.state){
      const id = newId(); let n = 0; try { n = JSON.parse(rec.state).pages.length; } catch(e){}
      await IDB.put('doc:' + id, {...rec, v:2, id});
      await IDB.put('meta:' + id, {id, created:rec.savedAt, savedAt:rec.savedAt, title:rec.fileName, pages:n, fileKeys:[...new Set((rec.files || []).map(f => f.key))], thumb:''});
      await IDB.del('session');
    }
    window.LIB_OK = true; TABS.render();
    // 起動時は前回のデータを開かず、いつも最初の画面（一覧）から。タブは残すので押せばすぐ開ける
    if (new URLSearchParams(location.search).has('new')) history.replaceState(null, '', location.pathname);
    lss(LS_OPEN, null);
  } catch(e){ console.warn('保存したデータを読めません', e); }
  renderLib(); TABS.render();
})();

// sync.js から使う
window.NBX = {AS, IDB, NB, _call, polyD, inkOutline, polys3, center3, lassoIds: p => (L.pid === p.id ? L.ids : null), LIB:{ready:LIB_READY, autosave, resetDoc, renderLib,
  // 共有で受け取ったデータに切り替える（前のデータは保存してから）
  async beginShared(remoteId, join){
    const id = 'sh_' + String(remoteId).replace(/^sh_/, '');
    if (AS.docId !== id){ if (S.pages.length) await autosave(true); resetDoc(); AS.docId = id; AS.meta = (await IDB.get('meta:' + id)) || {id, created:Date.now()}; }
    if (join) AS.meta.join = join;
    TABS.add(id); setTimeout(() => TABS.render(), 0);
  },
  openDoc,
  // ドライブから取り込んだ中身で、開いているデータを開き直す（取り込んだ直後は保存し直さない）
  async reloadDoc(id){
    if (AS.docId !== id || !S.pages.length) return;
    const rec = await IDB.get('doc:' + id); if (!rec) return;
    const y = (document.getElementById('viewer') || {}).scrollTop || 0;
    if (await restoreSession(rec, id)){
      const v = document.getElementById('viewer'); if (v) setTimeout(() => { v.scrollTop = y; }, 80);
      AS.last = saveSig();
    }
  },
  async ensureId(){ if (!AS.docId && S.pages.length) await autosave(true); return AS.docId; },
  listDocs,
  // 共有をやめたデータの「共有」印を外す（ids を省くと開いているデータ）
  async shareOff(ids){
    for (const id of (ids && ids.length ? ids : [AS.docId])){
      if (!id) continue;
      const m = id === AS.docId ? AS.meta : await IDB.get('meta:' + id).catch(() => null);
      if (m && m.share && m.share.on){ m.share.on = false; if (id === AS.docId) AS.last = ''; await IDB.put('meta:' + id, m).catch(() => {}); }
    }
  },
}};

// ===== 起動時 =====
syncViewer();
if (DRAW.has(S.tool)) renderPenBar();
})();
