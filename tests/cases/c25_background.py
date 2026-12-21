TITLE = 'PC：背景（ページの紙の色、乗算で重ねる、選べない、見ているページ・すべて、外す、回転・トリミング・白紙・スキャン・墨消し、iPad では表示だけ）'
TIMEOUT = 240
import os, sys
import pymupdf
import lib
from lib import sample, open_pdf

IPAD_UA = ('Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) '
           'Version/17.5 Mobile/15E148 Safari/604.1')
BG = "S.pages.map(p=>p.anns.filter(a=>a.type==='pbg').map(a=>a.fill))"
COL = (227, 242, 253)   # #e3f2fd


def near(a, b, t=2):
    return all(abs(x - y) <= t for x, y in zip(a, b))


def mul(px):
    """乗算の結果"""
    return tuple(round(v * c / 255) for v, c in zip(px, COL))


def text_pixel(page, pix):
    """文字の所で一番暗い画素の位置（背景なしの PDF で探す、72dpi）"""
    best = None
    for w in page.get_text('words')[:12]:
        for x in range(int(w[0]), int(w[2])):
            for y in range(int(w[1]), int(w[3])):
                v = sum(pix.pixel(x, y))
                if best is None or v < best[0]:
                    best = (v, x, y)
    return best


async def lasso_none(pg, idx):
    """ページの真ん中を投げ縄で囲む。真ん中に置いた四角（対照）は選ばれ、背景は選ばれないこと。"""
    await pg.evaluate("""(i=>{const p=S.pages[i];const [w,h]=vis(p);p.anns.push({id:'lc1',type:'rect',x:w/2-20,y:h/2-20,w:40,h:40,color:'#ff0000',width:2});renderAll();
      pageEl(p.id).scrollIntoView({block:'center'})})""", idx)
    await pg.wait_for_timeout(400)
    c = await pg.evaluate("""(i=>{const r=pageEl(S.pages[i].id).getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})""", idx)
    await pg.evaluate("setTool('lasso')")
    pts = [(c[0] - 120, c[1] - 120), (c[0] + 120, c[1] - 120), (c[0] + 120, c[1] + 120), (c[0] - 120, c[1] + 120), (c[0] - 121, c[1] - 119)]
    await pg.mouse.move(*pts[0]); await pg.mouse.down()
    for x, y in pts[1:]:
        await pg.mouse.move(x, y, steps=8)
    await pg.mouse.up(); await pg.wait_for_timeout(400)
    ids = await pg.evaluate("[...document.querySelectorAll('.layer > .ann.lsel')].map(d=>d.dataset.aid)")
    await pg.keyboard.press('Escape')
    await pg.evaluate("(i=>{const p=S.pages[i];p.anns=p.anns.filter(a=>a.id!=='lc1');setTool('select');renderAll()})", idx)
    await pg.wait_for_timeout(200)
    return ids


FIT = """(id=>{const d=document.querySelector(id);if(!d)return null;const q=d.closest('.page').getBoundingClientRect(),r=d.getBoundingClientRect();
  return [getComputedStyle(d).pointerEvents,getComputedStyle(d).mixBlendMode,getComputedStyle(d).backgroundColor,
    Math.abs(r.width-q.width)<2&&Math.abs(r.height-q.height)<2&&Math.abs(r.left-q.left)<2&&Math.abs(r.top-q.top)<2]})"""


