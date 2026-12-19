TITLE = 'トリミング × 同時編集・自動保存：PC で切り取ったページが iPad 相当に届く・開き直しても崩れない'
TIMEOUT = 300
import lib
from lib import sample, open_pdf

IPAD_UA = ('Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) '
           'Version/17.5 Mobile/15E148 Safari/604.1')
PG0 = "(()=>{const p=S.pages[0];return p&&{w:+p.bw.toFixed(1),h:+p.bh.toFixed(1),n:S.pages.length,anns:p.anns.map(a=>[a.type,+(a.x??0).toFixed(1),+(a.y??0).toFixed(1)])}})()"
CH0 = "call('chars',{src:S.pages[0].src,index:S.pages[0].index,rot:S.pages[0].rot}).then(c=>c[0]&&c[0][0])"


async def run(T):
    pc = await T.page()
    await pc.wait_for_function('!!window.PCX', timeout=20000)
    await open_pdf(pc, sample('jp_text.pdf'), 3)
    await pc.evaluate("(()=>{const p=S.pages[0];p.anns.push({id:nid(),type:'rect',x:100,y:150,w:40,h:20,color:'#e00000',width:1});renderLayer(p)})()")
    await pc.click('#bSync'); await pc.wait_for_timeout(500)
    await pc.click('[data-host]')
    try:
        await pc.wait_for_function("window.SYNC && SYNC.code && SYNC.peer && SYNC.peer.open", timeout=30000)
    except Exception:
        raise lib.Skip('同時編集の接続サーバー（PeerJS）につながらない')
    code, token = await pc.evaluate("[SYNC.code, SYNC.token]")
    print('  共有コード', code)
    # iPad 相当：Windows の WebKit は WebRTC でつながらないので、Edge に iPad の UA・タッチ（pc.js は読まない）
    ctx = await T.edge.new_context(viewport={'width': 1024, 'height': 1300}, device_scale_factor=2, has_touch=True, is_mobile=True, user_agent=IPAD_UA)
    T._ctxs.append(ctx)
    ip = await ctx.new_page(); ip.errs = []
    ip.on('pageerror', lambda e: ip.errs.append(str(e)))
    ip.on('dialog', lambda d: d.accept())
    await lib.goto_app(ip, f'?join={code}&t={token}')
    T.ok(await ip.evaluate("!window.VGN_PC && !window.PCX"), 'iPad 相当：pc.js は読まない')
    for _ in range(60):   # 参加の許可（出たら押す）
        if await pc.evaluate("!!document.querySelector('[data-y]')"):
            await pc.click('[data-y]')
        if await ip.evaluate("S.pages.length===3"):
            break
        await pc.wait_for_timeout(500)
    if not await ip.evaluate("S.pages.length===3"):
        raise lib.Skip('iPad 相当と WebRTC でつながらない')
    T.ok(True, 'iPad 相当が参加して 3 ページ届く')
    # PC でトリミング
    await pc.evaluate("PCX.crop([S.pages[0]], [50, 100, 350, 260])")
    await ip.wait_for_function("S.pages[0] && Math.abs(S.pages[0].bw-300)<1", timeout=60000)
    await ip.wait_for_timeout(1500)
    a = await ip.evaluate(PG0)
    T.ok(a['w'] == 300 and a['h'] == 160 and a['n'] == 3, 'iPad 相当：切り取ったページの大きさが届く（300×160）', a)
    T.ok(a['anns'] == [['rect', 50, 50]], 'iPad 相当：書き込みも同じ所（50,50）', a['anns'])
    c = await ip.evaluate(CH0)
    T.ok(c and abs(c[0] - 10) < 0.6 and abs(c[1] - 20.32) < 0.6, 'iPad 相当：新しい PDF の中身も届く（1 文字目が 10,20.3）', c)
    img = await ip.evaluate("(()=>{const el=pageEl(S.pages[0].id);return !!el&&!!el.querySelector('canvas.pgc, img[src]')})()")
    T.ok(img, 'iPad 相当：切り取ったページの絵が出る')
    # iPad 側で書いたものが PC に戻る（差し替えた後の元データでも同時編集が続く）
    await ip.evaluate("(()=>{const p=S.pages[0];pushUndo();p.anns.push({id:nid(),type:'rect',x:10,y:10,w:20,h:10,color:'#0033cc',width:1});renderLayer(p);updateButtons()})()")
    try:
        await pc.wait_for_function("S.pages[0].anns.length===2", timeout=20000)
        ok = True
    except Exception:
        ok = False
    T.ok(ok, 'iPad 相当で書いた四角が PC に届く')
    T.ok(not pc.errs and not ip.errs, 'エラーなし', (pc.errs + ip.errs)[:3])
    # 自動保存から開き直す（PC を読み込み直す）
    await pc.evaluate("NBX.LIB.autosave(true)")
    await pc.wait_for_timeout(1500)
    did = await pc.evaluate("NBX.AS.docId")
    await pc.goto(lib.URL + 'index.html?new')
    await pc.wait_for_function("typeof S!=='undefined' && !!NBX.LIB", timeout=60000)
    await pc.wait_for_timeout(1500)
    if not await pc.evaluate("S.pages.length===3"):   # 開いていなければ、タブか一覧から開く
        await pc.evaluate("(id)=>{const t=document.querySelector(`[data-tab=\"${id}\"]`)||document.querySelector(`[data-id=\"${id}\"]`);t&&t.click()}", did)
    await pc.wait_for_function("typeof S!=='undefined' && S.pages.length===3", timeout=60000)
    await pc.wait_for_function("!(window.PJ_PENDING > 0)", timeout=60000)
    await pc.wait_for_timeout(1500)
    b = await pc.evaluate(PG0)
    T.ok(b['w'] == 300 and b['h'] == 160, '自動保存から開き直しても切り取ったまま（300×160）', b)
    c = await pc.evaluate(CH0)
    T.ok(c and abs(c[0] - 10) < 0.6, '自動保存から開き直しても中身は切り取った PDF', c)
