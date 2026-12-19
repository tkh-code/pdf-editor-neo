TITLE = 'PC だけの機能の土台：PC で pc.js と「PDF 編集」、iPad では読み込まない・表示だけ'
TIMEOUT = 240
import lib
from lib import sample, open_pdf

IPAD_UA = ('Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) '
           'Version/17.5 Mobile/15E148 Safari/604.1')
STATE = """({pc: !!window.VGN_PC, pcx: !!window.PCX,
  res: performance.getEntriesByType('resource').filter(r => /\\/pc\\.js/.test(r.name)).length,
  grp: !!document.querySelector('#tbox .tbx-g[data-g="pcedit"]'),
  mode: !!document.getElementById('bPcMode'), modeTxt: (document.getElementById('bPcMode')||{}).textContent})"""
# PC で入れた形（文字の強調）を、pc.js の無い端末に入れたつもりで置く
PC_ANN = """(() => { const p = S.pages[0];
  p.anns.push({id:'pcx1', type:'tmark', pc:1, kind:'hl', x:100, y:100, w:120, h:14, q:[[100,100,120,14]], color:'#ffe600', opacity:.4,
    prims:[{k:'rect', x:100, y:100, w:120, h:14, fill:'#ffe600', opacity:.4}]});
  renderLayer(p); return true; })()"""


async def ipad_page(T, q=''):
    wk = await T.webkit()
    ctx = await wk.new_context(viewport={'width': 1024, 'height': 1300}, device_scale_factor=2, has_touch=True,
                               is_mobile=True, user_agent=IPAD_UA)
    T._ctxs.append(ctx)
    pg = await ctx.new_page()
    pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await lib.goto_app(pg, q)
    return pg


async def run(T):
    # PC（Edge・マウス）
    pg = await T.page()
    await pg.wait_for_function('!!window.PCX', timeout=20000)   # pc.js は起動の後（load の後）に読む
    s = await pg.evaluate(STATE)
    T.ok(s['pc'] and s['pcx'] and s['res'] == 1, 'PC：pc.js を読み込む', s)
    T.ok(s['grp'], 'PC：道具箱に「PDF 編集」グループが出る', s)
    t = await pg.evaluate("(()=>{const r=performance.getEntriesByType('resource').find(r=>/\/pc\.js/.test(r.name));const n=performance.getEntriesByType('navigation')[0];return r&&[Math.round(r.startTime),Math.round(n.loadEventEnd||n.loadEventStart)]})()")
    T.ok(t and t[0] >= t[1] - 1, 'PC：pc.js は起動の後（load の後）に読む（起動の重さは変えない）', t)
    T.ok(await pg.evaluate("[...document.querySelectorAll('#tbox .tbx-fly [data-tool]')].filter(b=>['tsel','tmhl','tmul','tmso'].includes(b.dataset.tool)).length") == 4, 'PC：「PDF 編集」に文字の選択・強調・下線・取消線')
    T.ok(s['mode'] and '自動' in s['modeTxt'], 'PC：メニューに「PC の機能：自動」', s['modeTxt'])
    arm = await pg.evaluate("[(setTool('ink'), PCX.armed()), (setTool('hlpen'), PCX.armed()), (setTool('tsel'), PCX.armed()), (setTool('select'), PCX.armed())]")
    T.ok(arm == [False, False, True, False], 'PC：ポインタの受け口は PDF 編集の道具のときだけ（ペン・蛍光ペンでは付かない）', arm)
    await open_pdf(pg, sample('jp_text.pdf'), 3)
    await pg.evaluate(PC_ANN)
    pe = await pg.evaluate("getComputedStyle(document.querySelector('.ann[data-aid=pcx1]')).pointerEvents")
    T.ok(pe != 'none', 'PC：PC の書き込みは選べる', pe)
    T.ok(not pg.errs, 'PC：エラーなし', pg.errs[:3])
    pg2 = await T.page(goto=False)
    await lib.goto_app(pg2, '?pc=0')
    await pg2.wait_for_load_state('load'); await pg2.wait_for_timeout(500)
    s = await pg2.evaluate(STATE)
    T.ok(not s['pc'] and s['res'] == 0 and not s['grp'], 'PC で ?pc=0：読み込まない', s)

    # iPad 相当（WebKit・iPad の UA・タッチ）
    ip = await ipad_page(T)
    await ip.wait_for_load_state('load'); await ip.wait_for_timeout(500)
    s = await ip.evaluate(STATE)
    T.ok(not s['pc'] and not s['pcx'] and s['res'] == 0, 'iPad：pc.js を読み込まない（読み込む量 +0）', s)
    T.ok(not s['grp'], 'iPad：「PDF 編集」グループは出ない', s)
    await open_pdf(ip, sample('jp_text.pdf'), 3)
    await ip.evaluate(PC_ANN)
    info = await ip.evaluate("""(() => { const d = document.querySelector('.ann[data-aid=pcx1]');
      return d && {pe: getComputedStyle(d).pointerEvents, svg: !!d.querySelector('svg rect'), w: d.getBoundingClientRect().width}; })()""")
    T.ok(info and info['svg'] and info['w'] > 50, 'iPad：PC の書き込みを表示する', info)
    T.ok(info and info['pe'] == 'none', 'iPad：PC の書き込みは選べない（表示だけ）', info)
    hit = await ip.evaluate("NBX && NBX.lassoHit ? NBX.lassoHit(S.pages[0].anns.find(a=>a.id==='pcx1'), [[0,0],[999,0],[999,999],[0,999]]) : 'none'")
    T.ok(hit in (False, 'none'), 'iPad：投げ縄でも選ばれない', hit)
    data = await lib.export_pdf(ip, 'flat')
    import pymupdf
    d = pymupdf.open(stream=data, filetype='pdf')
    dr = [x for x in d[0].get_drawings() if x.get('fill') and abs(x['rect'].x0 - 100) < 1 and abs(x['rect'].width - 120) < 1]
    T.ok(len(dr) == 1 and abs((dr[0].get('fill_opacity') or 1) - 0.4) < 0.05, 'iPad：保存しても消えない（半透明の塗り）', [(x['rect'], x.get('fill_opacity')) for x in dr])
    T.ok(any(a['id'] == 'pcx1' for a in await ip.evaluate('S.pages[0].anns')), 'iPad：データも残る')
    T.ok(not ip.errs, 'iPad：エラーなし', ip.errs[:3])
    ip2 = await ipad_page(T, '?pc=1')
    await ip2.wait_for_function('!!window.PCX', timeout=20000)
    s = await ip2.evaluate(STATE)
    T.ok(s['pc'] and s['res'] == 1 and s['grp'], 'iPad で ?pc=1（手動で入）：読み込む', s)
