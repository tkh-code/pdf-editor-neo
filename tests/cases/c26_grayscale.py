TITLE = 'PC：グレースケールで保存（色だけ灰色、文字・線は PDF のまま、透明はそのまま、残った色を知らせる、開いている資料は変えない、字句の単体）'
TIMEOUT = 300
import base64, io, os, sys, time
import pymupdf
import lib
from lib import sample, open_pdf

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, 'tests', 'out')
STUB = """() => { window._sv = null; window.saveBlob = async (n, g) => { const b = await g(); const u = new Uint8Array(await b.arrayBuffer()); let s = '';
  for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); window._sv = {n, b64: btoa(s)}; return n; }; }"""


def colorpx(doc, tol=6):
    n = 0
    for pg in doc:
        pix = pg.get_pixmap(dpi=72)
        s = pix.samples
        n += sum(1 for k in range(0, len(s), pix.n) if max(abs(s[k] - s[k + 1]), abs(s[k + 1] - s[k + 2])) > tol)
    return n


def make_color():
    """赤い文字・青い線・緑の塗り・赤い画像・半分透明の青い画像（下に黒い文字）"""
    from PIL import Image
    d = pymupdf.open()
    p = d.new_page(width=595, height=842)
    p.insert_text((50, 80), "RED TEXT", fontsize=30, color=(1, 0, 0))
    p.draw_line((50, 120), (500, 120), color=(0, 0, 1), width=4)
    p.draw_rect(pymupdf.Rect(50, 150, 250, 250), color=None, fill=(0, 0.7, 0))
    im = Image.new('RGB', (40, 40), (255, 0, 0)); b = io.BytesIO(); im.save(b, 'PNG')
    p.insert_image(pymupdf.Rect(300, 150, 400, 250), stream=b.getvalue())
    p.insert_text((50, 340), "UNDER", fontsize=48, color=(0, 0, 0))
    im = Image.new('RGBA', (40, 40), (0, 0, 255, 0))
    for x in range(20):
        for y in range(40):
            im.putpixel((x, y), (0, 0, 255, 255))
    b = io.BytesIO(); im.save(b, 'PNG')
    p.insert_image(pymupdf.Rect(40, 290, 240, 350), stream=b.getvalue())
    # グラデーション（書き換えない色）のページ
    q = d.new_page(width=300, height=200)
    q.draw_rect(pymupdf.Rect(0, 0, 1, 1), color=None, fill=(1, 1, 1))
    sh = d.get_new_xref()
    d.update_object(sh, "<</ShadingType 2/ColorSpace/DeviceRGB/Coords[0 0 300 0]/Function<</FunctionType 2/Domain[0 1]/C0[1 0 0]/C1[0 0 1]/N 1>>>>")
    t, v = d.xref_get_key(q.xref, "Resources")
    rx = int(v.split()[0]) if t == "xref" else q.xref
    d.xref_set_key(rx, "Shading" if t == "xref" else "Resources/Shading", "<</Sh0 %d 0 R>>" % sh)
    cx = q.get_contents()[0]
    d.update_stream(cx, d.xref_stream(cx) + b"\nq 0 0 300 200 re W n /Sh0 sh Q\n")
    path = os.path.join(OUT, 'c26_color.pdf')
    d.save(path)
    return path


def dark_in(page, rect):
    pix = page.get_pixmap(dpi=72, clip=rect)
    s = pix.samples
    return min(sum(s[k:k + 3]) for k in range(0, len(s), pix.n))


async def gray_of(pg):
    await pg.evaluate(STUB)
    await pg.evaluate("PCX.grayPDF()")
    await pg.wait_for_function("window._sv", timeout=120000)
    sv = await pg.evaluate("window._sv")
    info = await pg.evaluate("PCX.lastGray && {info: PCX.lastGray.info, ms: PCX.lastGray.ms}")
    return sv['n'], pymupdf.open(stream=base64.b64decode(sv['b64']), filetype='pdf'), info


