TITLE = '閲覧モード：開いたら書ける状態・閲覧中は道具箱と PC の欄を隠す・解除で戻る・「開いたら閲覧」なし（PC と iPad 相当）'
TIMEOUT = 180
import lib
from lib import sample, open_pdf

IPAD_UA = ('Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) '
           'Version/17.5 Mobile/15E148 Safari/604.1')
VIS = "(()=>{const b=document.getElementById('tbox');return !!b&&getComputedStyle(b).display!=='none'})()"


async def check(T, pg, tag, pc):
    # 前回「閲覧」と「開いたら閲覧」がオンのまま閉じた状態（neo では localStorage に neo: が付くが、ページの中から書けば同じ）
    await pg.evaluate("localStorage.setItem('pdfedit.nb.view','true');localStorage.setItem('pdfedit.nb.viewDef','true')")
    T.ok(await pg.evaluate("Object.keys(Storage.prototype).length>=0 && localStorage.getItem('pdfedit.nb.view')==='true'"), f'{tag}：前回の閲覧オンを入れた')
    await pg.reload()
    await pg.wait_for_function("typeof S!=='undefined' && typeof setZoom==='function'", timeout=60000)
    if pc:
        await pg.wait_for_function('!!window.PCX', timeout=20000)
    await open_pdf(pg, sample('multi12.pdf'))
    T.ok(await pg.evaluate("!document.getElementById('viewer').classList.contains('nb-viewonly') && !document.body.classList.contains('nb-view')"), f'{tag}：開いたら閲覧モードではない（前回オンのままでも）')
    T.ok(await pg.evaluate(VIS), f'{tag}：書ける状態では道具箱が出ている')
    T.ok(await pg.evaluate("!document.querySelector('[data-viewdef]')"), f'{tag}：「開いたら閲覧」ボタンがない')
    if pc:
        await pg.evaluate("setTool('tsel')")
        await pg.evaluate("(()=>{const pel=pageEl(S.pages[0].id);const b=document.createElement('div');b.className='pcx-bar';b.id='tbar';pel.appendChild(b)})()")
    await pg.click('.nb-viewbtn')
    await pg.wait_for_timeout(300)
    T.ok(await pg.evaluate("document.body.classList.contains('nb-view') && !(" + VIS + ")"), f'{tag}：閲覧モードで道具箱が隠れる')
    if pc:
        T.ok(await pg.evaluate("getComputedStyle(document.getElementById('tbar')).display==='none'"), f'{tag}：閲覧中は PC の欄も隠れる')
        r = await pg.evaluate("(()=>{const r=pageEl(S.pages[0].id).getBoundingClientRect();return [r.left+80,r.top+80]})()")
        await pg.mouse.move(*r); await pg.mouse.down(); await pg.mouse.move(r[0] + 120, r[1] + 10); await pg.mouse.up()
        await pg.wait_for_timeout(300)
        T.ok(await pg.evaluate("!document.querySelector('.pcx-sel')"), f'{tag}：閲覧中は PC の道具（文字の選択）も動かない')
    await pg.screenshot(path=T.out + f'/c19_{tag}_view_on.png')
    await pg.click('.nb-viewbtn')
    await pg.wait_for_timeout(300)
    T.ok(await pg.evaluate("!document.body.classList.contains('nb-view') && " + VIS), f'{tag}：閲覧を解除すると道具箱が戻る')
    T.ok(not pg.errs, f'{tag}：エラーなし', pg.errs[:3])


async def run(T):
    pg = await T.page()
    await check(T, pg, 'PC', True)
    wk = await T.webkit()
    ctx = await wk.new_context(viewport={'width': 1024, 'height': 1300}, device_scale_factor=2, has_touch=True, is_mobile=True, user_agent=IPAD_UA)
    T._ctxs.append(ctx)
    ip = await ctx.new_page(); ip.errs = []
    ip.on('pageerror', lambda e: ip.errs.append(str(e)))
    await lib.goto_app(ip)
    await check(T, ip, 'iPad', False)
