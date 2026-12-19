# 重さの予算：基準の値を測る（run_all.py には入れない。単独で流す）
#   python -X utf8 tests/perf_budget.py                           … 測って tests/out/perf_budget_<日時>.json に書く
#   python -X utf8 tests/perf_budget.py --compare tests/out/前回.json … 前回との差と予算超えを表で出す
#   引数：--port 8890  --out 出力JSON  --reps 5  --only ipad|pc
# 2 つの条件で測る
#   ipad … WebKit・1024×1300・倍率 2・タッチ・iPad の UA（notebook.js の IOS 判定が iPad と見なす）。WebKit は CPU を落とせないのでそのまま
#   pc   … Chromium（msedge があれば）・1600×1000・CDP で CPU 1/4（ページのスレッドだけ。PDF.js・Python のワーカーは落ちない）
# 項目（各 reps 回の中央値と最大）
#   a 読み込んだ JS・CSS・wasm のバイト数と一覧（本体の配信分と外部 CDN を分ける）
#   b 起動〜1 ページ目の PDF が描けるまで（多ページ p100.pdf・大きな図面 a3_landscape.pdf）
#   c ペン：書いている間の 1 コマの処理 ms（debug.js の move と同じ）・離して次の画面まで ms（debug.js の up の「画面まで」）
#   d 蛍光ペン：c と同じ
#   e ページ送り・拡大縮小の後の canvas の枚数と合計画素（debug.js の canvas 行と同じ数え方）
#   f 保存（書き込みを入れて「名前を付けて保存」→「注釈として保存」→ファイルができるまで）
#   g 長いタスク（PerformanceObserver longtask、Chromium のみ）の数と最大
import argparse, asyncio, datetime, json, os, socket, statistics, subprocess, sys, time, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import lib  # noqa: E402

QUERY = ''
SAMPLE_MULTI = 'p100.pdf'          # 多ページ
SAMPLE_BIG = 'a3_landscape.pdf'    # 大きな図面相当（A3 横・線 2 万本）
IPAD_UA = ('Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) '
           'Version/17.5 Mobile/15E148 Safari/604.1')
COND = {
    'ipad': dict(engine='webkit', width=1024, height=1300, dsf=2, touch=True, mobile=True, ua=IPAD_UA, rate=1),
    'pc': dict(engine='chromium', width=1600, height=1000, dsf=1, touch=False, mobile=False, ua=None, rate=4),
}

# 予算：基準の値に対して「+pct % と +abs（単位そのもの）の大きいほう」まで可。超えたら --compare で「超過」
# （2 回流したときのばらつきから決めた。docs に書くときはここを写す）
BUDGET = {
    'a.': (5, 0),                 # バイト数：+5 %（pc.js が iPad で読まれたら必ず超える）
    'b.': (20, 300),              # 起動〜1 ページ目
    'c.': (25, 5), 'd.': (25, 5),   # 下に無い c・d（離して書いている線が外れるまで・離した処理の同期部分）
    'c.move_med': (25, 1.0), 'c.move_max': (50, 8),
    'c.up_paint_med': (25, 15), 'c.up_paint_max': (50, 40),
    'd.move_med': (25, 1.0), 'd.move_max': (50, 8),
    'd.up_paint_med': (25, 15), 'd.up_paint_max': (50, 40),
    'e.': (10, 0),                # canvas の枚数・画素
    'f.': (25, 150),              # 保存
    'g.': (50, 2),                # 長いタスク：数は +50 %か +2 本、最大は別に下
    'g.max': (30, 50),
}


def budget_of(key):
    """いちばん長く一致する頭の予算。g の .max は 'g.max'"""
    if key.startswith('g.') and key.endswith('.max'):
        return BUDGET['g.max']
    best = max((k for k in BUDGET if key.startswith(k)), key=len, default=None)
    return BUDGET[best] if best else (25, 0)


def port_free(p):
    s = socket.socket()
    try:
        s.bind(('127.0.0.1', p))
        return True
    except OSError:
        return False
    finally:
        s.close()


