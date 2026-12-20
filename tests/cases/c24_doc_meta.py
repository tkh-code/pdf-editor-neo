TITLE = 'PC：文書のプロパティ（題名・作成者・サブタイトル・キーワード、保存した PDF の文書情報、元に戻す、一部だけ書き出し）'
TIMEOUT = 180
import pymupdf
import lib
from lib import sample, open_pdf


async def run(T):
    pg = await T.page()
    await pg.wait_for_function('!!window.PCX', timeout=20000)
    await open_pdf(pg, sample('jp_text.pdf'), 3)
    T.ok(await pg.evaluate("[...document.querySelectorAll('#moreMenu [data-sec=pcedit] button')].some(b=>b.textContent.includes('文書のプロパティ'))"), 'メニューに「文書のプロパティ」')
    await pg.evaluate("PCX.openMeta()")
    T.ok(await pg.evaluate("document.getElementById('pcxMeta').open"), '画面が開く')
    vals = {'title': '日吉津グランルーフ 構造計算書', 'author': 'テクトニカ', 'subject': '適判 追加質疑', 'keywords': '構造, 計算書'}
    for k, v in vals.items():
        await pg.fill(f'#pcxMeta [data-m={k}]', v)
    await pg.click('#pcxMeta [data-save]'); await pg.wait_for_timeout(200)
    T.ok(await pg.evaluate("S.pages[0].docMeta && S.pages[0].docMeta.author") == 'テクトニカ', '先頭のページに持つ（自動保存・同時編集でも残る）')
    for mode in ('flat', 'annot'):
        d = pymupdf.open(stream=await lib.export_pdf(pg, mode), filetype='pdf')
        m = d.metadata
        T.ok(all(m.get(k) == v for k, v in vals.items()), f'{mode}：保存した PDF の文書情報', {k: m.get(k) for k in vals})
    d = pymupdf.open(stream=await lib.export_pdf(pg, 'flat', '[S.pages[2]]'), filetype='pdf')
    T.ok(d.metadata.get('title') == vals['title'], '一部だけ書き出しても入る（先頭のページを含まなくても）', d.metadata.get('title'))
    await pg.keyboard.press('Control+z'); await pg.wait_for_timeout(300)
    T.ok(await pg.evaluate("!S.pages.some(p=>p.docMeta)"), '元に戻せる')
    T.ok(not pg.errs, 'エラーなし', pg.errs[:3])
