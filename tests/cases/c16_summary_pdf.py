TITLE = 'PC：指摘一覧・注釈の一覧を PDF に（A4 の表、未対応だけ、折り返し、日本語の文字）'
TIMEOUT = 180
import base64
import pymupdf
from lib import sample, open_pdf

SETUP = """(() => { const p = S.pages[0], q = S.pages[1];
  p.anns.push({id:nid(), type:'issue', n:1, x:100, y:300, text:'梁符号 G1 を G2 に直す。' + '長い指摘の内容。'.repeat(12), color:'#e00000', size:9});
  p.anns.push({id:nid(), type:'issue', n:2, x:100, y:200, text:'スリーブ位置 H-400×200', done:true, color:'#e00000', size:9});
  q.anns.push({id:nid(), type:'text', x:80, y:90, text:'2 ページ目の文字', font:'gothic', size:12, color:'#e00000'});
  q.anns.push({id:nid(), type:'tmark', pc:1, kind:'rp', q:[[60,120,40,11]], text:'01 柱', rep:'C2', color:'#e00000', x:60, y:120, w:40, h:11});
  window._sv = null; window.saveBlob = async (n, g) => { const b = await g(); const u = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); window._sv = {n, b64: btoa(s)}; };
  return true; })()"""


async def saved(pg):
    await pg.wait_for_function('window._sv', timeout=60000)
    sv = await pg.evaluate('window._sv')
    await pg.evaluate('window._sv=null')
    raw = base64.b64decode(sv['b64'])
    d = pymupdf.open(stream=raw, filetype='pdf')
    d.raw_len = len(raw)
    return sv['n'], d


async def run(T):
    pg = await T.page()
    await pg.wait_for_function('!!window.PCX', timeout=20000)
    await open_pdf(pg, sample('jp_text.pdf'), 3)
    await pg.evaluate(SETUP)
    await pg.evaluate("openIssues()")
    T.ok(await pg.evaluate("!!document.getElementById('isPdf')"), '指摘一覧の画面に「PDF に書き出す」')
    await pg.click('#isPdf')
    n, d = await saved(pg)
    t = ''.join(p.get_text() for p in d)
    T.ok(n.endswith('_指摘一覧.pdf'), '指摘一覧：ファイル名', n)
    T.ok('指摘一覧' in t and '全 2 件・未対応 1 件' in t, '指摘一覧：題と件数', t[:60])
    T.ok('梁符号 G1 を G2 に直す' in t and 'スリーブ位置 H-400×200' in t and '対応済' in t and '未対応' in t, '指摘一覧：内容と状態（英数字・記号も）')
    p0 = d[0]
    words = p0.get_text('words')
    right = max(w[2] for w in words if w[4] not in ('未対応', '対応済'))
    T.ok(right < 595.28 - 30, '指摘一覧：内容が紙の右へはみ出さない（折り返す）', round(right, 1))
    T.ok(t.index('梁符号') < t.index('スリーブ'), '指摘一覧：番号順', [t.index('梁符号'), t.index('スリーブ')])
    await pg.check('#isOpenOnly')
    await pg.click('#isPdf')
    n, d = await saved(pg)
    t = ''.join(p.get_text() for p in d)
    T.ok('全 1 件' in t and 'スリーブ' not in t, '指摘一覧：「未対応だけ表示」なら未対応だけ', t[:60])
    await pg.evaluate("document.getElementById('dIssues').close()")
    # 注釈の一覧（メニュー）
    T.ok(await pg.evaluate("[...document.querySelectorAll('#moreMenu [data-sec=pcedit] button')].some(b=>b.textContent.includes('注釈の一覧'))"), 'メニューの「PDF 編集」に「注釈の一覧（PDF）」')
    await pg.evaluate("PCX.summaryPDF(false)")
    n, d = await saved(pg)
    t = ''.join(p.get_text() for p in d)
    T.ok(n.endswith('_注釈一覧.pdf') and '全 4 件' in t, '注釈の一覧：4 件', [n, t[:60]])
    T.ok('2 ページ目の文字' in t and '「01 柱」→「C2」' in t and '文字の置換' in t, '注釈の一覧：文字・置換の内容と種類', t[-200:])
    size = d.raw_len
    T.ok(size < 600_000, '注釈の一覧：フォントは使った文字だけ（600KB 未満）', size)
    T.ok(not pg.errs, 'エラーなし', pg.errs[:3])