# ---- ページに入れる計測（アプリのコードは変えない） ----
# 長いタスク：いまの区切り（__ph）ごとに貯める。Chromium のみ（WebKit は longtask を出さない）
INIT = """(()=>{window.__ph='load';window.__lt=[];try{new PerformanceObserver(l=>{for(const e of l.getEntries())__lt.push([window.__ph,e.duration,e.startTime])})
 .observe({type:'longtask',buffered:true});window.__ltOK=(PerformanceObserver.supportedEntryTypes||[]).includes('longtask')}catch(e){window.__ltOK=false}})()"""
# 1 ページ目の絵が出るまで：#fOpen の change（ファイルを入れた時刻）から canvas.pgc に幅が付くまで
WATCH_OPEN = """(()=>{window.__open=null;const f=document.getElementById('fOpen');
 f.addEventListener('change',()=>{const t0=performance.now();window.__open={t0};
  const chk=()=>{const p=S.pages&&S.pages[0];const el=p&&pageEl(p.id);const c=el&&el.querySelector('canvas.pgc');
   if(c&&c.width>0){__open.t1=performance.now();__open.n=S.pages.length;return}requestAnimationFrame(chk)};requestAnimationFrame(chk)},true)})()"""
# 書いている間のコマ（debug.js の NBDBG.frame を包む。move は pointermove の処理＋そのコマの描画）
HOOK_DBG = """(()=>{const D=window.NBDBG;if(!D||D.__hooked)return !!D;D.__hooked=true;window.__mv=[];window.__up=[];
 const f=D.frame;D.frame=ms=>{f(ms);__mv.push(D.move)};const u=D.upDone;D.upDone=ms=>{u(ms);__up.push(ms)};return true})()"""
# debug.js の canvasInfo と同じ数え方（DOM の canvas ＋ 作ったがまだ捨てられていない canvas）
CANVAS = """(()=>{const D=window.NBDBG;const all=new Set(document.querySelectorAll('canvas'));
 if(D)D.canvases=D.canvases.filter(r=>{const c=r.deref();if(c)all.add(c);return !!c});
 let n=0,sum=0;for(const c of all){const s=(c.width||0)*(c.height||0);if(!s)continue;n++;sum+=s}return [n,sum]})()"""


def stat(vals):
    v = [x for x in vals if x is not None]
    if not v:
        return None
    return {'med': round(statistics.median(v), 2), 'max': round(max(v), 2), 'n': len(v), 'vals': [round(x, 2) for x in v]}


class Run:
    def __init__(self, pw, cond, name):
        self.pw, self.c, self.name = pw, cond, name
        self.browser = None

    async def launch(self):
        if self.c['engine'] == 'webkit':
            self.browser = await self.pw.webkit.launch(headless=True)
            self.channel = 'webkit'
        else:
            try:
                self.browser = await self.pw.chromium.launch(channel='msedge', headless=True)
                self.channel = 'msedge'
            except Exception:
                self.browser = await self.pw.chromium.launch(headless=True)
                self.channel = 'chromium'
        self.version = self.browser.version

    async def page(self, debug=False):
        c = self.c
        kw = dict(viewport={'width': c['width'], 'height': c['height']}, device_scale_factor=c['dsf'], has_touch=c['touch'],
                  accept_downloads=True)
        if c['mobile']:
            kw['is_mobile'] = True
        if c['ua']:
            kw['user_agent'] = c['ua']
        ctx = await self.browser.new_context(**kw)
        await ctx.add_init_script(INIT)
        pg = await ctx.new_page()
        pg.ctx, pg.errs, pg.res = ctx, [], []
        pg.on('pageerror', lambda e: pg.errs.append(str(e)[:200]))

        async def on_resp(r):
            try:
                url = r.url
                if url.startswith('data:') or url.startswith('blob:'):
                    return
                try:
                    n = len(await r.body())
                except Exception:
                    n = int(r.headers.get('content-length') or 0)
                pg.res.append((time.perf_counter(), url, r.status, n))
            except Exception:
                pass
        ctx.on('response', lambda r: asyncio.ensure_future(on_resp(r)))
        pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        if c['rate'] > 1:
            pg.cdp = await ctx.new_cdp_session(pg)
            await pg.cdp.send('Emulation.setCPUThrottlingRate', {'rate': c['rate']})
        else:
            pg.cdp = await ctx.new_cdp_session(pg) if c['engine'] != 'webkit' else None
        pg.t_nav = time.perf_counter()
        q = [x for x in (('debug=1' if debug else ''), QUERY) if x]   # --query pc=0 などで条件を足す（pc.js あり・なしの見比べ）
        await pg.goto(lib.URL + 'index.html' + ('?' + '&'.join(q) if q else ''))
        await pg.wait_for_function("typeof S!=='undefined' && typeof exportPDF==='function' && typeof setZoom==='function'", timeout=120000)
        pg.t_ready = await pg.evaluate('performance.now()')
        return pg