async def run(T):
    # 1) 字句の単体（pdfgray.py）
    sys.path.insert(0, ROOT)
    import pdfgray
    g = pdfgray.gray_stream
    T.ok(g(b"0.00001 0 1 rg") == b"0.114 0.114 0.114 rg", '固定小数（0.00001・0・1、指数表記にしない）', g(b"0.00001 0 1 rg"))
    T.ok(g(b"(1 0 0 rg) Tj <31203020302072> Tj") == b"(1 0 0 rg) Tj <31203020302072> Tj", '文字列・16 進の中の「1 0 0 rg」は変えない')
    s = b"BI /W 1 /H 1 /CS /RGB /BPC 8 ID \xff\x00\x00 1 0 0 rg EI 0 1 0 rg"
    T.ok(g(s) == b"BI /W 1 /H 1 /CS /RGB /BPC 8 ID \xff\x00\x00 1 0 0 rg EI 0.587 0.587 0.587 rg", 'インライン画像（ID〜EI）は写すだけ', g(s))
    T.ok(g(b"/L0 cs 50 20 10 scn", {b'L0': None}) == b"/L0 cs 50 20 10 scn", 'Lab など書き換えない色空間の scn はそのまま')
    T.ok(g(b"/C1 cs 1 0 0 scn", {b'C1': 'rgb'}) == b"/C1 cs 0.299 0.299 0.299 scn", 'ICC（N＝3）の scn は灰色に')
    T.ok(g(b"0 0 1 0 k q /DeviceRGB cs Q 1 0 0 sc") == b"0 0 0 0.114 k q /DeviceRGB cs Q 1 0 0 sc", 'CMYK は 0 0 0 K に、q／Q で色空間を戻す')
    T.ok(g(b"% 1 0 0 rg\n") == b"% 1 0 0 rg\n", 'コメントは写すだけ')

    # 2) 画面から：色付きの見本
    pg = await T.page()
    await pg.wait_for_function('!!window.PCX', timeout=20000)
    T.ok(await pg.evaluate("[...document.querySelectorAll('#moreMenu [data-sec=pcedit] button')].some(b=>b.textContent.includes('グレースケール'))"), 'メニューに「グレースケールで保存」')
    path = make_color()
    src = pymupdf.open(path)
    await open_pdf(pg, path, 2)
    dirty0 = await pg.evaluate("S.dirty")
    n, out, info = await gray_of(pg)
    T.ok(n == 'c26_color_グレー.pdf', '保存名は「名前_グレー.pdf」', n)
    T.ok(colorpx(pymupdf.open(path)) > 1000, '（見本は色付き）')
    one = pymupdf.open(); one.insert_pdf(out, from_page=0, to_page=0)
    T.ok(colorpx(one) == 0, '1 ページ目：全画素が灰色（|R−G|,|G−B| ≤ 6）', colorpx(one))
    T.ok(dark_in(out[0], pymupdf.Rect(130, 300, 240, 345)) < 200, '透明な部分は透明のまま（下の文字が見える）', dark_in(out[0], pymupdf.Rect(130, 300, 240, 345)))
    T.ok(dark_in(out[0], pymupdf.Rect(42, 292, 130, 348)) < 400 and dark_in(out[0], pymupdf.Rect(42, 292, 130, 348)) > 30, '不透明な部分は灰色の画像', dark_in(out[0], pymupdf.Rect(42, 292, 130, 348)))
    T.ok(len(out) == len(src) and all(abs(out[i].rect.width - src[i].rect.width) < 0.5 and abs(out[i].rect.height - src[i].rect.height) < 0.5 for i in range(len(src))), 'ページ数・大きさが同じ')
    T.ok(out[0].get_text() == src[0].get_text(), '文字の抽出が元と同じ')
    T.ok(info and info['info']['color_pages'] == [2], 'グラデーションのページは「色が残った」と知らせる', info and info['info'])
    T.ok(await pg.evaluate("S.dirty") == dirty0 and await pg.evaluate("S.fileName") == 'c26_color.pdf', '開いている資料は変えない（変更あり・名前が同じ）')
    T.ok(not out.needs_pass and not out.is_encrypted, 'パスワードは付けない')

    # 3) 実際の見本：jp_text（書き込みも灰色に）・a3_landscape（線 2 万本）・p100
    await open_pdf(pg, sample('jp_text.pdf'), 3)
    await pg.evaluate("(()=>{const p=S.pages[0];p.anns.push({id:'g1',type:'rect',x:100,y:100,w:100,h:60,color:'#ff0000',width:3,fill:'#00ff00'});renderAll()})()")
    n, out, info = await gray_of(pg)
    s0 = pymupdf.open(sample('jp_text.pdf'))
    T.ok(colorpx(out) == 0 and all(out[i].get_text() == s0[i].get_text() for i in range(3)), 'jp_text：書き込みも灰色、文字の抽出は同じ', colorpx(out))
    for name, n_, lim in (('a3_landscape.pdf', 1, 10000), ('p100.pdf', 100, 30000)):
        await open_pdf(pg, sample(name), n_)
        n, out, info = await gray_of(pg)
        s0 = pymupdf.open(sample(name))
        ok = len(out) == n_ and colorpx(_first(out, 3)) == 0 and all(out[i].get_text() == s0[i].get_text() for i in range(min(3, n_)))
        T.ok(ok, f'{name}：灰色・ページ数・文字が同じ', [len(out), info])
        T.ok(info['ms'] < lim, f'{name}：{lim // 1000} 秒以内', info['ms'])
    T.ok(not pg.errs, 'エラーなし', pg.errs[:3])


def _first(doc, k):
    one = pymupdf.open()
    one.insert_pdf(doc, from_page=0, to_page=min(k, len(doc)) - 1)
    return one
