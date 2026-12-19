TITLE = 'PC：XFDF の書き出し・読み込み（往復で位置が同じ、回転ページ、Acrobat 形式の手書き XFDF、読めない注釈の数）'
TIMEOUT = 240
import re
from lib import sample, open_pdf

SETUP = """(() => { const p = S.pages[0];
  const A = [{type:'rect', x:100, y:150, w:100, h:50, color:'#e00000', width:2},
    {type:'ink', points:[[300,300],[350,320],[400,300]], color:'#0033cc', width:2},
    {type:'text', x:300, y:100, text:'文字の注釈 H-400', font:'gothic', size:12, color:'#e00000'},
    {type:'tmark', pc:1, kind:'hl', q:[[60,120.32,80,11]], text:'01 柱', color:'#ffe600', opacity:.4, x:60, y:120.32, w:80, h:11},
    {type:'pshape', pc:1, kind:'pgon', points:[[100,400],[200,400],[150,480]], color:'#e00000', width:1.5},
    {type:'cloud', x:350, y:400, w:100, h:60, color:'#e00000', width:1.5}];
  A.forEach(a => { a.id = nid(); if (a.pc) PCX.fresh(a); p.anns.push(a); });
  window._sv = null; window.saveBlob = async (n, g) => { window._sv = {n, t: await (await g()).text()}; };
  renderLayer(p); return true; })()"""
SIG = """S.pages[%d].anns.map(a => { const b = annBox(a); return [a.type + (a.kind ? ':' + a.kind : ''), +b.x.toFixed(1), +b.y.toFixed(1), +b.w.toFixed(1), +b.h.toFixed(1)]; }).sort()"""


async def run(T):
    pg = await T.page()
    await pg.wait_for_function('!!window.PCX', timeout=20000)
    await open_pdf(pg, sample('jp_text.pdf'), 3)
    await pg.evaluate(SETUP)
    before = await pg.evaluate(SIG % 0)
    T.ok(await pg.evaluate("['XFDF に書き出す','XFDF を読み込む'].every(t => [...document.querySelectorAll('#moreMenu [data-sec=pcedit] button')].some(b => b.textContent.includes(t)))"), 'メニューに「XFDF に書き出す」「XFDF を読み込む」')
    await pg.evaluate("PCX.xfdfOut()")
    await pg.wait_for_function('window._sv', timeout=60000)
    sv = await pg.evaluate('window._sv')
    xml = sv['t']
    T.ok(sv['n'] == 'jp_text.xfdf' and xml.startswith('<?xml') and 'xmlns="http://ns.adobe.com/xfdf/"' in xml, 'XFDF：ファイル名と形式', [sv['n'], xml[:60]])
    tags = sorted(re.findall(r'^<(\w+) page=', xml, re.M))
    T.ok(tags == ['freetext', 'highlight', 'ink', 'polygon', 'square'], 'XFDF：四角・手書き・文字・強調・多角形が入る（雲マークは平らに描くので入らない）', tags)
    T.ok('文字の注釈 H-400' in xml, 'XFDF：文字の内容', '')
    toast = await pg.evaluate("document.getElementById('toast').textContent")
    T.ok('入らない書き込みが 1 件' in toast, 'XFDF：入らない書き込みの数を知らせる', toast)
    # 書き込みを消して読み込む
    await pg.evaluate("S.pages[0].anns = []; renderAll()")
    r = await pg.evaluate("(xml) => PCX.xfdfIn(xml)", xml)
    after = await pg.evaluate(SIG % 0)
    T.ok(r and r['n'] == 5, 'XFDF を読み込む：5 件入る', r)
    want = [x for x in before if not x[0].startswith('cloud')]
    ok = len(after) == len(want) and all(a[0] == b[0] and all(abs(u - v) < 1.0 for u, v in zip(a[1:], b[1:])) for a, b in zip(after, want))
    T.ok(ok, 'XFDF を読み込む：種類と位置・大きさが同じ（1pt 未満）', [want, after])
    T.ok(await pg.evaluate("S.undo.length > 0"), '読み込みは元に戻せる')

    # 回転ページ
    await open_pdf(pg, sample('rotate90.pdf'))
    await pg.evaluate("(()=>{const p=S.pages[0];p.anns.push({id:nid(),type:'rect',x:100,y:80,w:60,h:120,color:'#e00000',width:1});window._sv=null;renderLayer(p)})()")
    b0 = await pg.evaluate(SIG % 0)
    await pg.evaluate("PCX.xfdfOut()")
    await pg.wait_for_function('window._sv', timeout=60000)
    xml2 = (await pg.evaluate('window._sv'))['t']
    await pg.evaluate("S.pages[0].anns = []; renderAll()")
    await pg.evaluate("(xml) => PCX.xfdfIn(xml)", xml2)
    b1 = await pg.evaluate(SIG % 0)
    # 回転ページの太さ 1 の四角は、注釈として保存して開き直すだけでも PyMuPDF の枠の広げ方で 0.5pt ずつ広がる（本体と同じ）
    T.ok(len(b1) == 1 and all(abs(u - v) <= 1.01 for u, v in zip(b0[0][1:], b1[0][1:])), '回転ページ：往復しても同じ位置（1pt 以内）', [b0, b1])

    # Acrobat が書き出したような XFDF（page は 0 始まり、知らない注釈 stamp は飛ばして数える）
    await open_pdf(pg, sample('jp_text.pdf'), 3)
    adobe = '''<?xml version="1.0" encoding="UTF-8"?>
<xfdf xmlns="http://ns.adobe.com/xfdf/" xml:space="preserve"><annots>
<square color="#0000FF" creationdate="D:20261219" flags="print" date="D:20261219" name="a1" page="1" rect="100,600,200,700" subject="長方形" title="tkh" width="1"/>
<freetext page="0" rect="300,700,450,730" name="a2" title="tkh" subject="テキストボックス" defaultappearance="0 0 1 rg /Helv 12 Tf"><contents>確認してください</contents></freetext>
<stamp page="0" rect="10,10,50,50" name="a3"/>
<square page="9" rect="1,1,2,2" name="a4"/>
</annots><f href="jp_text.pdf"/></xfdf>'''
    r = await pg.evaluate("(xml) => PCX.xfdfIn(xml)", adobe)
    s2 = await pg.evaluate("S.pages[1].anns.map(a=>[a.type, +a.x.toFixed(1), +a.y.toFixed(1), +a.w.toFixed(1), +a.h.toFixed(1), a.color])")
    s1 = await pg.evaluate("S.pages[0].anns.map(a=>[a.type, a.text, a.color])")
    T.ok(r['n'] == 2, 'Acrobat 形式：2 件入る', r)
    T.ok(r['skipped'].get('stamp') == 1 and r['skipped'].get('ページの外') == 1, 'Acrobat 形式：スタンプ・ページの外は飛ばして数える', r['skipped'])
    # XFDF の rect は線の太さ込み：線の中心は太さ 1 の半分だけ内側（100.5, 142.5、99×99）
    T.ok(s2 == [['rect', 100.5, 142.5, 99, 99, '#0000ff']], 'Acrobat 形式：四角が 2 ページ目の (100.5,142.5) に 99×99（rect は線の太さ込み）', s2)
    T.ok(s1 and s1[0][1] == '確認してください' and s1[0][2] == '#0000ff', 'Acrobat 形式：文字と色', s1)
    T.ok(not pg.errs, 'エラーなし', pg.errs[:3])