def classify(res, base):
    """読み込んだもの → JS・CSS・wasm の合計と一覧（本体の配信分 / 外部）"""
    out = {'own': {'js': 0, 'css': 0, 'wasm': 0}, 'ext': {'js': 0, 'css': 0, 'wasm': 0}, 'files': []}
    seen = set()
    for t, url, st, n in res:
        path = url.split('?')[0].split('#')[0]
        ext = path.rsplit('.', 1)[-1].lower() if '.' in path.rsplit('/', 1)[-1] else ''
        kind = {'js': 'js', 'mjs': 'js', 'css': 'css', 'wasm': 'wasm'}.get(ext)
        if not kind or path in seen:
            continue
        seen.add(path)
        own = url.startswith(base)
        name = path[len(base):] if own else path
        out['own' if own else 'ext'][kind] += n
        out['files'].append([name, kind, n, 'own' if own else 'ext'])
    out['files'].sort()
    return out


async def m_startup(R, sample, n_pages):
    """b：ナビゲーション開始〜アプリ準備、ファイルを入れて〜1 ページ目の絵、合計（ページの performance.now 基準）。a・g も一緒に取る"""
    pg = await R.page()
    await pg.evaluate(WATCH_OPEN)
    await pg.evaluate("window.__ph='open'")
    await pg.set_input_files('#fOpen', lib.sample(sample))
    await pg.wait_for_function("window.__open&&window.__open.t1", timeout=180000, polling=50)
    o = await pg.evaluate('window.__open')
    t_draw = time.perf_counter()
    lt = await pg.evaluate("window.__ltOK?__lt.map(x=>x[1]):null")
    # 後から読むもの（Python のワーカーなど）も数えるため少し待つ（worker は 4 秒後に起動）
    res_first = [r for r in pg.res if r[0] <= t_draw]
    await pg.wait_for_timeout(int(os.environ.get('PB_TAIL', '6000')))
    res_all = list(pg.res)
    errs = list(pg.errs)
    await pg.ctx.close()
    return {'ready': pg.t_ready, 'open_draw': o['t1'] - o['t0'], 'total': o['t1'], 'pages': o.get('n'),
            'lt': lt, 'res_first': res_first, 'res_all': res_all, 'errs': errs}


