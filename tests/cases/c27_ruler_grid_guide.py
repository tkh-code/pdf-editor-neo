TITLE = 'PC：定規・方眼・ガイド（mm、見ているページの左上が 0、拡大しても合う、ガイドは端末だけ・PDF と変更ありに入らない、切で何も残らない）'
TIMEOUT = 240
import pymupdf
import lib
from lib import sample, open_pdf

MM = 72 / 25.4
# 定規の目盛りの文字（mm）→ 画面の位置（定規の帯の中の px）
TICKS = """(sel=>{const o={};document.querySelectorAll(sel+' svg text').forEach(t=>{const x=+t.getAttribute('x'),y=+t.getAttribute('y');
  o[t.textContent]=sel.endsWith('.t')?x-2:y+2});return o})"""
PAGE = """(i=>{const p=S.pages[i],r=pageEl(p.id).getBoundingClientRect(),v=viewer.getBoundingClientRect(),[W,H]=vis(p);
  return {l:r.left-v.left,t:r.top-v.top,L:r.left,T:r.top,pxpt:r.width/W,W,H}})"""


async def run(T):
    pg = await T.page()
    await pg.wait_for_function('!!window.PCX', timeout=20000)
    await open_pdf(pg, sample('jp_text.pdf'), 3)
    sec = "[...document.querySelectorAll('#moreMenu [data-sec=pcedit] button')].map(b=>b.textContent)"
    names = await pg.evaluate(sec)
    T.ok('定規' in names and '方眼' in names, 'メニューに「定規」「方眼」', names)
    ncv0 = await pg.evaluate("[...document.querySelectorAll('canvas')].filter(c=>!c.closest('.page')||c.closest('.pcx-grid,.pcx-gds')).length")
    await pg.evaluate("scrollToPage(S.pages[1].id)"); await pg.wait_for_timeout(800)
    await pg.evaluate("PCX.ruler(true)"); await pg.wait_for_timeout(300)
    T.ok(await pg.evaluate("document.querySelectorAll('.pcx-rul').length") == 3, '定規：上・左の帯が出る')
    cur = await pg.evaluate("S.pages.findIndex(p=>p.id===S.cur)")
    P = await pg.evaluate(PAGE, cur)
    tk = await pg.evaluate(TICKS, '.pcx-rul.t')
    T.ok('0' in tk and abs(tk['0'] - P['l']) <= 1, '上の定規の 0 が見ているページの左端（±1px）', [tk.get('0'), P['l']])
    T.ok('100' in tk and abs(tk['100'] - tk['0'] - 100 * MM * P['pxpt']) <= 2, '100mm の目盛りが 283.5pt×倍率の位置（±2px）', [tk.get('100'), tk.get('0'), 100 * MM * P['pxpt']])
    lk = await pg.evaluate(TICKS, '.pcx-rul.l')
    T.ok('0' in lk and abs(lk['0'] - P['t']) <= 1, '左の定規の 0 が見ているページの上端（±1px）', [lk.get('0'), P['t']])
    # スクロールすると 0 がついていく
    await pg.evaluate("viewer.scrollTop+=120"); await pg.wait_for_timeout(300)
    P2 = await pg.evaluate(PAGE, await pg.evaluate("S.pages.findIndex(p=>p.id===S.cur)"))
    lk = await pg.evaluate(TICKS, '.pcx-rul.l')
    T.ok('0' in lk and abs(lk['0'] - P2['t']) <= 1 or '0' not in lk and P2['t'] < 0, 'スクロールしても 0 は見ているページの上端', [lk.get('0'), P2['t']])
    # 方眼
    await pg.evaluate("PCX.grid(true)"); await pg.wait_for_timeout(300)
    g = await pg.evaluate("""(i=>{const el=pageEl(S.pages[i].id),s=el.querySelector('.pcx-grid');if(!s)return null;const pt=s.createSVGPoint();pt.x=200*72/25.4;pt.y=0;
      const q=pt.matrixTransform(s.getScreenCTM()),d=s.querySelectorAll('path')[1].getAttribute('d');return {x:q.x,has:d.includes('M566.929 0V')}})""", cur)
    P = await pg.evaluate(PAGE, cur)
    T.ok(g and g['has'] and abs(g['x'] - (P['L'] + 200 * MM * P['pxpt'])) <= 2, '方眼：200mm（20 本目）の太線が 566.9pt×倍率の位置（±2px）', [g, P['L'] + 200 * MM * P['pxpt']])
    T.ok(await pg.evaluate("[...document.querySelectorAll('canvas')].filter(c=>!c.closest('.page')||c.closest('.pcx-grid,.pcx-gds')).length") == ncv0 and not await pg.evaluate("!!document.querySelector('.pcx-rul canvas,.pcx-grid canvas')"), 'canvas の枚数は増えない（ページの絵の canvas を除く）', [ncv0, await pg.evaluate("[...document.querySelectorAll('canvas')].filter(c=>!c.closest('.page')||c.closest('.pcx-grid,.pcx-gds')).length")])
    # ガイド：上の定規から引き出す
    dirty0 = await pg.evaluate("S.dirty")
    ann0 = await pg.evaluate("JSON.stringify(S.pages.map(p=>p.anns))")
    await pg.evaluate("scrollToPage(S.pages[0].id)"); await pg.wait_for_timeout(800)
    P = await pg.evaluate(PAGE, 0)
    V = await pg.evaluate("(()=>{const v=viewer.getBoundingClientRect();return [v.left,v.top]})()")
    y_pt = 200
    await pg.mouse.move(V[0] + 300, V[1] + 9); await pg.mouse.down()
    await pg.mouse.move(V[0] + 300, P['T'] + y_pt * P['pxpt'], steps=6); await pg.mouse.up(); await pg.wait_for_timeout(300)
    x_pt = 150
    await pg.mouse.move(V[0] + 9, V[1] + 300); await pg.mouse.down()
    await pg.mouse.move(P['L'] + x_pt * P['pxpt'], V[1] + 300, steps=6); await pg.mouse.up(); await pg.wait_for_timeout(300)
    G = await pg.evaluate("PCX.guides()")
    g0 = list(G.values())[0] if G else None
    T.ok(g0 and len(g0['h']) == 1 and abs(g0['h'][0] - y_pt) < 1.5 and len(g0['v']) == 1 and abs(g0['v'][0] - x_pt) < 1.5, 'ガイド：定規から引き出すと横・縦の線（見た目の pt で持つ）', G)
    await pg.screenshot(path=lib.os.path.join(lib.HERE, 'out', 'c27_screen.png'))   # 目で見る用
    GL = """(()=>{const h=document.querySelector('.pcx-gl.gh'),v=document.querySelector('.pcx-gl.gv');if(!h||!v)return null;const a=h.getBoundingClientRect(),b=v.getBoundingClientRect();return [a.top+3.5,b.left+3.5]})()"""
    await pg.evaluate("setZoom(S.zoom*1.6)"); await pg.wait_for_timeout(600)
    await pg.evaluate("scrollToPage(S.pages[0].id)"); await pg.wait_for_timeout(800)
    P = await pg.evaluate(PAGE, 0); gl = await pg.evaluate(GL)
    T.ok(gl and abs(gl[0] - (P['T'] + y_pt * P['pxpt'])) <= 1.5 and abs(gl[1] - (P['L'] + x_pt * P['pxpt'])) <= 1.5, '拡大してもガイドは同じ pt の位置（±1px）', [gl, P['T'] + y_pt * P['pxpt'], P['L'] + x_pt * P['pxpt']])
    T.ok(await pg.evaluate("S.dirty") == dirty0 and await pg.evaluate("JSON.stringify(S.pages.map(p=>p.anns))") == ann0, 'ガイドは書き込み・変更ありに入らない')
    d = pymupdf.open(stream=await lib.export_pdf(pg, 'flat'), filetype='pdf')
    T.ok(len(d[0].get_drawings()) == len(pymupdf.open(sample('jp_text.pdf'))[0].get_drawings()), '保存した PDF にガイド・方眼は入らない')
    # 再読み込みしても残る（開き直してページの id が変わっても、同じ順番・大きさのページに）
    await pg.reload(); await pg.wait_for_function('!!window.PCX', timeout=20000)
    await open_pdf(pg, sample('jp_text.pdf'), 3)
    await pg.evaluate("scrollToPage(S.pages[0].id)"); await pg.wait_for_timeout(800)
    T.ok(await pg.evaluate("document.querySelectorAll('.pcx-rul').length") == 3 and await pg.evaluate("document.querySelectorAll('.pcx-gl').length") == 2
         and await pg.evaluate("!!document.querySelector('.pcx-grid')"), '再読み込みしても定規・方眼・ガイドが残る')
    # ガイドを定規へ戻すと消える
    gl = await pg.evaluate(GL)
    V = await pg.evaluate("(()=>{const v=viewer.getBoundingClientRect();return [v.left,v.top]})()")
    await pg.mouse.move(V[0] + 400, gl[0]); await pg.mouse.down()
    await pg.mouse.move(V[0] + 400, V[1] + 8, steps=6); await pg.mouse.up(); await pg.wait_for_timeout(300)
    G = await pg.evaluate("PCX.guides()")
    T.ok(await pg.evaluate("document.querySelectorAll('.pcx-gl.gh').length") == 0 and list(G.values())[0]['h'] == [], '定規へ戻すと消える', G)
    # 回転したページのガイドは消える
    await pg.evaluate("S.selPages=new Set([S.pages[0].id]);rotatePages(90)"); await pg.wait_for_timeout(800)
    T.ok(await pg.evaluate("document.querySelectorAll('.pcx-gl').length") == 0 and await pg.evaluate("PCX.guides()") == {}, '回転したページのガイドは消える')
    # 回転したページでも 0 は見た目の左上
    await pg.evaluate("scrollToPage(S.pages[0].id)"); await pg.wait_for_timeout(800)
    P = await pg.evaluate(PAGE, 0); tk = await pg.evaluate(TICKS, '.pcx-rul.t')
    T.ok('0' in tk and abs(tk['0'] - P['l']) <= 1 and P['W'] > P['H'], '回転したページでも 0 は見た目の左上', [tk.get('0'), P])
    # 切：要素も受け口も残らない
    await pg.evaluate("PCX.ruler(false);PCX.grid(false)"); await pg.wait_for_timeout(200)
    left = await pg.evaluate("document.querySelectorAll('.pcx-rul,.pcx-grid,.pcx-gds,.pcx-gl,.pcx-gtmp').length")
    await pg.evaluate("viewer.scrollTop+=50"); await pg.wait_for_timeout(200)
    T.ok(left == 0 and await pg.evaluate("PCX.rulerState().raf") == 0, '切にすると要素も受け口も残らない', left)
    T.ok(not pg.errs, 'エラーなし', pg.errs[:3])
