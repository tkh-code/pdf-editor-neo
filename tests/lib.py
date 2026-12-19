# 回帰試験の共通部品（run_all.py から使う）
import asyncio, base64, os, math, time, traceback

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
SAMPLES = os.path.join(HERE, 'samples')
PRIVATE = os.path.join(HERE, 'private')
PORT = int(os.environ.get('NB_PORT', '8890'))   # 元の very goodnote の試験と同時に流すときは NB_PORT で変える
URL = f'http://127.0.0.1:{PORT}/'


class Skip(Exception):
    """その試験を飛ばす（必要なファイルがないなど）。合計には数えない。"""


class T:
    """試験の実行状態。ok() で結果を貯め、perf() で速度の数値を貯める。"""

    def __init__(self, pw, edge, out):
        self.pw, self.edge, self.out = pw, edge, out
        self._webkit = None
        self.case = ''
        self.res = []      # (case, ok, msg, extra)
        self.perfs = []    # (case, name, value, unit)
        self.skips = []    # (case, reason)
        self._ctxs = []

    def ok(self, cond, msg, extra=''):
        c = bool(cond)
        self.res.append((self.case, c, msg, extra))
        ex = '' if extra in ('', None) else ' ' + _short(extra)
        print(f"  {'OK' if c else 'NG'} {msg}{ex}", flush=True)
        return c

    def perf(self, name, value, unit=''):
        self.perfs.append((self.case, name, value, unit))
        print(f'  -- {name}: {value} {unit}', flush=True)

    async def webkit(self):
        if not self._webkit:
            self._webkit = await self.pw.webkit.launch(headless=True)
        return self._webkit

    async def page(self, engine='edge', width=1440, height=900, dsf=1, touch=False, goto=True):
        b = await self.webkit() if engine == 'webkit' else self.edge
        ctx = await b.new_context(viewport={'width': width, 'height': height}, device_scale_factor=dsf, has_touch=touch,
                                  accept_downloads=True)
        self._ctxs.append(ctx)
        pg = await ctx.new_page()
        pg.ctx = ctx
        pg.errs = []
        pg.logs = []
        pg.ans = None
        pg.on('pageerror', lambda e: pg.errs.append(str(e)))
        pg.on('console', lambda m: pg.logs.append(m.text))

        def dlg(d):
            if d.type == 'prompt':
                asyncio.ensure_future(d.accept(pg.ans if pg.ans is not None else d.default_value))
            else:
                asyncio.ensure_future(d.accept())
        pg.on('dialog', dlg)
        if goto:
            await goto_app(pg)
        return pg

    async def close_case(self):
        for c in self._ctxs:
            try:
                await c.close()
            except Exception:
                pass
        self._ctxs = []


def _short(x, n=300):
    s = str(x)
    return s if len(s) <= n else s[:n] + '…'


async def goto_app(pg, q=''):
    extra = os.environ.get('NB_QUERY', '')   # 例 NB_QUERY=pc=0：pc.js あり・なしの見比べ
    if extra:
        q = (q + '&' if q else '?') + extra
    await pg.goto(URL + 'index.html' + q)
    await pg.wait_for_function("typeof S!=='undefined' && typeof exportPDF==='function' && typeof setZoom==='function'", timeout=60000)
    await pg.wait_for_timeout(1500)


def sample(name):
    p = os.path.join(SAMPLES, name)
    if not os.path.exists(p):
        raise Skip('見本がない: ' + name)
    return p


async def open_pdf(pg, path, n=None, timeout=120000, settle=1200):
    """#fOpen にファイルを入れて開く。n を渡すとページ数がそろうまで待つ。
    すでに開いているときは #fOpen を使わない：#fOpen の onchange は openFiles(e.target.files) の直後に
    value='' で FileList を空にし、notebook.js の openFiles は自動保存を await してから files を読むので、
    2 つ目のファイルが空になって何も開かない（c09 で別に確かめる）。そのときは試験用の input から配列にして渡す。"""
    stem = os.path.splitext(os.path.basename(path))[0]
    if await pg.evaluate('S.pages.length>0'):
        await pg.evaluate("""()=>{if(!document.getElementById('tFile')){const i=document.createElement('input');i.type='file';i.id='tFile';i.hidden=true;document.body.appendChild(i);
          i.onchange=()=>{const f=[...i.files];i.value='';openFiles(f,'open')}}}""")
        await pg.set_input_files('#tFile', path)
    else:
        await pg.set_input_files('#fOpen', path)
    cond = f"S.pages.length>0 && (S.fileName||'').startsWith({stem!r})"
    if n:
        cond += f' && S.pages.length==={n}'
    await pg.wait_for_function(cond, timeout=timeout)
    # neo v1.1.8：注釈のある PDF は PDF.js で先に出し、注釈の取り込みは後から（PJ_PENDING が 0 になるまで待つ）
    await pg.wait_for_function("!(window.PJ_PENDING > 0)", timeout=timeout)
    await pg.wait_for_timeout(settle)


async def export_pdf(pg, mode='annot', pages='S.pages'):
    """exportPDF で書き出した PDF のバイト列。mode は 'annot'（注釈として）／'flat'（固定）。"""
    js = """(async m=>{const bl=await exportPDF(%s,{annotMode:m});const u=new Uint8Array(await bl.arrayBuffer());
      let s='';for(let i=0;i<u.length;i+=32768)s+=String.fromCharCode.apply(null,u.subarray(i,i+32768));return btoa(s)})""" % pages
    return base64.b64decode(await pg.evaluate(js, mode))


