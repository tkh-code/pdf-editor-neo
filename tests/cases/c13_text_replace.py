TITLE = 'PC：文字の置換（取消線＋差し替える文字、保存・開き直し・右の欄で直す・iPad では表示だけ）'
TIMEOUT = 240
import os, tempfile
import pymupdf
import lib
from lib import sample, open_pdf

RP = "S.pages[0].anns.filter(a=>a.type==='tmark'&&a.kind==='rp').map(a=>({q:a.q,rep:a.rep,text:a.text,y:a.y,h:a.h,n:(a.prims||[]).length}))"
IPAD_UA = ('Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) '
           'Version/17.5 Mobile/15E148 Safari/604.1')


async def drag_pt(pg, a, b, steps=10):
    r = await pg.evaluate("(()=>{const r=pageEl(S.pages[0].id).getBoundingClientRect();return [r.left,r.top,S.zoom]})()")
    x0, y0, x1, y1 = r[0] + a[0] * r[2], r[1] + a[1] * r[2], r[0] + b[0] * r[2], r[1] + b[1] * r[2]
    await pg.mouse.move(x0, y0); await pg.mouse.down()
    for i in range(1, steps + 1):
        await pg.mouse.move(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps); await pg.wait_for_timeout(16)
    await pg.mouse.up(); await pg.wait_for_timeout(400)


async def run(T):
    pg = await T.page()
    await pg.wait_for_function('!!window.PCX', timeout=20000)
    await open_pdf(pg, sample('jp_text.pdf'), 3)
    await pg.evaluate("scrollToPage(S.pages[0].id)"); await pg.wait_for_timeout(500)
    await pg.evaluate("setTool('tmrp')")
    await pg.evaluate("PCX.chars(S.pages[0])")
    T.ok(await pg.evaluate("!!document.querySelector('#tbox [data-tool=tmrp]')"), '道具箱の「PDF 編集」に「文字の置換」')
    # 入力を取り消すと付かない
    pg.ans = ''
    await drag_pt(pg, (61, 174), (120, 174))
    T.ok(len(await pg.evaluate(RP)) == 0, '置換：入れる文字が空なら付けない')
    pg.ans = 'H-400×200'
    await drag_pt(pg, (61, 174), (120, 174))
    m = await pg.evaluate(RP)
    T.ok(len(m) == 1 and m[0]['rep'] == 'H-400×200' and m[0]['text'].startswith('03 柱'), '置換：取消線と差し替える文字が付く', m)
    if m:
        T.ok(m[0]['n'] == 2 and m[0]['y'] < m[0]['q'][0][1] - 5, '置換：差し替える文字は 1 行目の上（枠も上へ広がる）', m[0])
    svg = await pg.evaluate("(()=>{const d=document.querySelector('.ann.tmark text');return d&&d.textContent})()")
    T.ok(svg == 'H-400×200', '置換：画面に差し替える文字が出る', svg)
    # 文字の選択の欄からも
    await pg.evaluate("setTool('tsel')")
    await drag_pt(pg, (61, 198), (120, 198))
    pg.ans = 'C2'
    bx = await pg.evaluate("(()=>{const b=document.querySelector('.pcx-bar button[data-a=tmrp]');if(!b)return null;const r=b.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()")
    T.ok(bx is not None, '文字の選択：欄に「置換」')
    if bx:
        await pg.mouse.click(*bx); await pg.wait_for_timeout(300)
    m = await pg.evaluate(RP)
    T.ok(len(m) == 2 and m[1]['rep'] == 'C2', '文字の選択：欄の「置換」で付く', [x['rep'] for x in m])
    # 右の欄で直す
    await pg.evaluate("setTool('select')")
    await pg.evaluate("(()=>{const p=S.pages[0];const a=p.anns.filter(a=>a.kind==='rp')[1];S.sel={pid:p.id,aid:a.id};renderLayer(p);renderProps()})()")
    ta = await pg.query_selector('#props textarea')
    T.ok(ta is not None, '右の欄：置き換える文字を直す欄が出る')
    if ta:
        await ta.fill('C3')
        await pg.wait_for_timeout(300)
    m = await pg.evaluate(RP)
    T.ok(m[1]['rep'] == 'C3', '右の欄：直すと書き込みの文字も変わる', m[1]['rep'])
    T.ok(not pg.errs, 'エラーなし', pg.errs[:3])

    data = await lib.export_pdf(pg, 'annot')
    d = pymupdf.open(stream=data, filetype='pdf'); p0 = d[0]
    so = [a for a in p0.annots() if (a.info or {}).get('subject') == 'vgn:tmark:rp']
    T.ok(len(so) == 2 and all(a.type[1] == 'StrikeOut' for a in so), '注釈として保存：取消線の注釈（StrikeOut）', [a.type[1] for a in so])
    T.ok(sorted((a.info or {}).get('content') for a in so) == ['C3', 'H-400×200'], '注釈として保存：内容に差し替える文字', [(a.info or {}).get('content') for a in so])
    flat = pymupdf.open(stream=await lib.export_pdf(pg, 'flat'), filetype='pdf'); f0 = flat[0]
    T.ok('H-400×200' in f0.get_text(), '平らに保存：差し替える文字が PDF の文字として入る')
    tmp = os.path.join(tempfile.mkdtemp(), 'rp_back.pdf'); open(tmp, 'wb').write(data)
    await open_pdf(pg, tmp, 3)
    m2 = await pg.evaluate(RP)
    T.ok(sorted(x['rep'] for x in m2) == ['C3', 'H-400×200'], '開き直し：置換に戻る', m2)

    wk = await T.webkit()
    ctx = await wk.new_context(viewport={'width': 1024, 'height': 1300}, device_scale_factor=2, has_touch=True, is_mobile=True, user_agent=IPAD_UA)
    T._ctxs.append(ctx)
    ip = await ctx.new_page(); ip.errs = []
    ip.on('pageerror', lambda e: ip.errs.append(str(e)))
    await lib.goto_app(ip)
    await open_pdf(ip, tmp, 3)
    txt = await ip.evaluate("[...document.querySelectorAll('.ann.tmark text')].map(t=>t.textContent).sort()")
    T.ok(txt == ['C3', 'H-400×200'], 'iPad：差し替える文字を表示する', txt)
    T.ok(not ip.errs, 'iPad：エラーなし', ip.errs[:3])