async def run(T):
    pg = await T.page()
    await pg.wait_for_function('!!window.PCX', timeout=20000)
    await open_pdf(pg, sample('jp_text.pdf'), 3)
    base = {m: pymupdf.open(stream=await lib.export_pdf(pg, m), filetype='pdf') for m in ('flat', 'annot')}
    await pg.evaluate("scrollToPage(S.pages[1].id)"); await pg.wait_for_timeout(500)
    T.ok(await pg.evaluate("[...document.querySelectorAll('#moreMenu [data-sec=pcedit] button')].some(b=>b.textContent.includes('背景'))"), 'メニューに「背景…」')
    await pg.evaluate("PCX.openBg()")
    await pg.evaluate("document.querySelector('#pcxBg [data-c]').value='#ffe0b2'")
    await pg.click('#pcxBg [data-set]'); await pg.wait_for_timeout(300)
    b = await pg.evaluate(BG)
    cur = await pg.evaluate("S.pages.findIndex(p=>p.id===S.cur)")
    T.ok(sum(len(x) for x in b) == 1 and b[cur] == ['#ffe0b2'], '見ているページだけに付く', [b, cur])
    st = await pg.evaluate(FIT, '.ann.pbg')
    T.ok(st == ['none', 'multiply', 'rgb(255, 224, 178)', True], '画面：ページ全体に乗算で重ね、選べない', st)
    bx = await lib.page_box(pg, cur)
    await pg.evaluate("setTool('select')")
    await pg.mouse.click(bx[0] + 30, bx[1] + 30); await pg.wait_for_timeout(200)
    T.ok(await pg.evaluate("!S.sel || !S.pages.some(p=>p.anns.some(a=>a.id===S.sel.aid&&a.type==='pbg'))"), 'クリックしても選ばれない')
    ids = await lasso_none(pg, cur)
    T.ok(ids == ['lc1'], '投げ縄でも選ばれない（同じ所の四角は選ばれる）', ids)
    # すべてのページ（前の色は置き換え）＋ 3 ページ目をトリミング
    await pg.evaluate("PCX.crop([S.pages[2]], [40, 60, 400, 500])"); await pg.wait_for_timeout(800)
    await pg.evaluate("PCX.openBg()")
    await pg.check('#pcxBg [name=pbgp][value=all]')
    await pg.evaluate("document.querySelector('#pcxBg [data-c]').value='#e3f2fd'")
    await pg.click('#pcxBg [data-set]'); await pg.wait_for_timeout(300)
    b = await pg.evaluate(BG)
    T.ok(b == [['#e3f2fd']] * 3, 'すべてのページ：1 ページに 1 つずつ（前の色は置き換え）', b)
    T.ok(await pg.evaluate("S.dirty===true"), '変更ありになる')
    await pg.evaluate("scrollToPage(S.pages[0].id)"); await pg.wait_for_timeout(600)
    await pg.screenshot(path=os.path.join(os.path.dirname(__file__), '..', 'out', 'c25_screen.png'))   # 目で見る用
    for mode in ('flat', 'annot'):
        d = pymupdf.open(stream=await lib.export_pdf(pg, mode), filetype='pdf')
        p0, b0 = d[0], base[mode][0]
        pix, bpx = p0.get_pixmap(dpi=72), b0.get_pixmap(dpi=72)
        cs = [pix.pixel(3, 3), pix.pixel(pix.width - 4, pix.height - 4)]
        T.ok(all(near(c, COL) for c in cs), f'{mode}：余白が指定の色', cs)
        v, x, y = text_pixel(b0, bpx)
        T.ok(near(pix.pixel(x, y), bpx.pixel(x, y), 8), f'{mode}：文字の色は残る（背景で埋まらない）', [bpx.pixel(x, y), pix.pixel(x, y)])
        T.ok(p0.get_text() == b0.get_text(), f'{mode}：文字を抽出できる（背景なしと同じ）')
        p2 = d[2]
        c2 = p2.get_pixmap(dpi=72).pixel(2, 2)
        T.ok(abs(p2.rect.width - 360) < 1 and abs(p2.rect.height - 440) < 1 and near(c2, COL),
             f'{mode}：トリミングしたページも全体に付く', [list(p2.rect), c2])
        T.ok(len(list(p0.annots())) == len(list(b0.annots())), f'{mode}：背景は注釈にならない（平らに入る）')
    # 墨消しと一緒
    await pg.evaluate("(()=>{const p=S.pages[0];p.anns.push({id:'rd1',type:'redact',pc:1,x:50,y:50,w:100,h:40,fill:'#000000'});renderAll()})()")
    d = pymupdf.open(stream=await lib.export_pdf(pg, 'flat'), filetype='pdf')
    pix = d[0].get_pixmap(dpi=72)
    T.ok(near(pix.pixel(3, 3), COL) and sum(pix.pixel(100, 70)) < 30, '墨消しと一緒でも背景が消えない（墨消しは黒のまま）', [pix.pixel(3, 3), pix.pixel(100, 70)])
    await pg.evaluate("(()=>{const p=S.pages[0];p.anns=p.anns.filter(a=>a.id!=='rd1');renderAll()})()")
    # 外す・元に戻す
    await pg.evaluate("PCX.openBg()")
    await pg.check('#pcxBg [name=pbgp][value=all]')
    await pg.click('#pcxBg [data-del]'); await pg.wait_for_timeout(300)
    T.ok(await pg.evaluate(BG) == [[], [], []], '外す：すべてのページから外れる')
    await pg.keyboard.press('Control+z'); await pg.wait_for_timeout(300)
    T.ok(await pg.evaluate(BG) == [['#e3f2fd']] * 3, '元に戻せる')
    T.ok(not pg.errs, 'エラーなし', pg.errs[:3])

    # 回転・トリミング（cropbox）・スキャン・白紙：保存の処理（pdfcore.py）を直接
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
    import pdfcore
    A = [{'type': 'pbg', 'pc': 1, 'x': 0, 'y': 0, 'w': 1, 'h': 1, 'fill': '#e3f2fd'}]
    for name in ('rotate90.pdf', 'cropbox.pdf', 'scan.pdf', 'blank'):
        if name == 'blank':
            src = pymupdf.open(); src.new_page(width=595, height=842)
        else:
            src = pymupdf.open(sample(name))
        bpx = src[0].get_pixmap(dpi=36)
        txt = src[0].get_text()
        pdfcore.apply_annotations(src[0], A)
        out = pymupdf.open(stream=src.tobytes(), filetype='pdf')
        pix = out[0].get_pixmap(dpi=36)
        pts = [(1, 1), (pix.width - 2, pix.height - 2), (pix.width // 2, 1)]
        ok = all(near(pix.pixel(x, y), mul(bpx.pixel(x, y)), 3) for x, y in pts)
        dk0 = min(sum(bpx.pixel(x, y)) for x in range(0, bpx.width, 2) for y in range(0, bpx.height, 2))
        dk1 = min(sum(pix.pixel(x, y)) for x in range(0, pix.width, 2) for y in range(0, pix.height, 2))
        T.ok(ok and dk1 <= dk0 + 6 and out[0].get_text() == txt and (pix.width, pix.height) == (bpx.width, bpx.height),
             f'{name}：ページ全体が乗算の色、暗い所は暗いまま、文字・大きさ同じ', [[pix.pixel(x, y) for x, y in pts], dk0, dk1])

    # iPad：表示だけ（pc.js を読まない）、回転してもページ全体
    wk = await T.webkit()
    ctx = await wk.new_context(viewport={'width': 1024, 'height': 1300}, device_scale_factor=2, has_touch=True, is_mobile=True, user_agent=IPAD_UA)
    T._ctxs.append(ctx)
    ip = await ctx.new_page(); ip.errs = []
    ip.on('pageerror', lambda e: ip.errs.append(str(e)))
    await lib.goto_app(ip)
    await open_pdf(ip, sample('jp_text.pdf'), 3)
    T.ok(await ip.evaluate("!window.PCX"), 'iPad：pc.js を読まない')
    await ip.evaluate("(()=>{const p=S.pages[0];const [w,h]=vis(p);p.anns.unshift({id:'bg1',type:'pbg',pc:1,x:0,y:0,w,h,fill:'#e3f2fd'});renderAll()})()")
    await ip.wait_for_timeout(500)
    sel = '.ann[data-aid=bg1]'
    st = await ip.evaluate(FIT, sel)
    T.ok(st == ['none', 'multiply', 'rgb(227, 242, 253)', True], 'iPad：背景を表示し、選べない', st)
    ids = await lasso_none(ip, 0)
    T.ok(ids == ['lc1'], 'iPad：投げ縄でも選ばれない（同じ所の四角は選ばれる）', ids)
    await ip.evaluate("S.selPages=new Set([S.pages[0].id]);rotatePages(90)"); await ip.wait_for_timeout(800)
    st = await ip.evaluate(FIT, sel)
    T.ok(st == ['none', 'multiply', 'rgb(227, 242, 253)', True], 'iPad：回転してもページ全体を覆う', st)
    d = pymupdf.open(stream=await lib.export_pdf(ip, 'flat'), filetype='pdf')
    pix = d[0].get_pixmap(dpi=36)
    T.ok(d[0].rect.width > d[0].rect.height and near(pix.pixel(1, 1), COL) and near(pix.pixel(pix.width - 2, pix.height - 2), COL) and '柱' in d[0].get_text(),
         'iPad：回転して保存しても背景が全体に入る', [list(d[0].rect), pix.pixel(1, 1), pix.pixel(pix.width - 2, pix.height - 2)])
    T.ok(not ip.errs, 'iPad：エラーなし', ip.errs[:3])
