TITLE = 'PC：リンク（URL・ページ、保存した PDF でクリックできる、並べ替えについていく、一部だけ書き出し、回転ページ）'
TIMEOUT = 240
import pymupdf
import lib
from lib import sample, open_pdf


async def drag_pt(pg, idx, a, b, steps=8):
    r = await pg.evaluate(f"(()=>{{const r=pageEl(S.pages[{idx}].id).getBoundingClientRect();return [r.left,r.top,S.zoom]}})()")
    x0, y0, x1, y1 = r[0] + a[0] * r[2], r[1] + a[1] * r[2], r[0] + b[0] * r[2], r[1] + b[1] * r[2]
    await pg.mouse.move(x0, y0); await pg.mouse.down()
    for i in range(1, steps + 1):
        await pg.mouse.move(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps); await pg.wait_for_timeout(16)
    await pg.mouse.up(); await pg.wait_for_timeout(400)


def links(d, i):
    return [(l['kind'], l.get('uri'), l.get('page'), tuple(round(v) for v in l['from'])) for l in d[i].get_links()]


async def run(T):
    pg = await T.page()
    await pg.wait_for_function('!!window.PCX', timeout=20000)
    await open_pdf(pg, sample('jp_text.pdf'), 3)
    await pg.evaluate('setZoom(1)'); await pg.evaluate("scrollToPage(S.pages[0].id)"); await pg.wait_for_timeout(400)
    await pg.evaluate("setTool('plink')")
    T.ok(await pg.evaluate("!!document.querySelector('#tbox [data-tool=plink]')"), '道具箱の「PDF 編集」に「リンク」')
    pg.ans = 'https://www.tectonica.jp/'
    await drag_pt(pg, 0, (60, 300), (200, 330))
    pg.ans = '3'
    await drag_pt(pg, 0, (60, 350), (200, 380))
    pg.ans = 'abc'
    await drag_pt(pg, 0, (60, 400), (200, 430))
    L = await pg.evaluate("S.pages[0].anns.filter(a=>a.type==='plink').map(a=>[a.uri||null, a.tpid===S.pages[2].id, Math.round(a.x), Math.round(a.y), Math.round(a.w), Math.round(a.h)])")
    T.ok(L == [['https://www.tectonica.jp/', False, 60, 300, 140, 30], [None, True, 60, 350, 140, 30]], 'リンク：URL と 3 ページ目へ（URL でもページ番号でもないものは付けない）', L)
    T.ok(await pg.evaluate("document.querySelectorAll('.ann.plink svg rect').length===4"), '画面では薄い青の枠')
    for mode in ('flat', 'annot'):
        d = pymupdf.open(stream=await lib.export_pdf(pg, mode), filetype='pdf')
        ls = links(d, 0)
        T.ok(sorted(ls, key=str) == sorted([(pymupdf.LINK_URI, 'https://www.tectonica.jp/', None, (60, 300, 200, 330)), (pymupdf.LINK_GOTO, None, 2, (60, 350, 200, 380))], key=str),
             f'{mode}：保存した PDF にリンクが 2 つ（位置・行き先）', ls)
        dr = [x for x in d[0].get_drawings() if abs(x['rect'].x0 - 60) < 1 and abs(x['rect'].y0 - 300) < 1]
        T.ok(not dr, f'{mode}：枠の線は描かない', len(dr))
    # 並べ替え：3 ページ目を先頭へ → 行き先は 0 番に
    await pg.evaluate("(()=>{const p=S.pages.splice(2,1)[0];S.pages.unshift(p);renderAll()})()")
    d = pymupdf.open(stream=await lib.export_pdf(pg, 'flat'), filetype='pdf')
    g = [l for l in d[1].get_links() if l['kind'] == pymupdf.LINK_GOTO]
    T.ok(len(g) == 1 and g[0]['page'] == 0, '並べ替えると行き先のページについていく（3→1 ページ目）', [l.get('page') for l in g])
    # 一部だけ書き出し（行き先のページを含まない）
    d = pymupdf.open(stream=await lib.export_pdf(pg, 'flat', '[S.pages[1]]'), filetype='pdf')
    ls = links(d, 0)
    T.ok([x[0] for x in ls] == [pymupdf.LINK_URI], '一部だけ書き出し：行き先のページが無いページへのリンクは付けない（URL は付ける）', ls)
    # 回転ページ
    await open_pdf(pg, sample('rotate90.pdf'))
    await pg.evaluate("(()=>{const p=S.pages[0];const a={id:nid(),type:'plink',pc:1,x:100,y:80,w:60,h:120,uri:'https://example.com/'};PCX.fresh(a);p.anns.push(a);renderLayer(p)})()")
    d = pymupdf.open(stream=await lib.export_pdf(pg, 'flat'), filetype='pdf')
    ls = [tuple(round(v) for v in l['from']) for l in d[0].get_links()]
    T.ok(ls == [(100, 80, 160, 200)], '回転ページ：見た目の同じ所にリンク', ls)
    T.ok(not pg.errs, 'エラーなし', pg.errs[:3])
