// サポート（使い方・よくある質問・ショートカット・問い合わせ）
(() => {
  // 使い方（機能ごとに 2〜3 行）
  const HELP = [
    ['画面の見方', ['道具は図面の右上に浮かぶ「道具箱」にまとめました。上のつまみ（―）を持つと好きな場所へ動かせます（つまみをダブルクリックで元の位置）。', '「図形」「チェック」「その他」は押すと横に道具が出ます。チェックには雲マーク・指摘・引出線・距離・面積・角度があります。', '開く・ページ追加・名前を付けて保存・印刷・回転・分割・ページ番号・比較・指摘一覧・変換は、右上の「メニュー」（…）の中です。']],
    ['はじめる', ['PDF を開く：「ファイルを選ぶ」か、画面に PDF をドラッグ。複数の PDF・画像は 1 つにまとめます。', '新しいノート：紙（白紙・方眼・罫線・ドット）と大きさを選んで「作成」。', '左上のアプリ名でスタート画面、上段の「一覧」で保存したデータの一覧に戻ります。']],
    ['保存', ['書いた内容は自動で保存されます。保存ボタンを押す必要はありません。', 'Google でログインしていると、ドライブの「very goodnote neo」フォルダに書き込み込みの「ノート名.pdf」で保存され（書く手が止まって 10 秒ほどで更新）、ほかの端末でも開けます。', 'PDF として手元に残すときは「保存」（Ctrl+S）。']],
    ['一覧・フォルダ', ['データを押すと開きます。上に開いたデータがタブで並び、× で閉じても一覧には残ります。', '「＋ フォルダ」で作り、データのフォルダボタンかドラッグで入れます。', '鉛筆ボタンで名前の変更、ごみ箱ボタンで削除。']],
    ['手書き', ['ペン（P）・蛍光ペン（K）で書きます。Apple Pencil は筆圧で太さが変わります。', '線は書いたとおりに残ります。直線にしたいときは Shift を押しながら書くか、上の 2 段目の「直線」をオンにして書き終わりでペンを少し止めます。書いた線は投げ縄で選んで「直線に」でも直せます。', '消しゴム（X）で線を消し、投げ縄（Q）で囲んで移動・削除・色変更。', '2 段目の「図形」をオンにすると、書き終わりでペンを止めたとき直線・円・三角・四角に整えます。', '☆ で今のペン（色・太さ）をお気に入りに入れ、押すとすぐ切り替わります（長押しで外す）。', 'テープ（その他）で隠した所は、タップで見せる・隠すを切り替えます。消しゴムは「蛍光ペンだけ」「消したら戻る」も選べます。', '「閲覧」をオンにすると書き込みせず見るだけ（ペンでもスクロール）。3 本指タップでやり直し。']],
    ['文字・図形', ['「文字」（T）ひとつで、クリックで書き足し、PDF の文字（青い枠）をクリックで書き換え、ドラッグで囲んでコピーができます。置いた文字は選択ツールでダブルクリックして直します。', '四角・楕円・線・矢印・雲マーク・引出線付きの文字。選ぶと上のバーで色・太さ・塗りを変えられます。', '付箋（N）・スタンプ・日付印・画像も置けます。']],
    ['測る・指摘', ['距離（M）・面積（G）・角度（U）を測れます。縮尺は右の欄で設定。', '指摘番号（I）で番号付きの丸を置き、内容を書きます。「指摘一覧」で一覧と Excel 用の書き出し。']],
    ['ページ', ['上の帯の「ページ」で、ページを大きく並べた一覧（すべて・目次・しおり）。右上の印を押すとしおりが付き、右下の「…」で回転・複製・白紙・差し替え・削除。ページを押すとそのページに戻ります。', '「パネル」で左にページの一覧。ドラッグで並べ替え、回転・複製・空白ページ・削除。上の帯の「左回転」「右回転」で表示中のページを回せます。選んだ書き込みは、メニューの「回転 ↺ ↻」で 90° ずつ回せます。', '「ページ追加」で PDF・画像・空白ページを足し、「分割・抽出」でページを抜き出して保存。']],
    ['つなぐ・共有', ['左上（ロゴの右）の「つなぐ」→「共有を始める」でリンクと QR が出ます。もう片方の端末で開くと、同じデータに同時に書けます。', '共有するデータは「つなぐ」の一覧でチェックして選べます。', 'レーザーポインター（Z）は相手の画面にも出ます。']],
    ['iPad の操作', ['Apple Pencil で書き、指 1 本でスクロール、指 2 本で拡大・移動。', '2 本指タップで元に戻す（やり直しは上段の矢印）。', 'Safari の共有 →「ホーム画面に追加」でアプリのように使えます。']],
    ['変換・比べる・印刷', ['「変換」で画像・テキストへの書き出し、OCR（スキャンの文字を読む）、DocuWorks → PDF。', '「比較」で 2 つの PDF の違いを色分け。', '「印刷」（Ctrl+P）。ページ番号・透かし・パスワードは「名前を付けて保存」から。']],
  ];
  const FAQ = [
    ['開くのに時間がかかる', '初回は準備に 10 秒ほどかかります。2 回目からは速くなります。一覧はすぐ出るので、準備中もデータを選べます。'],
    ['書いたものはどこに保存される？', '自動で保存され、一覧に並びます。Google でログインしていればドライブ（very goodnote neo フォルダ）にも保存され、ほかの端末でも開けます。ログインしていないときはこの端末のブラウザだけに残ります。'],
    ['PDF はどこかに送られる？', '送られません。処理はすべてこの端末の中で行います。PC と iPad をつなぐときも端末どうしで直接やりとりします。'],
    ['iPad で使いたい', 'Safari で開き、共有 →「ホーム画面に追加」でアプリのように使えます。Apple Pencil で書き、指 1 本でスクロール、2 本で拡大・移動、2 本指タップで元に戻します。'],
    ['手のひらで線が引かれる', 'Apple Pencil で一度書くと、ペンだけで書く設定に自動で切り替わり、指はスクロール・拡大になります。'],
    ['PC と iPad で一緒に書きたい', '左上（ロゴの右）の「つなぐ」→「コードを表示」。もう片方で「つなぐ」にコードを入れるか QR を読みます。'],
    ['ほかの人に共有したい', '「つなぐ」→「共有を始める」で出るリンクを送ります。共有元がそのデータを開いている間、一緒に書き込めます。'],
    ['図形の太さや塗りを変えたい', '四角・楕円などの道具を選ぶか、描いた図形を選ぶと上にバーが出ます。色・太さ・線の種類・塗りつぶしを変えられます。'],
    ['間違えて消した', 'Ctrl+Z（iPad は 2 本指タップ）で元に戻せます。やり直しは Ctrl+Y（iPad は 3 本指タップ）。'],
    ['円や四角をきれいに書きたい', 'ペンの 2 段目で「図形」をオンにし、書き終わりでペンを少し止めると、直線・円・楕円・三角・四角に整えます。'],
    ['暗記用に答えを隠したい', '「その他」→「テープ」で隠したい所をなぞります。テープをタップすると見せる・隠すが切り替わります。'],
    ['よく使うペンをすぐ選びたい', 'ペンの色・太さを決めて 2 段目の ☆ を押すと、お気に入りに並びます。押すとその道具・色・太さに切り替わります（長押しで外す）。'],
    ['ページが重い・止まる', '書き込みの多いノートでも、見えているページだけを描くようにしています（v1.0.67）。それでも重いときは、ページ数と、書いている途中・スクロール中のどちらかを「問い合わせ」で教えてください。'],
    ['スキャンした PDF の文字を直したい', '文字データがないので直接は直せません。四角（白で塗る）で隠して「文字」で書き足すか、「変換」→ OCR で文字を読み取ってください。'],
    ['開けないファイルがある', 'パスワード付きの PDF、Word・Excel は開けません。Word・Excel は PDF にしてから開いてください。DocuWorks は「変換」→「DocuWorks → PDF」の準備をすると開けます。'],
    ['データをフォルダで分けたい', '一覧の「＋ フォルダ」で作り、データの「フォルダ」ボタンかドラッグで入れます。'],
  ];
  const KEYS = [
    ['Ctrl+O', '開く'], ['Ctrl+S', '保存'], ['Ctrl+Shift+S', '名前を付けて保存'], ['Ctrl+P', '印刷'],
    ['Ctrl+Z / Ctrl+Y', '元に戻す / やり直し'], ['Ctrl+F', '文字を検索'], ['Ctrl+V', '画像を貼る'],
    ['V', '選択'], ['P', 'ペン'], ['K', '蛍光ペン'], ['X', '消しゴム'], ['Q', '投げ縄'], ['C', '文字を囲んでコピー'],
    ['Delete', '選んだものを削除'], ['Ctrl+ホイール', '拡大・縮小'], ['スペース＋ドラッグ', '画面を動かす'],
    ['PageUp / PageDown', 'ページ移動'],
  ];
  const KINDS = ['不具合', '要望', '質問'];
  const LS_H = 'vg.support.hist', LS_NAME = 'inklink.name';
  const ENDPOINT = 'https://script.google.com/macros/s/AKfycbxBXl55VD206dfud2VcyDsrVVkGyI2n8zyMnPMGZ43mhKavM1K-TevTBK9S60IR5eugfg/exec';
  const get = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const put = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const h = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const css = document.createElement('style');
  css.textContent = `
#dSupport{width:min(640px,96vw)}
#dSupport form{padding:0}
.sp-head{display:flex;align-items:center;gap:6px;padding:12px 16px 0;border-bottom:1px solid var(--line)}
.sp-head h2{margin:0 12px 8px 0!important}
.sp-tab{border:none;background:none;padding:8px 10px;cursor:pointer;color:var(--muted);border-bottom:2px solid transparent;font-size:13px}
.sp-tab.on{color:var(--accent);border-color:var(--accent);font-weight:600}
.sp-x{margin-left:auto;margin-bottom:8px;border:none;background:none;font-size:18px;cursor:pointer;color:var(--muted)}
.sp-body{padding:12px 16px 16px;max-height:min(64vh,560px);overflow:auto}
.sp-q{width:100%;padding:6px 8px;border:1px solid var(--line);border-radius:6px;margin-bottom:8px;box-sizing:border-box}
.sp-faq details{border-bottom:1px solid var(--line);padding:7px 2px}
.sp-faq summary{cursor:pointer;font-weight:600;font-size:13px}
.sp-faq p{margin:6px 0 2px;font-size:13px;line-height:1.6;color:#333}
.sp-none{color:var(--muted);font-size:13px;padding:8px 0}
.sp-help{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.sp-help section{border:1px solid var(--line);border-radius:10px;padding:9px 12px}
.sp-help h3{margin:0 0 4px;font-size:13.5px;color:var(--accent)}
.sp-help ul{margin:0;padding-left:16px}
.sp-help li{font-size:12.5px;line-height:1.6;color:#333}
@media (max-width:600px){.sp-help{grid-template-columns:1fr}}
.sp-keys{width:100%;border-collapse:collapse;font-size:13px}
.sp-keys td{padding:5px 4px;border-bottom:1px solid var(--line)}
.sp-keys td:first-child{width:45%}
.sp-keys kbd{font:12px ui-monospace,Consolas,monospace;background:#f3f4f6;border:1px solid #d6d9de;border-radius:4px;padding:1px 6px}
.sp-form .r{margin:8px 0}
.sp-kind{display:flex;gap:6px}
.sp-kind button{padding:5px 14px;border-radius:14px;border:1px solid var(--line);background:#fff;cursor:pointer;font-size:13px}
.sp-kind button.on{background:var(--accent);border-color:var(--accent);color:#fff}
.sp-form textarea{width:100%;min-height:110px;box-sizing:border-box;padding:6px 8px;border:1px solid var(--line);border-radius:6px;font:inherit;font-size:13px;resize:vertical}
.sp-form .sp-name{flex:1;padding:4px 6px}
.sp-env{font-size:12px;color:var(--muted)}
.sp-btns{display:flex;gap:8px;justify-content:flex-end;margin-top:10px}
.sp-btns button{padding:6px 14px;border-radius:6px;border:1px solid var(--line);background:#fff;cursor:pointer}
.sp-btns .ok{background:var(--accent);border-color:var(--accent);color:#fff}
.sp-att{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.sp-att>button{padding:4px 10px;border-radius:6px;border:1px solid var(--line);background:#fff;cursor:pointer;font-size:13px}
.sp-chip{display:inline-flex;align-items:center;gap:4px;font-size:12px;background:#f3f4f6;border:1px solid #e1e4e8;border-radius:12px;padding:2px 4px 2px 9px;max-width:240px}
.sp-chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sp-chip i{font-style:normal;color:var(--muted)}
.sp-chip button{border:none;background:none;cursor:pointer;color:var(--muted);padding:0 3px}
.sp-form.drop textarea{outline:2px dashed var(--accent)}
.sp-hist{margin-top:16px;font-size:13px}
.sp-hist b{display:block;margin-bottom:4px}
.sp-hist li{display:flex;gap:8px;align-items:center;padding:4px 0;border-bottom:1px solid var(--line);list-style:none}
.sp-hist ul{margin:0;padding:0}
.sp-hist .k{font-size:11px;padding:1px 6px;border-radius:8px;background:#eef2ff;color:#3346a0;flex:none}
.sp-hist .t{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sp-hist .d{color:var(--muted);font-size:11px;flex:none}
.sp-hist button{border:none;background:none;cursor:pointer;color:var(--muted)}
`;
  document.head.appendChild(css);

  const dlg = document.createElement('dialog');
  dlg.id = 'dSupport';
  dlg.innerHTML = `<form method="dialog" onsubmit="return false">
    <div class="sp-head"><h2>サポート</h2>
      <button type="button" class="sp-tab on" data-sp="help">使い方</button>
      <button type="button" class="sp-tab" data-sp="faq">よくある質問</button>
      <button type="button" class="sp-tab" data-sp="keys">ショートカット</button>
      <button type="button" class="sp-tab" data-sp="ask">問い合わせ</button>
      <button type="button" class="sp-x" title="閉じる">×</button></div>
    <div class="sp-body"></div></form>`;
  document.body.appendChild(dlg);
  const body = dlg.querySelector('.sp-body');
  let tab = 'help', kind = '不具合', draft = '', files = [];
  const MAX_FILES = 5, MAX_TOTAL = 10 * 1024 * 1024;   // 1 回 5 つ・合計 10MB まで
  const kb = n => n < 1048576 ? Math.max(1, Math.round(n / 1024)) + 'KB' : (n / 1048576).toFixed(1) + 'MB';
  const readB64 = f => new Promise((ok, ng) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = ng; r.readAsDataURL(f); });
  async function addFiles(list) {
    for (const f of list) {
      if (files.length >= MAX_FILES) { (window.toast || alert)(`添付は ${MAX_FILES} つまでです`); break; }
      if (files.reduce((a, x) => a + x.size, 0) + f.size > MAX_TOTAL) { (window.toast || alert)(`添付は合計 10MB までです（${f.name || '画像'}）`); continue; }
      const name = f.name && f.name !== 'image.png' ? f.name : `画像_${files.length + 1}.png`;
      files.push({ name, type: f.type || 'application/octet-stream', size: f.size, data: await readB64(f) });
    }
    render();
  }

  const env = () => {
    const S = window.S || {};
    return [
      `版: ${typeof APP_INFO !== 'undefined' ? APP_INFO.ver + '（' + APP_INFO.date + '）' : (typeof APP_VER !== 'undefined' ? APP_VER : '-')}`,
      `ブラウザ: ${navigator.userAgent}`,
      `画面: ${innerWidth}×${innerHeight}`,
      `開いているデータ: ${S.pages && S.pages.length ? S.pages.length + ' ページ' : 'なし（一覧）'}`,
    ].join('\n');
  };

  function render() {
    dlg.querySelectorAll('.sp-tab').forEach(b => b.classList.toggle('on', b.dataset.sp === tab));
    if (tab === 'help') {
      body.innerHTML = `<input class="sp-q" type="search" placeholder="機能を探す（例：直線、共有、フォルダ）"><div class="sp-help"></div>`;
      const q = body.querySelector('.sp-q'), list = body.querySelector('.sp-help');
      const draw = () => {
        const w = q.value.trim().toLowerCase();
        const hit = HELP.map(([t, ls]) => [t, w && !t.toLowerCase().includes(w) ? ls.filter(x => x.toLowerCase().includes(w)) : ls]).filter(([, ls]) => ls.length);
        list.innerHTML = hit.length ? hit.map(([t, ls]) => `<section><h3>${h(t)}</h3><ul>${ls.map(x => `<li>${h(x)}</li>`).join('')}</ul></section>`).join('')
          : `<div class="sp-none">見つかりませんでした。「よくある質問」か<a href="#" data-goask>問い合わせ</a>へ。</div>`;
      };
      q.oninput = draw; draw();
    } else if (tab === 'faq') {
      body.innerHTML = `<input class="sp-q" type="search" placeholder="困っていることを入力（例：iPad、保存）"><div class="sp-faq"></div>`;
      const q = body.querySelector('.sp-q'), list = body.querySelector('.sp-faq');
      const draw = () => {
        const w = q.value.trim().toLowerCase();
        const hit = FAQ.filter(([a, b]) => !w || (a + b).toLowerCase().includes(w));
        list.innerHTML = hit.length ? hit.map(([a, b]) => `<details${w ? ' open' : ''}><summary>${h(a)}</summary><p>${h(b)}</p></details>`).join('')
          : `<div class="sp-none">見つかりませんでした。<a href="#" data-goask>問い合わせ</a>から送ってください。</div>`;
      };
      q.oninput = draw; draw();
    } else if (tab === 'keys') {
      body.innerHTML = `<table class="sp-keys">${KEYS.map(([k, v]) => `<tr><td>${k.split(' / ').map(x => `<kbd>${h(x)}</kbd>`).join(' / ')}</td><td>${h(v)}</td></tr>`).join('')}</table>`;
    } else {
      const hist = get(LS_H, []);
      body.innerHTML = `<div class="sp-form">
        <div class="r sp-kind">${KINDS.map(k => `<button type="button" data-kind="${k}" class="${k === kind ? 'on' : ''}">${k}</button>`).join('')}</div>
        <textarea placeholder="使いづらかったところ・困ったこと・ほしい機能">${h(draft)}</textarea>
        <div class="r sp-att"><button type="button" data-att title="画像は貼り付け（Ctrl+V）やドロップでも添付できます">＋ 資料を添付</button><input type="file" class="sp-file" multiple hidden>${files.map((f, i) => `<span class="sp-chip"><span title="${h(f.name)}">${h(f.name)}</span><i>${kb(f.size)}</i><button type="button" data-rmf="${i}" title="外す">×</button></span>`).join('')}</div>
        <div class="r"><label><input type="checkbox" class="sp-addenv" checked> 使っている環境を添える</label> <span class="sp-env" title="${h(env())}">（版・ブラウザ・画面の大きさ）</span></div>
        <div class="r" style="display:flex;align-items:center;gap:8px"><label style="color:var(--muted)">名前（任意）</label><input type="text" class="sp-name" value="${h(localStorage.getItem(LS_NAME) || '')}"></div>
        <div class="sp-btns"><button type="button" data-copy>内容をコピー</button><button type="button" class="ok" data-send>送る</button></div>
        ${hist.length ? `<div class="sp-hist"><b>送った内容（${hist.length}）</b><ul>${hist.map((x, i) => `<li><span class="k">${h(x.kind)}</span><span class="t" title="${h(x.text)}">${h(x.text.split('\n')[0])}</span><span class="d">${h(x.date)}</span><button type="button" data-del="${i}" title="一覧から消す">×</button></li>`).join('')}</ul></div>` : ''}
      </div>`;
      const ta = body.querySelector('textarea'), form = body.querySelector('.sp-form');
      ta.oninput = e => { draft = e.target.value; };
      body.querySelector('.sp-file').onchange = e => addFiles([...e.target.files]);
      ta.onpaste = e => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length) { e.preventDefault(); addFiles(fs); } };
      form.ondragover = e => { e.preventDefault(); form.classList.add('drop'); };
      form.ondragleave = () => form.classList.remove('drop');
      form.ondrop = e => { e.preventDefault(); form.classList.remove('drop'); addFiles([...e.dataTransfer.files]); };
    }
  }

  function compose() {
    const text = draft.trim();
    if (!text) { body.querySelector('textarea').focus(); (window.toast || alert)('内容を入力してください'); return null; }
    const withEnv = body.querySelector('.sp-addenv').checked;
    return { withEnv, subject: `[very goodnote neo] ${kind}：${text.split('\n')[0].slice(0, 40)}`, text: `【${kind}】\n${text}` + (withEnv ? `\n\n---\n${env()}` : '') };
  }
  function record() {
    const hist = get(LS_H, []);
    const d = new Date();
    hist.unshift({ kind, text: draft.trim() + (files.length ? `（添付 ${files.length}）` : ''), date: `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}` });
    put(LS_H, hist.slice(0, 30));
    draft = ''; files = [];
    render();
  }

  dlg.addEventListener('click', async e => {
    const t = e.target.closest('button,a');
    if (!t) { if (e.target === dlg) dlg.close(); return; }
    if (t.classList.contains('sp-x')) return dlg.close();
    if (t.dataset.sp) { tab = t.dataset.sp; return render(); }
    if (t.hasAttribute('data-goask')) { e.preventDefault(); tab = 'ask'; return render(); }
    if (t.dataset.kind) { kind = t.dataset.kind; return render(); }
    if (t.hasAttribute('data-att')) return body.querySelector('.sp-file').click();
    if (t.dataset.rmf != null) { files.splice(+t.dataset.rmf, 1); return render(); }
    if (t.dataset.del != null) { const hst = get(LS_H, []); hst.splice(+t.dataset.del, 1); put(LS_H, hst); return render(); }
    if (t.hasAttribute('data-copy')) {
      const m = compose(); if (!m) return;
      try { await navigator.clipboard.writeText(m.subject + '\n\n' + m.text); } catch { prompt('コピーしてください', m.text); }
      (window.toast || alert)(files.length ? 'コピーしました。添付の資料は別に付けて送ってください' : 'コピーしました。チャットやメールに貼ってください', files.length ? 4000 : undefined);
      record();
    }
    if (t.hasAttribute('data-send')) {
      const m = compose(); if (!m) return;
      const name = body.querySelector('.sp-name').value.trim();
      if (name) localStorage.setItem(LS_NAME, name);
      const S = window.S || {};
      const data = { kind, text: draft.trim(), name, files: files.map(({ name, type, data }) => ({ name, type, data })) };
      if (m.withEnv) Object.assign(data, { ver: typeof APP_INFO !== 'undefined' ? APP_INFO.ver + ' ' + APP_INFO.date : (typeof APP_VER !== 'undefined' ? APP_VER : ''), ua: navigator.userAgent, screen: `${innerWidth}×${innerHeight}`, doc: S.pages && S.pages.length ? S.pages.length + ' ページ' : '一覧' });
      t.disabled = true; t.textContent = '送信中…';
      let ok = false;
      try {
        const r = await fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(data) });
        ok = (await r.json()).ok;
      } catch {}
      t.disabled = false; t.textContent = '送る';
      if (ok) { (window.toast || alert)('送りました。ありがとうございます'); record(); }
      else (window.toast || alert)('送れませんでした。「内容をコピー」でチャットやメールに貼ってください', 4000);
    }
  });

  window.openSupport = (which) => { if (which) tab = which; render(); if (!dlg.open) dlg.showModal(); };

  // ロゴの右（ログイン・つなぐの並び）のボタン
  const btn = document.createElement('button');
  btn.className = 'tb'; btn.id = 'bSupport'; btn.title = 'サポート（使い方・よくある質問・ショートカット・問い合わせ）。F1 でも開きます';
  btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6"/><circle cx="12" cy="17" r=".6" fill="currentColor"/></svg><span class="lbl">サポート</span>';
  btn.onclick = () => window.openSupport();
  const sync = document.getElementById('bSync');
  if (sync) sync.after(btn); else document.querySelector('.bar1')?.appendChild(btn);
  addEventListener('keydown', e => { if (e.key === 'F1') { e.preventDefault(); window.openSupport(); } });
})();
