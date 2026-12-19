TITLE = 'PC：文字の選択・コピー・強調・下線・取消線（保存・開き直し・回転ページ・iPad では表示だけ）'
TIMEOUT = 300
import os, tempfile
import pymupdf
import lib
from lib import sample, open_pdf, page_box, drag

MARKS = "S.pages[%d].anns.filter(a=>a.type==='tmark').map(a=>({kind:a.kind,q:a.q,text:a.text,color:a.color,op:a.opacity,pc:a.pc,n:(a.prims||[]).length}))"
IPAD_UA = ('Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) '
           'Version/17.5 Mobile/15E148 Safari/604.1')


async def scr(pg, idx, x, y):
    """ページ idx の pt → 画面の座標"""
    b = await pg.evaluate(f"(()=>{{const r=pageEl(S.pages[{idx}].id).getBoundingClientRect();return [r.left,r.top,S.zoom]}})()")
    return b[0] + x * b[2], b[1] + y * b[2]


async def drag_pt(pg, idx, a, b, steps=10):
    x0, y0 = await scr(pg, idx, *a)
    x1, y1 = await scr(pg, idx, *b)
    await pg.mouse.move(x0, y0)
    await pg.mouse.down()
    for i in range(1, steps + 1):
        await pg.mouse.move(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps)
        await pg.wait_for_timeout(16)
    await pg.mouse.up()
    await pg.wait_for_timeout(300)


