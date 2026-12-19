TITLE = 'PC：周長・折れ線・多角形（クリックで頂点・ダブルクリックで確定、縮尺、保存・開き直し、iPad では表示だけ）'
TIMEOUT = 240
import os, tempfile
import pymupdf
import lib
from lib import sample, open_pdf

PS = "S.pages[0].anns.filter(a=>a.type==='pshape').map(a=>({kind:a.kind,pts:a.points,label:a.label,fill:a.fill,ratio:a.ratio,n:(a.prims||[]).length}))"
IPAD_UA = ('Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) '
           'Version/17.5 Mobile/15E148 Safari/604.1')


async def scr(pg, x, y):
    r = await pg.evaluate("(()=>{const r=pageEl(S.pages[0].id).getBoundingClientRect();return [r.left,r.top,S.zoom]})()")
    return r[0] + x * r[2], r[1] + y * r[2]


async def clicks(pg, pts, finish='dbl'):
    for i, (x, y) in enumerate(pts):
        sx, sy = await scr(pg, x, y)
        if i == len(pts) - 1 and finish == 'dbl':
            await pg.mouse.dblclick(sx, sy)
        else:
            await pg.mouse.click(sx, sy)
        await pg.wait_for_timeout(80)
    if finish == 'enter':
        await pg.keyboard.press('Enter')
    await pg.wait_for_timeout(300)