async def stroke_set(pg, tool, n=8):
    """c・d：マウスで n 本書く（1 本 40 回動かす、wp.py と同じ）。コマの ms、離して次の画面まで、書いている線が外れるまで"""
    await pg.evaluate(f"setTool({tool!r})")
    await pg.wait_for_timeout(300)
    await pg.evaluate(HOOK_DBG)
    await pg.evaluate("window.__mv.length=0;window.__up.length=0")
    L, T_, _ = await lib.page_box(pg, 0)
    L, T_ = max(L, 0), max(T_, 0)
    ups, gone = [], []
    for s in range(n):
        x0, y0 = L + 120 + (s % 4) * 150, T_ + 140 + (s // 4) * 140 + (60 if tool == 'hlpen' else 0)
        await pg.mouse.move(x0, y0)
        await pg.mouse.down()
        for k in range(40):
            await pg.mouse.move(x0 + k * 3, y0 + (k % 10) * 2)
            await pg.wait_for_timeout(8)
        t0 = await pg.evaluate("performance.now()")
        await pg.mouse.up()
        g = await pg.evaluate("""(t0=>new Promise(res=>{const s=performance.now();const f=()=>{if(!document.querySelector('.nb-livec')||performance.now()-s>5000)res(performance.now()-t0);else requestAnimationFrame(f)};f()}))""", t0)
        gone.append(g)
        await pg.wait_for_timeout(350)
        ups.append(await pg.evaluate("NBDBG.upPaint"))
    mv = await pg.evaluate("window.__mv.slice()")
    up = await pg.evaluate("window.__up.slice()")
    await pg.evaluate("setTool('select')")
    return {'move_med': statistics.median(mv) if mv else None, 'move_max': max(mv) if mv else None, 'frames': len(mv),
            'up_sync_med': statistics.median(up) if up else None, 'up_paint_med': statistics.median(ups), 'up_paint_max': max(ups),
            'live_gone_med': statistics.median(gone), 'live_gone_max': max(gone)}


async def canvas_now(pg, gc=False):
    if gc and pg.cdp:
        try:
            await pg.cdp.send('HeapProfiler.collectGarbage')
            await pg.wait_for_timeout(200)
        except Exception:
            pass
    return await pg.evaluate(CANVAS)


async def save_ui(pg, engine):
    """f：「名前を付けて保存」→「注釈として保存」→ 保存（PC はダウンロードができるまで、iPad は共有シートが出るまで）"""
    if engine != 'webkit':
        await pg.evaluate("window.showSaveFilePicker=undefined")   # 保存先ダイアログは headless で出せないのでダウンロードに回す（試験だけ）
    await pg.evaluate("openSaveDialog()")   # #bSaveAs と同じ（iPad の画面ではメニューの中に隠れている）
    await pg.wait_for_selector('#dSave[open]')
    await pg.check('input[name=sAnnot][value=annot]')
    if engine == 'webkit':
        t0 = time.perf_counter()
        await pg.click('#sOk')
        await pg.wait_for_selector('.nb-sheet', timeout=180000)
        t = time.perf_counter() - t0
        await pg.click('.nb-sheet [data-x]')
    else:
        async with pg.expect_download(timeout=180000) as dl:
            t0 = time.perf_counter()
            await pg.click('#sOk')
        d = await dl.value
        t = time.perf_counter() - t0
        try:
            await d.delete()
        except Exception:
            pass
    await pg.wait_for_timeout(300)
    return t * 1000


async def m_session(R, engine):
    """c・d・e・f・g を 1 つのページで（?debug=1）"""
    pg = await R.page(debug=True)
    out = {}
    await pg.evaluate("window.__ph='open'")
    await lib.open_pdf(pg, lib.sample(SAMPLE_BIG), 1, timeout=180000, settle=2500)
    await pg.evaluate("setZoom(1)")
    await pg.wait_for_timeout(1500)
    n0 = await pg.evaluate("S.pages[0].anns.length")
    await pg.evaluate("window.__ph='ink'")
    out['c'] = await stroke_set(pg, 'ink')
    await pg.evaluate("window.__ph='hlpen'")
    out['d'] = await stroke_set(pg, 'hlpen')
    out['added'] = await pg.evaluate("S.pages[0].anns.length") - n0   # 16 本入ったか
    # e-1 拡大縮小（大きな図面）
    await pg.evaluate("window.__ph='zoom'")
    for z in (1.5, 2, 3, 2, 1.25, 1):
        await pg.evaluate(f"setZoom({z})")
        await pg.wait_for_timeout(1200)
    await pg.wait_for_timeout(1500)
    out['e_zoom'] = await canvas_now(pg)
    out['e_zoom_gc'] = await canvas_now(pg, gc=True) if pg.cdp else None
    # f 保存（Python の準備を待ってから。初回は準備込みで別に記録）
    await pg.evaluate("window.__ph='save'")
    t0 = time.perf_counter()
    await pg.evaluate("exportPDF(S.pages,{annotMode:'annot'}).then(b=>b.size)")
    out['f_first'] = (time.perf_counter() - t0) * 1000   # exportPDF だけ（画面の操作なし。Python はもう準備できている）
    out['f'] = await save_ui(pg, engine)
    # e-2 ページ送り（多ページ）
    await pg.evaluate("window.__ph='open2'")
    await lib.open_pdf(pg, lib.sample(SAMPLE_MULTI), 100, timeout=180000, settle=2500)
    await pg.evaluate("window.__ph='nav'")
    for i in range(1, 16):
        await pg.evaluate(f"scrollToPage(S.pages[{i}].id)")
        await pg.wait_for_timeout(500)
    await pg.wait_for_timeout(2000)
    out['e_nav'] = await canvas_now(pg)
    await pg.evaluate("window.__ph='navzoom'")
    for z in (2, 3, 1):
        await pg.evaluate(f"setZoom({z})")
        await pg.wait_for_timeout(1200)
    for i in range(16, 31, 3):
        await pg.evaluate(f"scrollToPage(S.pages[{i}].id)")
        await pg.wait_for_timeout(500)
    await pg.wait_for_timeout(2000)
    out['e_navzoom'] = await canvas_now(pg)
    out['e_navzoom_gc'] = await canvas_now(pg, gc=True) if pg.cdp else None
    out['lt_ok'] = await pg.evaluate("!!window.__ltOK")
    out['lt'] = await pg.evaluate("__lt.map(x=>[x[0],x[1]])")
    out['errs'] = list(pg.errs)
    await pg.ctx.close()
    return out


async def measure(pw, name, reps, base):
    R = Run(pw, COND[name], name)
    await R.launch()
    print(f'\n== {name}（{R.channel} {R.version}）', flush=True)
    raw = {'startup_multi': [], 'startup_big': [], 'session': []}
    for k in range(reps):
        t = time.time()
        raw['startup_multi'].append(await m_startup(R, SAMPLE_MULTI, 100))
        raw['startup_big'].append(await m_startup(R, SAMPLE_BIG, 1))
        raw['session'].append(await m_session(R, COND[name]['engine']))
        sm, sb, ss = raw['startup_multi'][-1], raw['startup_big'][-1], raw['session'][-1]
        print(f"  {k + 1}/{reps} 起動 多ページ {sm['total']:.0f} 図面 {sb['total']:.0f} ms | ペン move {ss['c']['move_med']:.1f}/{ss['c']['move_max']:.1f}"
              f" 画面まで {ss['c']['up_paint_med']:.0f} | 蛍光 move {ss['d']['move_med']:.1f}/{ss['d']['move_max']:.1f} 画面まで {ss['d']['up_paint_med']:.0f}"
              f" | 保存 {ss['f']:.0f} ms | canvas {ss['e_navzoom']} ({time.time() - t:.0f} 秒)", flush=True)
    await R.browser.close()
    # ---- まとめ ----
    M = {}

    def put(key, vals, unit):
        s = stat(vals)
        if s:
            s['unit'] = unit
            M[key] = s
    first = classify(raw['startup_big'][0]['res_first'], base)
    alls = [classify(r['res_all'], base) for r in raw['startup_big'] + raw['startup_multi']]
    for sc in ('own', 'ext'):
        for kd in ('js', 'css', 'wasm'):
            put(f'a.{sc}.{kd}', [a[sc][kd] for a in alls], 'B')
        put(f'a.{sc}.total', [sum(a[sc].values()) for a in alls], 'B')
    firsts = [classify(r['res_first'], base) for r in raw['startup_big'] + raw['startup_multi']]
    put('a.own.at_first_draw', [sum(a['own'].values()) for a in firsts], 'B')
    for key, src in (('multi', 'startup_multi'), ('big', 'startup_big')):
        put(f'b.{key}.ready', [r['ready'] for r in raw[src]], 'ms')
        put(f'b.{key}.open_to_draw', [r['open_draw'] for r in raw[src]], 'ms')
        put(f'b.{key}.total', [r['total'] for r in raw[src]], 'ms')
    S_ = raw['session']
    for t in ('c', 'd'):
        for k in ('move_med', 'move_max', 'up_sync_med', 'up_paint_med', 'up_paint_max', 'live_gone_med', 'live_gone_max'):
            put(f'{t}.{k}', [s[t][k] for s in S_], 'ms')
    for k in ('e_zoom', 'e_nav', 'e_navzoom', 'e_zoom_gc', 'e_navzoom_gc'):
        if S_[0].get(k):
            put(f'e.{k[2:]}.count', [s[k][0] for s in S_], '枚')
            put(f'e.{k[2:]}.px', [s[k][1] for s in S_], 'px')
    put('f.save_annot', [s['f'] for s in S_], 'ms')
    put('f.export_direct', [s['f_first'] for s in S_], 'ms')
    if S_[0]['lt_ok']:
        for ph in ('ink', 'hlpen', 'zoom', 'save', 'nav', 'navzoom'):
            put(f'g.{ph}.count', [sum(1 for p, d in s['lt'] if p == ph) for s in S_], '本')
            put(f'g.{ph}.max', [max([d for p, d in s['lt'] if p == ph] or [0]) for s in S_], 'ms')
        put('g.startup_big.count', [len(r['lt'] or []) for r in raw['startup_big']], '本')
        put('g.startup_big.max', [max(r['lt'] or [0]) for r in raw['startup_big']], 'ms')
        put('g.startup_multi.count', [len(r['lt'] or []) for r in raw['startup_multi']], '本')
        put('g.startup_multi.max', [max(r['lt'] or [0]) for r in raw['startup_multi']], 'ms')
    bad = [s['added'] for s in S_ if s['added'] != 16]
    if bad:
        raise RuntimeError(f'書いた線の数が 16 本でない回がある: {bad}（ペンの入力が効いていない）')
    errs = sorted({e for r in raw['startup_multi'] + raw['startup_big'] for e in r['errs']} | {e for s in S_ for e in s['errs']})
    return {'browser': f'{R.channel} {R.version}', 'cond': {k: v for k, v in COND[name].items() if k != 'ua'},
            'ua_ipad': bool(COND[name]['ua']), 'metrics': M, 'files_first_draw': first['files'],
            'files_all': alls[0]['files'], 'page_errors': errs[:10]}


def fmt(v, unit):
    if v is None:
        return '-'
    if unit == 'B':
        return f'{v / 1024:,.0f}K'
    if unit == 'px':
        return f'{v / 1e6:.1f}M'
    return f'{v:,.1f}' if abs(v) < 100 else f'{v:,.0f}'


def table(res):
    L = []
    for cname, r in res['conds'].items():
        L.append(f"\n[{cname}] {r['browser']}")
        L.append(f"  {'項目':34s} {'中央値':>10s} {'最大':>10s}  単位")
        for k, s in r['metrics'].items():
            L.append(f"  {k:34s} {fmt(s['med'], s['unit']):>10s} {fmt(s['max'], s['unit']):>10s}  {s['unit']}")
        if r['page_errors']:
            L.append('  ページのエラー: ' + ' / '.join(r['page_errors'][:3]))
    return '\n'.join(L)


def compare(prev, cur):
    L, over = [], 0
    for cname, r in cur['conds'].items():
        p = prev.get('conds', {}).get(cname)
        if not p:
            continue
        L.append(f"\n[{cname}] 前回 {prev.get('when', '')} → 今回 {cur['when']}")
        L.append(f"  {'項目':34s} {'前回':>9s} {'今回':>9s} {'差':>9s} {'差%':>7s} {'予算上限':>9s}  判定")
        for k, s in r['metrics'].items():
            q = p['metrics'].get(k)
            if not q:
                L.append(f"  {k:34s} {'-':>9s} {fmt(s['med'], s['unit']):>9s}  （前回なし）")
                continue
            pct, ab = budget_of(k)
            lim = q['med'] + max(abs(q['med']) * pct / 100, ab)
            d = s['med'] - q['med']
            dp = (d / q['med'] * 100) if q['med'] else 0
            ng = s['med'] > lim
            over += ng
            L.append(f"  {k:34s} {fmt(q['med'], s['unit']):>9s} {fmt(s['med'], s['unit']):>9s} {fmt(d, s['unit']):>9s} {dp:6.0f}% {fmt(lim, s['unit']):>9s}  {'超過' if ng else ''}")
        # 読み込んだファイルの増減（pc.js が iPad で読まれていないかを見る）
        a = {f[0] for f in p.get('files_all', [])}
        b = {f[0] for f in r.get('files_all', [])}
        if b - a:
            L.append('  増えたファイル: ' + ', '.join(sorted(b - a)))
        if a - b:
            L.append('  減ったファイル: ' + ', '.join(sorted(a - b)))
        if cname == 'ipad' and any(f.rsplit('/', 1)[-1] == 'pc.js' for f in b):
            over += 1
            L.append('  超過：iPad で pc.js が読み込まれている')
    L.append(f'\n予算超過 {over} 項目')
    return '\n'.join(L), over


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=8890)
    ap.add_argument('--out')
    ap.add_argument('--compare')
    ap.add_argument('--reps', type=int, default=5)
    ap.add_argument('--only', choices=list(COND))
    ap.add_argument('--query', default='', help='index.html に付ける条件（例 pc=0）')
    a = ap.parse_args()
    global QUERY
    QUERY = a.query
    lib.PORT = a.port
    lib.URL = f'http://127.0.0.1:{a.port}/'
    when = datetime.datetime.now().strftime('%y%m%d_%H%M%S')
    out = a.out or os.path.join(HERE, 'out', f'perf_budget_{when}.json')
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    for s in (SAMPLE_MULTI, SAMPLE_BIG):
        lib.sample(s)   # 無ければ Skip で止まる（make_samples.py で作る）
    srv = None
    if port_free(a.port):
        srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(a.port), '--bind', '127.0.0.1'], cwd=lib.REPO,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(50):
            if not port_free(a.port):
                break
            time.sleep(0.1)
    else:
        try:
            html = urllib.request.urlopen(lib.URL + 'index.html', timeout=5).read().decode('utf-8', 'replace')
        except Exception as e:
            print(f'ポート {a.port} が使用中で、very goodnote を配っていません: {e}')
            return 2
        if 'very goodnote' not in html:
            print(f'ポート {a.port} が使用中で、very goodnote ではありません')
            return 2
        print(f'ポート {a.port} の既存のサーバーを使います（止めません）')
    try:
        from playwright.async_api import async_playwright
        ver = ''
        try:
            ver = subprocess.run(['git', 'log', '-1', '--format=%h %s'], cwd=lib.REPO, capture_output=True, text=True, encoding='utf-8').stdout.strip()[:80]
        except Exception:
            pass
        res = {'when': when, 'git': ver, 'reps': a.reps, 'samples': [SAMPLE_MULTI, SAMPLE_BIG], 'conds': {}}
        async with async_playwright() as pw:
            for name in COND:
                if a.only and name != a.only:
                    continue
                res['conds'][name] = await measure(pw, name, a.reps, lib.URL)
                json.dump(res, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    finally:
        if srv:
            srv.terminate()
            try:
                srv.wait(10)
            except Exception:
                srv.kill()
    print(table(res))
    print('\n書き出し:', out)
    if a.compare:
        prev = json.load(open(a.compare, encoding='utf-8'))
        txt, over = compare(prev, res)
        print(txt)
        return 1 if over else 0
    return 0


if __name__ == '__main__':
    sys.exit(asyncio.run(main()))