async def run(T):
    pg = await T.page()
    await pg.wait_for_function('!!window.PCX', timeout=20000)
    await open_pdf(pg, sample('jp_text.pdf'), 3)
    await pg.evaluate('setZoom(1.25)')
    await pg.evaluate("scrollToPage(S.pages[0].id)")
    await pg.wait_for_timeout(600)
    # 強調：2 行目の頭から 3 行目の途中まで（行の高さの中ほど）
    await pg.evaluate("setTool('tmhl')")
    await pg.evaluate("PCX.chars(S.pages[0])")   # 文字の位置は Python で読むので、初回は読み終わるのを待つ
    await drag_pt(pg, 0, (61, 126), (150, 150))
    m = await pg.evaluate(MARKS % 0)
    T.ok(len(m) == 1 and m[0]['kind'] == 'hl' and len(m[0]['q']) == 2, '強調：2 行にまたがって付く（行ごとの四角 2 つ）', m)
    if m:
        T.ok(m[0]['text'].startswith('01 柱 C1 の断面算定') and '\n02 柱' in m[0]['text'], '強調：なぞった文字が入る', m[0]['text'])
        q0 = m[0]['q'][0]
        T.ok(abs(q0[0] - 60) < 1.5 and 110 < q0[1] < 126 and 8 < q0[3] < 20, '強調：1 行目の四角が文字の位置', q0)
        T.ok(m[0]['pc'] == 1 and m[0]['n'] == 2, '強調：pc と表示用の形（prims）を持つ', m[0])
    # 下線・取消線
    await pg.evaluate("setTool('tmul')")
    await drag_pt(pg, 0, (61, 198), (140, 198))
    await pg.evaluate("setTool('tmso')")
    await drag_pt(pg, 0, (61, 222), (140, 222))
    m = await pg.evaluate(MARKS % 0)
    T.ok([x['kind'] for x in m] == ['hl', 'ul', 'so'], '下線・取消線：1 つずつ付く', [x['kind'] for x in m])
    # 文字の選択 → 欄からコピー・取消線
    await pg.evaluate("setTool('tsel')")
    await drag_pt(pg, 0, (61, 246), (200, 246))
    bar = await pg.evaluate("!!document.querySelector('.pcx-bar') && document.querySelectorAll('.pcx-sel i').length")
    T.ok(bar == 1, '文字の選択：選んだ所が青く出て、小さな欄が出る', bar)
    await pg.keyboard.press('Control+c')
    await pg.wait_for_timeout(200)
    toast = await pg.evaluate("document.getElementById('toast').textContent")
    T.ok('文字をコピーしました' in toast, '文字の選択：Ctrl+C でコピー', toast)
    bx = await pg.evaluate("(()=>{const r=document.querySelector('.pcx-bar button[data-a=tmul]').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()")
    await pg.mouse.click(*bx)
    await pg.wait_for_timeout(300)
    m = await pg.evaluate(MARKS % 0)
    T.ok(len(m) == 4 and m[3]['kind'] == 'ul' and m[3]['text'].startswith('06 柱'), '文字の選択：欄の「下線」で付く', m[3:] if len(m) > 3 else m)
    T.ok(not await pg.evaluate("!!document.querySelector('.pcx-sel')"), '文字の選択：付けたら選択は消える')
    # 元に戻す
    await pg.keyboard.press('Control+z')
    await pg.wait_for_timeout(300)
    T.ok(len(await pg.evaluate(MARKS % 0)) == 3, '元に戻す：最後の下線が消える')
    # 選んで動かす（選択の道具）
    await pg.evaluate("setTool('select')")
    q_before = (await pg.evaluate(MARKS % 0))[1]['q'][0]
    x, y = await scr(pg, 0, q_before[0] + 20, q_before[1] + q_before[3] * 0.9)
    await drag(pg, [(x, y), (x + 30, y + 25)]) if False else None
    await pg.mouse.move(x, y); await pg.mouse.down()
    for i in range(1, 9):
        await pg.mouse.move(x + 30 * i / 8, y + 25 * i / 8); await pg.wait_for_timeout(16)
    await pg.mouse.up(); await pg.wait_for_timeout(300)
    q_after = (await pg.evaluate(MARKS % 0))[1]['q'][0]
    z = await pg.evaluate('S.zoom')
    T.ok(abs(q_after[0] - q_before[0] - 30 / z) < 1.5 and abs(q_after[1] - q_before[1] - 25 / z) < 1.5, '選択の道具：つかんで動かすと四角も動く', [q_before, q_after])
    await pg.keyboard.press('Control+z'); await pg.wait_for_timeout(300)
    T.ok(not pg.errs, 'エラーなし', pg.errs[:3])

    # 注釈として保存 → 他のソフトから見た形
    data = await lib.export_pdf(pg, 'annot')
    d = pymupdf.open(stream=data, filetype='pdf')
    pg0 = d[0]
    an = list(pg0.annots())
    ty = sorted(a.type[1] for a in an if (a.info or {}).get('subject', '').startswith('vgn:tmark'))
    T.ok(ty == ['Highlight', 'StrikeOut', 'Underline'], '注釈として保存：Highlight・Underline・StrikeOut 注釈', ty)
    hl = [a for a in an if a.type[1] == 'Highlight']
    if hl:
        T.ok(len(hl[0].vertices) == 8, '注釈として保存：強調は行ごとの QuadPoints（2 行＝8 点）', len(hl[0].vertices))
        got = pg0.get_textbox(hl[0].rect)
        T.ok('01 柱 C1' in got, '注釈として保存：強調の位置に元の文字がある', got[:40])
        T.ok((hl[0].info or {}).get('content', '').startswith('01 柱'), '注釈として保存：内容に文字が入る')
    # 平らに保存
    flat = pymupdf.open(stream=await lib.export_pdf(pg, 'flat'), filetype='pdf')
    f0 = flat[0]
    fills = [x for x in f0.get_drawings() if x.get('fill') and (x.get('fill_opacity') or 1) < 0.9]
    T.ok(len(fills) >= 2, '平らに保存：強調は半透明の塗り（行ごと）', len(fills))
    T.ok(len(list(f0.annots())) == 0, '平らに保存：注釈は残らない')

    # 開き直すと文字の注釈に戻る
    tmp = os.path.join(tempfile.mkdtemp(), 'tm_back.pdf')
    open(tmp, 'wb').write(data)
    await open_pdf(pg, tmp, 3)
    m2 = await pg.evaluate(MARKS % 0)
    T.ok([x['kind'] for x in m2] == ['hl', 'ul', 'so'], '開き直し：強調・下線・取消線に戻る', [x['kind'] for x in m2])
    if len(m2) == 3 and len(m) >= 3:
        dq = max(abs(a - b) for x, y in zip(m[:3], m2) for qa, qb in zip(x['q'], y['q']) for a, b in zip(qa, qb))
        T.ok(dq < 1.0, '開き直し：位置のずれ 1pt 未満', round(dq, 3))
        T.ok(m2[0]['text'] == m[0]['text'], '開き直し：文字も戻る')

    # 回転したページ（/Rotate 90）
    await open_pdf(pg, sample('rotate90.pdf'))
    await pg.evaluate("setTool('tmhl')")
    await pg.evaluate("PCX.chars(S.pages[0])")
    words = await pg.evaluate("call('chars',{src:S.pages[0].src,index:S.pages[0].index,rot:S.pages[0].rot})")
    if words and words[0]:
        ln = words[0]
        c0, c1 = ln[0], ln[min(len(ln) - 1, 5)]
        await drag_pt(pg, 0, ((c0[0] + c0[2]) / 2, (c0[1] + c0[3]) / 2), ((c1[0] + c1[2]) / 2, (c1[1] + c1[3]) / 2))
        m = await pg.evaluate(MARKS % 0)
        want = ''.join(c[4] for c in ln[:min(len(ln), 6)])
        T.ok(len(m) == 1 and m[0]['text'].replace('\n', '') == want.rstrip(), '回転ページ：なぞった文字に付く', [m[:1], want])
        d = pymupdf.open(stream=await lib.export_pdf(pg, 'annot'), filetype='pdf')
        r0 = d[0]
        hl = [a for a in r0.annots() if a.type[1] == 'Highlight']
        got = r0.get_textbox(hl[0].rect).replace('\n', '') if hl else ''
        T.ok(hl and want.strip()[:3] in got, '回転ページ：保存した強調の下に同じ文字', [got[:30], want])
    else:
        T.ok(False, '回転ページ：文字が読めない', words)

    # iPad：開き直したファイルは表示だけ
    wk = await T.webkit()
    ctx = await wk.new_context(viewport={'width': 1024, 'height': 1300}, device_scale_factor=2, has_touch=True, is_mobile=True, user_agent=IPAD_UA)
    T._ctxs.append(ctx)
    ip = await ctx.new_page(); ip.errs = []
    ip.on('pageerror', lambda e: ip.errs.append(str(e)))
    await lib.goto_app(ip)
    await open_pdf(ip, tmp, 3)
    info = await ip.evaluate("""(()=>{const a=S.pages[0].anns.filter(a=>a.type==='tmark');const d=[...document.querySelectorAll('.ann.tmark')];
      return {n:a.length, prims:a.map(x=>(x.prims||[]).length), el:d.length, pe:d.map(e=>getComputedStyle(e).pointerEvents), svg:d.map(e=>e.querySelectorAll('svg rect,svg polyline').length), pcx:!!window.PCX}})()""")
    T.ok(info['n'] == 3 and info['el'] == 3 and all(info['svg']) and not info['pcx'], 'iPad：開き直した文字の注釈を表示する', info)
    T.ok(all(x == 'none' for x in info['pe']), 'iPad：選べない（表示だけ）', info['pe'])
    d = pymupdf.open(stream=await lib.export_pdf(ip, 'annot'), filetype='pdf')
    i0 = d[0]
    ty = sorted(a.type[1] for a in i0.annots() if (a.info or {}).get('subject', '').startswith('vgn:tmark'))
    T.ok(ty == ['Highlight', 'StrikeOut', 'Underline'], 'iPad：保存しても文字の注釈のまま残る', ty)
    T.ok(not ip.errs, 'iPad：エラーなし', ip.errs[:3])
