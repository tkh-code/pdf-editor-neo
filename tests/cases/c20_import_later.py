TITLE = '注釈のある PDF：PDF.js で先に出し、注釈は後から書き込みに取り込む（iPad 相当・PC、二重に出ない、自動保存）'
TIMEOUT = 300
import os, time
import pymupdf
import lib
from lib import sample

IPAD_UA = ('Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) '
           'Version/17.5 Mobile/15E148 Safari/604.1')
FIRST = "S.pages.length>0 && (()=>{const el=pageEl(S.pages[0].id);return !!el && !!el.querySelector('canvas.pgc, img[src]')})()"


def make_pdf():
    path = os.path.join(lib.HERE if hasattr(lib, 'HERE') else os.path.dirname(os.path.abspath(lib.__file__)), 'out', 'imp_later.pdf')
    d = pymupdf.open(sample('p100.pdf'))
    for i in (0, 1, 50):
        p = d[i]
        a = p.add_underline_annot(pymupdf.Rect(60, 100, 300, 114)); a.update()
        a = p.add_strikeout_annot(pymupdf.Rect(60, 130, 300, 144)); a.update()
        a = p.add_polygon_annot([(100, 300), (200, 300), (150, 380)]); a.set_colors(stroke=(1, 0, 0)); a.update()
        a = p.add_rect_annot(pymupdf.Rect(300, 300, 400, 350)); a.set_colors(stroke=(0, 0, 1)); a.update()
    d.save(path)
    return path


async def one(T, pg, tag, path):
    t0 = time.time()
    await pg.set_input_files('#fOpen', path)
    await pg.wait_for_function(FIRST, timeout=120000, polling=50)
    t_first = time.time() - t0
    pend = await pg.evaluate('window.PJ_PENDING')
    await pg.wait_for_function("!(window.PJ_PENDING > 0)", timeout=120000)
    t_imp = time.time() - t0
    T.perf(f'{tag}：1 ページ目が出るまで', round(t_first * 1000), 'ms')
    T.perf(f'{tag}：注釈を取り込み終わるまで', round(t_imp * 1000), 'ms')
    T.ok(pend == 1, f'{tag}：1 ページ目が出た時点では取り込みは後ろで進行中（先に表示）', pend)
    n = await pg.evaluate("S.pages.reduce((n,p)=>n+p.anns.length,0)")
    kinds = await pg.evaluate("[...new Set(S.pages[0].anns.map(a=>a.type+(a.kind?':'+a.kind:'')))].sort()")
    T.ok(n == 12 and kinds == ['pshape:pgon', 'rect', 'tmark:so', 'tmark:ul'], f'{tag}：注釈 12 件が書き込みになる', [n, kinds])
    # 差し替えた PDF には取り込んだ注釈が残っていない（二重に出ない）
    left = await pg.evaluate("""(async()=>{const o=PJ.src.get(S.pages[0].src);const pg=await o.doc.getPage(1);const an=await pg.getAnnotations();return [an.filter(a=>PJ_IMPORT.has(a.subtype)).length, o.annMode]})()""")
    T.ok(left[0] == 0, f'{tag}：差し替えた PDF に取り込んだ注釈は残らない（二重に出ない）', left)
    T.ok(await pg.evaluate("S.pages.every(p=>p.src===S.pages[0].src)"), f'{tag}：全ページが差し替えた PDF を使う')
    T.ok(await pg.evaluate("!!NBX.AS.files.get(S.pages[0].src)"), f'{tag}：自動保存に差し替えた PDF が登録される')
    T.ok(not pg.errs, f'{tag}：エラーなし', pg.errs[:3])
    return t_first


async def run(T):
    path = make_pdf()
    pg = await T.page()
    await one(T, pg, 'PC', path)
    # 保存して開き直しても二重にならない
    data = await lib.export_pdf(pg, 'annot')
    p2 = path.replace('.pdf', '_saved.pdf'); open(p2, 'wb').write(data)
    await lib.open_pdf(pg, p2)
    n = await pg.evaluate("S.pages.reduce((n,p)=>n+p.anns.length,0)")
    T.ok(n == 12, 'PC：注釈として保存して開き直しても 12 件（二重にならない）', n)
    wk = await T.webkit()
    ctx = await wk.new_context(viewport={'width': 1024, 'height': 1300}, device_scale_factor=2, has_touch=True, is_mobile=True, user_agent=IPAD_UA)
    T._ctxs.append(ctx)
    ip = await ctx.new_page(); ip.errs = []
    ip.on('pageerror', lambda e: ip.errs.append(str(e)))
    await lib.goto_app(ip)
    await one(T, ip, 'iPad', path)
