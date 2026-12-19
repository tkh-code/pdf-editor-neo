TITLE = 'PC：墨消し（囲む・文字を選んで、保存後に文字・画像が本当に消える、注釈として保存でも、iPad では表示だけ）'
TIMEOUT = 240
import os, tempfile
import pymupdf
import lib
from lib import sample, open_pdf

IPAD_UA = ('Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) '
           'Version/17.5 Mobile/15E148 Safari/604.1')


async def drag_pt(pg, a, b, steps=10):
    r = await pg.evaluate("(()=>{const r=pageEl(S.pages[0].id).getBoundingClientRect();return [r.left,r.top,S.zoom]})()")
    x0, y0, x1, y1 = r[0] + a[0] * r[2], r[1] + a[1] * r[2], r[0] + b[0] * r[2], r[1] + b[1] * r[2]
    await pg.mouse.move(x0, y0); await pg.mouse.down()
    for i in range(1, steps + 1):
        await pg.mouse.move(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps); await pg.wait_for_timeout(16)
    await pg.mouse.up(); await pg.wait_for_timeout(300)


def lines_of(page):
    return [l.strip() for l in page.get_text().splitlines() if l.strip()]


async def run(T):
    pg = await T.page()
    await pg.wait_for_function('!!window.PCX', timeout=20000)
    await open_pdf(pg, sample('jp_text.pdf'), 3)
    await pg.evaluate('setZoom(1)'); await pg.evaluate("scrollToPage(S.pages[0].id)"); await pg.wait_for_timeout(500)
    src_lines = lines_of(pymupdf.open(sample('jp_text.pdf'))[0])
    l03 = next(l for l in src_lines if l.startswith('03 '))
    l05 = next(l for l in src_lines if l.startswith('05 '))
    # 囲んで墨消し：03 の行の全体
    await pg.evaluate("setTool('pcredact')")
    T.ok(await pg.evaluate("!!document.querySelector('#tbox [data-tool=pcredact]')"), '道具箱の「PDF 編集」に「墨消し」')
    await drag_pt(pg, (55, 166), (330, 181))
    # 文字を選んで墨消し：05 の行の頭から「断面」まで
    await pg.evaluate("setTool('tsel')")
    await pg.evaluate("PCX.chars(S.pages[0])")
    await drag_pt(pg, (61, 222), (150, 222))
    bx = await pg.evaluate("(()=>{const b=document.querySelector('.pcx-bar button[data-a=redact]');if(!b)return null;const r=b.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()")
    T.ok(bx is not None, '文字の選択の欄に「墨消し」')
    if bx:
        await pg.mouse.click(*bx); await pg.wait_for_timeout(300)
    rd = await pg.evaluate("S.pages[0].anns.filter(a=>a.type==='redact').map(a=>[a.x,a.y,a.w,a.h,a.pc])")
    T.ok(len(rd) == 2 and all(x[4] == 1 for x in rd), '墨消し：2 か所（pc つき）', rd)
    T.ok(await pg.evaluate("[...document.querySelectorAll('.ann.redact')].every(d=>getComputedStyle(d).backgroundColor==='rgb(0, 0, 0)')"), '画面では黒く塗る')
    T.ok(not pg.errs, 'エラーなし', pg.errs[:3])
    for mode in ('flat', 'annot'):
        d = pymupdf.open(stream=await lib.export_pdf(pg, mode), filetype='pdf')
        p0 = d[0]
        txt = p0.get_text()
        T.ok(l03 not in txt and '03 柱' not in txt, f'{mode}：囲んだ行の文字が PDF から消える', [l for l in lines_of(p0) if l.startswith('0')][:4])
        got05 = next((l for l in lines_of(p0) if '検定比 0.54' in l), '')
        T.ok('05 柱' not in txt and got05 and '検定比 0.54' in got05, f'{mode}：選んだ文字だけ消え、同じ行の残りは残る', got05)
        T.ok('04 柱' in txt and '06 柱' in txt, f'{mode}：ほかの行は残る')
        T.ok(not p0.search_for('03 柱') and not p0.search_for('05 柱 C1'), f'{mode}：検索しても見つからない')
        T.ok(not [a for a in p0.annots() if a.type[1] == 'Redact'], f'{mode}：墨消しの注釈は残らない（適用済み）')
        if mode == 'flat':
            pix = p0.get_pixmap(clip=pymupdf.Rect(100, 170, 200, 178), dpi=72)
            T.ok(max(pix.samples) < 40, 'flat：範囲は黒く塗られる', max(pix.samples))
    tmp = os.path.join(tempfile.mkdtemp(), 'rd.pdf')
    open(tmp, 'wb').write(await lib.export_pdf(pg, 'annot'))

    # 画像（スキャン）：範囲の画素が消える
    await open_pdf(pg, sample('scan.pdf'))
    await pg.evaluate("(()=>{const p=S.pages[0];p.anns.push({id:nid(),type:'redact',pc:1,x:100,y:100,w:200,h:100,fill:'#000000'});renderLayer(p)})()")
    d = pymupdf.open(stream=await lib.export_pdf(pg, 'flat'), filetype='pdf')
    p0 = d[0]
    imgs = p0.get_images()
    ok = False
    if imgs:
        pm = pymupdf.Pixmap(d, imgs[0][0])
        sx, sy = pm.width / 595, pm.height / 842
        # 元の画像では範囲に文字の黒や灰色がある（99 通り）。墨消しの後は画像の中の範囲がすべて同じ値になる
        od = pymupdf.open(sample('scan.pdf'))
        om = pymupdf.Pixmap(od, od[0].get_images()[0][0])
        grid = [(int(x * sx), int(y * sy)) for x in range(104, 297, 3) for y in range(104, 197, 3)]
        before = {om.pixel(*q) for q in grid}
        after = {pm.pixel(*q) for q in grid}
        T.ok(len(before) > 10 and len(after) == 1, '画像：範囲の画素が画像の中で消える（元の文字の画素は残らない）', [len(before), sorted(after)[:3]])
    else:
        T.ok(False, '画像が見つからない')

    # iPad：表示だけ
    wk = await T.webkit()
    ctx = await wk.new_context(viewport={'width': 1024, 'height': 1300}, device_scale_factor=2, has_touch=True, is_mobile=True, user_agent=IPAD_UA)
    T._ctxs.append(ctx)
    ip = await ctx.new_page(); ip.errs = []
    ip.on('pageerror', lambda e: ip.errs.append(str(e)))
    await lib.goto_app(ip)
    await open_pdf(ip, sample('jp_text.pdf'), 3)
    await ip.evaluate("(()=>{const p=S.pages[0];p.anns.push({id:'rd1',type:'redact',pc:1,x:55,y:166,w:275,h:15,fill:'#000000'});renderLayer(p)})()")
    info = await ip.evaluate("(()=>{const d=document.querySelector('.ann[data-aid=rd1]');return d&&[getComputedStyle(d).pointerEvents,getComputedStyle(d).backgroundColor]})()")
    T.ok(info == ['none', 'rgb(0, 0, 0)'], 'iPad：墨消しは黒く表示し、選べない', info)
    d = pymupdf.open(stream=await lib.export_pdf(ip, 'flat'), filetype='pdf')
    T.ok('03 柱' not in d[0].get_text(), 'iPad で保存しても文字は消える', '')
    T.ok(not ip.errs, 'iPad：エラーなし', ip.errs[:3])
