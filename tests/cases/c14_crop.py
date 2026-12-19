TITLE = 'PC：ページのトリミング（このページ・同じ大きさの全ページ、書き込みの位置、元に戻す、回転・CropBox ずれのページ、保存）'
TIMEOUT = 300
import pymupdf
import lib
from lib import sample, open_pdf

PG = "S.pages.map(p=>({src:p.src,i:p.index,rot:p.rot,w:+p.bw.toFixed(2),h:+p.bh.toFixed(2)}))"


async def drag_pt(pg, idx, a, b, steps=10):
    r = await pg.evaluate(f"(()=>{{const r=pageEl(S.pages[{idx}].id).getBoundingClientRect();return [r.left,r.top,S.zoom]}})()")
    x0, y0, x1, y1 = r[0] + a[0] * r[2], r[1] + a[1] * r[2], r[0] + b[0] * r[2], r[1] + b[1] * r[2]
    await pg.mouse.move(x0, y0); await pg.mouse.down()
    for i in range(1, steps + 1):
        await pg.mouse.move(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps); await pg.wait_for_timeout(16)
    await pg.mouse.up(); await pg.wait_for_timeout(300)


async def click_bar(pg, a):
    bx = await pg.evaluate(f"(()=>{{const b=document.querySelector('.pcx-bar button[data-a={a}]');if(!b)return null;const r=b.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}})()")
    if bx:
        await pg.mouse.click(*bx)
    return bx


async def chars(pg, idx=0):
    return await pg.evaluate(f"call('chars',{{src:S.pages[{idx}].src,index:S.pages[{idx}].index,rot:S.pages[{idx}].rot}})")


async def run(T):
    pg = await T.page()
    await pg.wait_for_function('!!window.PCX', timeout=20000)
    await open_pdf(pg, sample('jp_text.pdf'), 3)
    await pg.evaluate("scrollToPage(S.pages[0].id)"); await pg.wait_for_timeout(500)
    T.ok(await pg.evaluate("!!document.querySelector('#tbox [data-tool=crop]')"), '道具箱の「PDF 編集」に「トリミング」')
    # 書き込みを 1 つ置いておく
    await pg.evaluate("(()=>{const p=S.pages[0];p.anns.push({id:nid(),type:'rect',x:100,y:150,w:40,h:20,color:'#e00000',width:1});renderLayer(p)})()")
    before = await pg.evaluate(PG)
    await pg.evaluate("setTool('crop')")
    await drag_pt(pg, 0, (50, 100), (350, 260))
    T.ok(await pg.evaluate("!!document.querySelector('.pcx-crop') && !!document.querySelector('.pcx-bar [data-a=all]')"), 'トリミング：囲むと枠と欄（このページ・同じ大きさの全ページ）が出る')
    await click_bar(pg, 'one')
    await pg.wait_for_function("S.pages[0].bw < 400", timeout=30000)
    await pg.wait_for_timeout(500)
    after = await pg.evaluate(PG)
    T.ok(abs(after[0]['w'] - 300) < 0.6 and abs(after[0]['h'] - 160) < 0.6, 'このページ：大きさが囲んだ範囲（300×160pt）', after[0])
    T.ok(after[1] == before[1] and after[2] == before[2], 'このページ：ほかのページは変わらない')
    a = await pg.evaluate("S.pages[0].anns.find(a=>a.type==='rect')")
    T.ok(abs(a['x'] - 50) < 0.01 and abs(a['y'] - 50) < 0.01, '書き込み：同じ所に残る（囲んだ左上だけずれる）', [a['x'], a['y']])
    c = await chars(pg)
    first = c[0][0] if c else None
    T.ok(first and abs(first[0] - 10) < 0.6 and abs(first[1] - 20.32) < 0.6, '切り取った後の文字の位置（60,120.3 → 10,20.3）', first)
    T.ok(await pg.evaluate("S.dirty===true"), '変更ありになる')
    # 元に戻す
    await pg.keyboard.press('Control+z'); await pg.wait_for_timeout(800)
    back = await pg.evaluate(PG)
    T.ok(back == before, '元に戻す：ページの元データと大きさが戻る', back[0])
    a = await pg.evaluate("S.pages[0].anns.find(a=>a.type==='rect')")
    T.ok(abs(a['x'] - 100) < 0.01, '元に戻す：書き込みの位置も戻る', a['x'])
    # 同じ大きさの全ページ
    await drag_pt(pg, 0, (40, 50), (555, 300))
    await click_bar(pg, 'all')
    await pg.wait_for_function("S.pages.every(p=>p.bh < 300)", timeout=30000)
    allp = await pg.evaluate(PG)
    T.ok(all(abs(x['w'] - 515) < 0.6 and abs(x['h'] - 250) < 0.6 for x in allp), '全ページ：3 ページとも 515×250pt', allp)
    T.ok(len({x['src'] for x in allp}) == 1 and [x['i'] for x in allp] == [0, 1, 2], '全ページ：切り取ったページは 1 つの PDF にまとまる', allp)
    data = await lib.export_pdf(pg, 'flat')
    d = pymupdf.open(stream=data, filetype='pdf')
    T.ok(d.page_count == 3 and all(abs(p.rect.width - 515) < 0.6 and abs(p.rect.height - 250) < 0.6 for p in d), '保存：PDF のページも 515×250pt', [tuple(p.rect) for p in d])
    p1 = d[1]
    T.ok('柱' in p1.get_text() and p1.get_text().strip(), '保存：切り取った範囲の文字が残る', p1.get_text()[:30])
    T.ok(not pg.errs, 'エラーなし', pg.errs[:3])

    # 回転したページ・CropBox がずれたページ：切り取る前と後で文字の位置が囲んだ左上の分だけずれる
    for name in ('rotate90.pdf', 'cropbox.pdf'):
        await open_pdf(pg, sample(name))
        await pg.evaluate("setTool('crop')")
        c0 = await chars(pg)
        flat0 = [ch for ln in c0 for ch in ln]
        if not flat0:
            T.ok(False, f'{name}：文字がない'); continue
        ch = flat0[0]
        W, H = await pg.evaluate("vis(S.pages[0])")
        r = [max(0, ch[0] - 20), max(0, ch[1] - 20), min(W, ch[2] + 120), min(H, ch[3] + 120)]
        await pg.evaluate("scrollToPage(S.pages[0].id)"); await pg.wait_for_timeout(400)
        await drag_pt(pg, 0, (r[0], r[1]), (r[2], r[3]))
        await click_bar(pg, 'one')
        await pg.wait_for_function(f"Math.abs(S.pages[0].bw-{r[2]-r[0]})<1 || Math.abs(S.pages[0].bh-{r[3]-r[1]})<1", timeout=30000)
        c1 = await chars(pg)
        flat1 = [x for ln in c1 for x in ln]
        hit = [x for x in flat1 if x[4] == ch[4]]
        ok = any(abs(x[0] - (ch[0] - r[0])) < 0.8 and abs(x[1] - (ch[1] - r[1])) < 0.8 for x in hit)
        T.ok(ok, f'{name}：切り取った後も文字が同じ所（囲んだ左上の分だけずれる）', [ch, r[:2], hit[:2]])
