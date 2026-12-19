TITLE = 'PC：しおりの編集（見ているページへ移す・同じページの中で上下・選んだ文字からしおり、保存した PDF の目次）'
TIMEOUT = 180
import pymupdf
import lib
from lib import sample, open_pdf

TOC = "S.pages.flatMap((p,i)=>tocOf(p).map(e=>[i+1,e.t,e.lv]))"


async def drag_pt(pg, idx, a, b, steps=8):
    r = await pg.evaluate(f"(()=>{{const r=pageEl(S.pages[{idx}].id).getBoundingClientRect();return [r.left,r.top,S.zoom]}})()")
    x0, y0, x1, y1 = r[0] + a[0] * r[2], r[1] + a[1] * r[2], r[0] + b[0] * r[2], r[1] + b[1] * r[2]
    await pg.mouse.move(x0, y0); await pg.mouse.down()
    for i in range(1, steps + 1):
        await pg.mouse.move(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps); await pg.wait_for_timeout(16)
    await pg.mouse.up(); await pg.wait_for_timeout(400)


async def run(T):
    pg = await T.page()
    await pg.wait_for_function('!!window.PCX', timeout=20000)
    await open_pdf(pg, sample('jp_text.pdf'), 3)
    await pg.evaluate("setSideTab('toc')")
    await pg.evaluate("(()=>{const p=S.pages[0];setToc(p,[{t:'第1章',lv:1},{t:'1.1 概要',lv:2}]);renderThumbs();renderToc()})()")
    # 2 つ目を選ぶ → 欄に PC のボタン
    await pg.click('#tocList .toc-row[data-k="1"]')
    await pg.wait_for_timeout(200)
    btns = await pg.evaluate("[...document.querySelectorAll('#tocList .toc-act [data-pta]')].map(b=>[b.dataset.pta,b.disabled])")
    cur0 = await pg.evaluate("S.cur===S.pages[0].id")
    # 「見ているページへ」は押した時に見ているページで判断する（同じページなら何もしない）
    T.ok([b[0] for b in btns] == ['move', 'prev', 'next'] and btns[1][1] is False and btns[2][1] is True, 'しおりの欄に「見ているページへ」「↑」「↓」（端では押せない）', [btns, cur0])
    await pg.click('#tocList [data-pta=prev]'); await pg.wait_for_timeout(200)
    T.ok(await pg.evaluate(TOC) == [[1, '1.1 概要', 2], [1, '第1章', 1]], '↑：同じページの中で 1 つ前へ', await pg.evaluate(TOC))
    await pg.evaluate("Promise.resolve(setCurrent(S.pages[2].id))"); await pg.wait_for_timeout(200)
    await pg.evaluate("renderToc()")
    await pg.click('#tocList [data-pta=move]'); await pg.wait_for_timeout(200)
    T.ok(await pg.evaluate(TOC) == [[1, '第1章', 1], [3, '1.1 概要', 2]], '見ているページへ：行き先を 3 ページに移す', await pg.evaluate(TOC))
    await pg.keyboard.press('Control+z'); await pg.wait_for_timeout(300)
    T.ok(await pg.evaluate(TOC) == [[1, '1.1 概要', 2], [1, '第1章', 1]], '元に戻せる', await pg.evaluate(TOC))
    # 選んだ文字からしおり（2 ページ目の見出し）
    await pg.evaluate("setZoom(1)"); await pg.evaluate("scrollToPage(S.pages[1].id)"); await pg.wait_for_timeout(500)
    await pg.evaluate("setTool('tsel')"); await pg.evaluate("PCX.chars(S.pages[1])")
    await drag_pt(pg, 1, (61, 70), (300, 70))
    bx = await pg.evaluate("(()=>{const b=document.querySelector('.pcx-bar button[data-a=toc]');if(!b)return null;const r=b.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()")
    T.ok(bx is not None, '文字の選択の欄に「しおり」')
    if bx:
        await pg.mouse.click(*bx); await pg.wait_for_timeout(300)
    t = await pg.evaluate(TOC)
    T.ok(len(t) == 3 and t[2][0] == 2 and t[2][1].startswith('見本 2 ページ目') and t[2][2] == 1, '選んだ文字の名前で 2 ページ目にしおり（段は前のしおりに合わせる）', t)
    d = pymupdf.open(stream=await lib.export_pdf(pg, 'flat'), filetype='pdf')
    toc = d.get_toc()
    T.ok([(x[1], x[2]) for x in toc][:3] == [('1.1 概要', 1), ('第1章', 1), (t[2][1], 2)], '保存した PDF の目次にも入る', toc)
    T.ok(not pg.errs, 'エラーなし', pg.errs[:3])