async def run(T):
    pg = await T.page()
    await pg.wait_for_function('!!window.PCX', timeout=20000)
    await open_pdf(pg, sample('jp_text.pdf'), 3)
    await pg.evaluate('setZoom(1)'); await pg.wait_for_timeout(300)
    await pg.evaluate("scrollToPage(S.pages[0].id)"); await pg.wait_for_timeout(500)
    await pg.evaluate("setPageRatio(S.pages[0], 100, '試験')")   # 縮尺 1/100
    # 周長：100pt 四方の正方形 → 400pt × 0.3528 mm/pt × 100 = 14,111 mm
    await pg.evaluate("setTool('psperim')")
    await clicks(pg, [(100, 300), (200, 300), (200, 400), (100, 400)])
    m = await pg.evaluate(PS)
    T.ok(len(m) == 1 and m[0]['kind'] == 'perim' and len(m[0]['pts']) == 4, '周長：4 点の多角形（ダブルクリックの 2 点目は 1 つにまとめる）', m)
    if m:
        T.ok(m[0]['label'] == '周長 14,111 mm', '周長：縮尺 1/100 で 14,111 mm', m[0]['label'])
    # 縮尺を直すと周長も直る
    await pg.evaluate("setPageRatio(S.pages[0], 50, '試験')")
    await pg.wait_for_timeout(200)
    m = await pg.evaluate(PS)
    T.ok(m and m[0]['label'] == '周長 7,056 mm', '周長：縮尺を 1/50 に直すと 7,056 mm', m and m[0]['label'])
    # 折れ線（Enter で確定）・Backspace で 1 点戻す
    await pg.evaluate("setTool('psline')")
    sx, sy = await scr(pg, 300, 300); await pg.mouse.click(sx, sy)
    sx, sy = await scr(pg, 350, 380); await pg.mouse.click(sx, sy)
    sx, sy = await scr(pg, 999, 999)
    sx, sy = await scr(pg, 420, 310); await pg.mouse.click(sx, sy)
    await pg.keyboard.press('Backspace')
    sx, sy = await scr(pg, 450, 300); await pg.mouse.click(sx, sy)
    await pg.keyboard.press('Enter'); await pg.wait_for_timeout(300)
    m = await pg.evaluate(PS)
    T.ok(len(m) == 2 and m[1]['kind'] == 'pline' and len(m[1]['pts']) == 3 and abs(m[1]['pts'][2][0] - 450) < 1, '折れ線：Enter で確定、Backspace で 1 点戻す', m[1:] if len(m) > 1 else m)
    # Esc でやめる
    await pg.evaluate("setTool('psgon')")
    await clicks(pg, [(300, 420), (400, 420)], finish=None)
    await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
    T.ok(len(await pg.evaluate(PS)) == 2, '多角形：Esc でやめると何も付かない')
    await pg.evaluate("S.styles.psgon.fill='#cce0ff'")
    await clicks(pg, [(300, 420), (400, 420), (350, 500)])
    m = await pg.evaluate(PS)
    T.ok(len(m) == 3 and m[2]['kind'] == 'pgon' and m[2]['fill'] == '#cce0ff', '多角形：塗りつきで付く', m[2:] if len(m) > 2 else m)
    # 選んで動かす
    await pg.evaluate("setTool('select')")
    sx, sy = await scr(pg, 350, 440)
    await pg.mouse.move(sx, sy); await pg.mouse.down()
    for i in range(1, 9):
        await pg.mouse.move(sx + 20 * i / 8, sy + 10 * i / 8); await pg.wait_for_timeout(16)
    await pg.mouse.up(); await pg.wait_for_timeout(300)
    z = await pg.evaluate('S.zoom')
    p0 = (await pg.evaluate(PS))[2]['pts'][0]
    T.ok(abs(p0[0] - 300 - 20 / z) < 1 and abs(p0[1] - 420 - 10 / z) < 1, '選択の道具：つかんで動かすと頂点も動く', p0)
    await pg.keyboard.press('Control+z'); await pg.wait_for_timeout(300)
    T.ok(not pg.errs, 'エラーなし', pg.errs[:3])

    data = await lib.export_pdf(pg, 'annot')
    d = pymupdf.open(stream=data, filetype='pdf'); a0 = d[0]
    an = [(a.type[1], (a.info or {}).get('subject'), (a.info or {}).get('content'), len(a.vertices or [])) for a in a0.annots() if (a.info or {}).get('subject', '').startswith('vgn:pshape') and a.type[1] != 'FreeText']
    T.ok(sorted(x[0] for x in an) == ['PolyLine', 'Polygon', 'Polygon'], '注釈として保存：Polygon・PolyLine 注釈', an)
    T.ok(any(x[2] == '周長 7,056 mm' for x in an), '注釈として保存：周長は内容に測った値', an)
    flat = pymupdf.open(stream=await lib.export_pdf(pg, 'flat'), filetype='pdf'); f0 = flat[0]
    T.ok('周長 7,056 mm' in f0.get_text(), '平らに保存：測った値が文字で入る')
    tmp = os.path.join(tempfile.mkdtemp(), 'ps_back.pdf'); open(tmp, 'wb').write(data)
    await open_pdf(pg, tmp, 3)
    m2 = await pg.evaluate(PS)
    T.ok(sorted(x['kind'] for x in m2) == ['perim', 'pgon', 'pline'], '開き直し：周長・折れ線・多角形に戻る', m2)
    pm = [x for x in m2 if x['kind'] == 'perim']
    T.ok(pm and pm[0]['label'] == '周長 7,056 mm' and pm[0]['ratio'] == 50, '開き直し：周長の値と縮尺（1/50）も戻る', pm[:1])
    T.ok(await pg.evaluate("!!document.querySelector('.ann.pshape text') && [...document.querySelectorAll('.ann.pshape text')].length===1"), '開き直し：値の文字は二重にならない')

    wk = await T.webkit()
    ctx = await wk.new_context(viewport={'width': 1024, 'height': 1300}, device_scale_factor=2, has_touch=True, is_mobile=True, user_agent=IPAD_UA)
    T._ctxs.append(ctx)
    ip = await ctx.new_page(); ip.errs = []
    ip.on('pageerror', lambda e: ip.errs.append(str(e)))
    await lib.goto_app(ip)
    await open_pdf(ip, tmp, 3)
    info = await ip.evaluate("""(()=>{const d=[...document.querySelectorAll('.ann.pshape')];return {n:d.length, pe:d.map(e=>getComputedStyle(e).pointerEvents), txt:[...document.querySelectorAll('.ann.pshape text')].map(t=>t.textContent)}})()""")
    T.ok(info['n'] == 3 and all(x == 'none' for x in info['pe']) and info['txt'] == ['周長 7,056 mm'], 'iPad：表示だけ（周長の値も出る）', info)
    T.ok(not ip.errs, 'iPad：エラーなし', ip.errs[:3])