async def page_box(pg, idx=0):
    """idx 番目のページの画面上の左上と倍率。"""
    return await pg.evaluate("""(i=>{const el=pageEl(S.pages[i].id);const r=el.getBoundingClientRect();return [r.left,r.top,S.zoom]})""", idx)


async def drag(pg, pts, steps=8, idx=0):
    """ページの左上からの画面 px で、マウスのドラッグ。"""
    L, T_, _ = await page_box(pg, idx)
    await pg.mouse.move(L + pts[0][0], T_ + pts[0][1])
    await pg.mouse.down()
    for x, y in pts[1:]:
        await pg.mouse.move(L + x, T_ + y, steps=steps)
    await pg.mouse.up()
    await pg.wait_for_timeout(250)


class Pen:
    """CDP で筆圧つきのペン入力を送る。"""

    def __init__(self, pg, cdp):
        self.pg, self.cdp = pg, cdp

    @classmethod
    async def make(cls, pg):
        return cls(pg, await pg.ctx.new_cdp_session(pg))

    async def ev(self, t, x, y, f=0.5, ptype='pen'):
        await self.cdp.send('Input.dispatchMouseEvent', {'type': t, 'x': x, 'y': y, 'button': 'left',
                            'buttons': 0 if t == 'mouseReleased' else 1, 'clickCount': 1, 'pointerType': ptype,
                            'force': 0 if t == 'mouseReleased' else f})

    async def stroke(self, pts, ptype='pen', wait=120):
        """pts は画面座標 [(x, y, 筆圧), ...]。"""
        x, y, f = pts[0]
        await self.ev('mousePressed', x, y, f, ptype)
        for x, y, f in pts[1:]:
            await self.ev('mouseMoved', x, y, f, ptype)
        await self.ev('mouseReleased', pts[-1][0], pts[-1][1], 0, ptype)
        await self.pg.wait_for_timeout(wait)


def wave(L, T_, x0, y0, n=50, dx=4, amp=15, fmin=0.15, fmax=0.9):
    """筆圧が変わる波線の点列（画面座標）。"""
    return [(L + x0 + i * dx, T_ + y0 + amp * math.sin(i / 6), fmin + (fmax - fmin) * abs(math.sin(i / 10))) for i in range(n)]


def now():
    return time.perf_counter()


# ページの絵（アプリが描いた img）を元の大きさのまま数える：[幅, 黒っぽい画素数]
DARK_JS = """(async i=>{const el=pageEl(S.pages[i].id);el.scrollIntoView();
  for(let k=0;k<150;k++){const im=el.querySelector('canvas.pgc');if(im&&im.width>0)break;await new Promise(r=>setTimeout(r,100));}
  const im=el.querySelector('canvas.pgc');if(!im||!im.width)return null;
  const c=document.createElement('canvas');c.width=im.width;c.height=im.height;
  const g=c.getContext('2d');g.drawImage(im,0,0);const d=g.getImageData(0,0,c.width,c.height).data;let n=0;
  for(let k=0;k<d.length;k+=4)if(d[k]+d[k+1]+d[k+2]<450)n++;return [c.width,n]})"""


def ref_dark(path, i, width):
    """PyMuPDF で同じ幅に描いた同じページの黒っぽい画素数（基準）"""
    import pymupdf
    p = pymupdf.open(path)[i]
    k = width / p.rect.width
    pm = p.get_pixmap(matrix=pymupdf.Matrix(k, k), alpha=False)
    s = pm.samples
    return sum(1 for j in range(0, len(s), 3) if s[j] + s[j + 1] + s[j + 2] < 450)


async def dark_vs_ref(pg, path, i):
    """[アプリの黒画素, PyMuPDF の黒画素, 比]"""
    r = await pg.evaluate(DARK_JS, i)
    if not r:
        return [None, None, 0]
    ref = ref_dark(path, i, r[0])
    return [r[1], ref, round(r[1] / ref, 3) if ref else 0]


# NG の原因の見立て（文言の一部 → 原因と場所）。新しい NG を調べたらここに足す
KNOWN = [
    ('#fOpen で 2 つ目', '開いている間に「開く」が効かない：index.html 2178 行の #fOpen.onchange が openFiles(e.target.files) の直後に value="" で FileList を空にし、'
     'notebook.js 2017 行の openFiles の包みが autosave(true) を await してから files を読むので空になる。[...e.target.files] で写してから渡せば直る（アプリ側）'),
    ('文字の位置が動かない', '注釈として保存した文字が開き直すたびに右 2pt・下 1pt ずれる：pdfcore.py add_native（text は Rect(a.x, a.y, …)）と import_annots（"x": r.x0 + 2, "y": r.y0 + 1）の'
     '食い違い。書き出しで 2/1 を引くか、読み込みで足さない（アプリ側）'),
    ('筆圧', '注釈として保存すると筆圧が戻らない：pdfcore.py は筆圧の見た目（AP）だけ差し替え、このソフト用の印（subject など）を書かず、import_annots も読まない。'
     '開き直すと太さ一定の手書きになる（docs §4 の「このソフト用の印で持つ」は未実装）（アプリ側）'),
]


def cause_of(msg, extra=''):
    t = str(msg) + ' ' + str(extra)
    if 'text：位置' in t:
        t += ' 文字の位置が動かない'
    for k, v in KNOWN:
        if k in t:
            return v
    return ''
