TITLE = 'PC：書式の登録（道具の既定に呼び出す・選んだ書き込みに当てる・元に戻す・再読み込みしても残る・最大 8 件）'
TIMEOUT = 180
import lib
from lib import sample, open_pdf

ST = "(k=>{const s=S.styles[k];return {color:s.color,width:s.width,dash:s.dash,opacity:s.opacity,font:s.font,size:s.size}})"


async def reg(pg):
    await pg.click('#props [data-fadd]'); await pg.wait_for_timeout(150)


async def set_field(pg, k, v):
    await pg.evaluate("([k,v])=>{const i=document.querySelector('#props [data-k='+k+']');i.value=v;i.dispatchEvent(new Event(i.type==='color'||i.type==='range'?'input':'change'));i.dispatchEvent(new Event('change'))}", [k, v])
    await pg.wait_for_timeout(100)


async def call(pg, i=0):
    await pg.click(f'#props [data-fi="{i}"]'); await pg.wait_for_timeout(200)


async def run(T):
    pg = await T.page()
    await pg.wait_for_function('!!window.PCX', timeout=20000)
    await open_pdf(pg, sample('jp_text.pdf'), 3)
    # 四角：色・太さ・線種
    await pg.evaluate("setTool('rect')"); await pg.wait_for_timeout(200)
    T.ok(await pg.evaluate("!!document.querySelector('#props [data-fadd]')"), '右の欄に「書式を登録」')
    await set_field(pg, 'color', '#ff0000'); await set_field(pg, 'width', '3'); await set_field(pg, 'dash', 'dash')
    await reg(pg)
    await set_field(pg, 'color', '#0000ff'); await set_field(pg, 'width', '6'); await set_field(pg, 'dash', 'solid')
    s = await pg.evaluate(ST, 'rect')
    T.ok(s['color'] == '#0000ff' and s['width'] == 6 and s['dash'] == 'solid', '（別の書式にした）', s)
    await pg.screenshot(path=lib.os.path.join(lib.HERE, 'out', 'c28_screen.png'), clip={'x': 1220, 'y': 120, 'width': 220, 'height': 420})   # 目で見る用
    await call(pg)
    s = await pg.evaluate(ST, 'rect')
    T.ok(s['color'] == '#ff0000' and s['width'] == 3 and s['dash'] == 'dash', '四角：呼び出すと色・太さ・線種が戻る', s)
    # 蛍光ペン：不透明度
    await pg.evaluate("setTool('hlpen')"); await pg.wait_for_timeout(200)
    await pg.evaluate("Object.assign(S.styles.hlpen,{color:'#00ff00',width:12,opacity:0.6});renderProps()")
    await reg(pg)
    await pg.evaluate("Object.assign(S.styles.hlpen,{color:'#ffe600',width:8,opacity:0.3});renderProps()")
    await call(pg)
    s = await pg.evaluate(ST, 'hlpen')
    T.ok(s['color'] == '#00ff00' and s['width'] == 12 and abs(s['opacity'] - 0.6) < 1e-6, '蛍光ペン：不透明度も戻る', s)
    # 文字：書体
    await pg.evaluate("setTool('text')"); await pg.wait_for_timeout(200)
    fonts = await pg.evaluate("Object.keys(FONTS)")
    f2 = [f for f in fonts if f != 'gothic'][0]
    await pg.evaluate("f=>{Object.assign(S.styles.text,{font:f,size:18,color:'#123456'});renderProps()}", f2)
    await reg(pg)
    await pg.evaluate("Object.assign(S.styles.text,{font:'gothic',size:10,color:'#000000'});renderProps()")
    await call(pg)
    s = await pg.evaluate(ST, 'text')
    T.ok(s['font'] == f2 and s['size'] == 18 and s['color'] == '#123456', '文字：書体・大きさ・色が戻る', s)
    T.ok(await pg.evaluate("S.dirty") is False, '道具の既定に当てても変更ありにならない')
    # PC の道具（文字の強調）：色・不透明度、pcx.tm に残る
    await pg.evaluate("setTool('tmhl')"); await pg.wait_for_timeout(200)
    await pg.evaluate("Object.assign(S.styles.tmhl,{color:'#ff00ff',opacity:0.5});renderProps()")
    await reg(pg)
    await pg.evaluate("Object.assign(S.styles.tmhl,{color:'#ffe600',opacity:0.3});renderProps()")
    await call(pg)
    s = await pg.evaluate(ST, 'tmhl')
    T.ok(s['color'] == '#ff00ff' and abs(s['opacity'] - 0.5) < 1e-6, '文字の強調：色・濃さが戻る', s)
    # 選んだ書き込みに当てる・元に戻す
    await pg.evaluate("setTool('select')")
    await pg.evaluate("(()=>{const p=S.pages[0];p.anns.push({id:'fv1',type:'rect',x:100,y:100,w:80,h:50,color:'#00aa00',width:1,fill:'',dash:'solid'});S.sel={pid:p.id,aid:'fv1'};renderAll()})()")
    await pg.wait_for_timeout(200)
    await call(pg)
    a = await pg.evaluate("S.pages[0].anns.find(a=>a.id==='fv1')")
    T.ok(a['color'] == '#ff0000' and a['width'] == 3 and a['dash'] == 'dash', '選んだ書き込みに当てると変わる', a)
    T.ok(await pg.evaluate("S.dirty") is True, '変更ありになる')
    await pg.keyboard.press('Control+z'); await pg.wait_for_timeout(300)
    a = await pg.evaluate("S.pages[0].anns.find(a=>a.id==='fv1')")
    T.ok(a['color'] == '#00aa00' and a['width'] == 1, '元に戻せる', a)
    # 最大 8 件
    await pg.evaluate("setTool('line')"); await pg.wait_for_timeout(200)
    for i in range(9):
        if await pg.evaluate("!document.querySelector('#props [data-fadd]').disabled"):
            await reg(pg)
    T.ok(len(await pg.evaluate("PCX.fav.load().line")) == 8 and await pg.evaluate("document.querySelector('#props [data-fadd]').disabled"), '道具ごとに最大 8 件')
    await pg.click('#props [data-fx="0"]'); await pg.wait_for_timeout(150)
    T.ok(len(await pg.evaluate("PCX.fav.load().line")) == 7, '× で消せる')
    T.ok(not pg.errs, 'エラーなし', pg.errs[:3])
    # 再読み込みしても道具の既定と登録が残る
    await pg.reload(); await pg.wait_for_function('!!window.PCX', timeout=20000)
    s = await pg.evaluate(ST, 'rect'); h = await pg.evaluate(ST, 'hlpen'); t = await pg.evaluate(ST, 'text')
    T.ok(s['color'] == '#ff0000' and s['width'] == 3 and s['dash'] == 'dash', '再読み込み：四角の既定が同じ', s)
    T.ok(h['color'] == '#00ff00' and abs(h['opacity'] - 0.6) < 1e-6, '再読み込み：蛍光ペンの既定が同じ', h)
    T.ok(t['font'] == f2 and t['size'] == 18, '再読み込み：文字の書体・大きさが同じ', t)
    m = await pg.evaluate(ST, 'tmhl')
    T.ok(m['color'] == '#ff00ff' and abs(m['opacity'] - 0.5) < 1e-6, '再読み込み：文字の強調の既定が同じ', m)
    F = await pg.evaluate("PCX.fav.load()")
    T.ok(len(F.get('rect', [])) == 1 and len(F.get('hlpen', [])) == 1 and len(F.get('text', [])) == 1 and len(F.get('line', [])) == 7, '再読み込み：登録した一覧が残る', {k: len(v) for k, v in F.items()})
