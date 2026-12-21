# -*- coding: utf-8 -*-
"""PDF編集ソフト 処理本体（ブラウザ内の Python = Pyodide で動く）

worker.js から呼ばれ、PyMuPDF でページ描画・文字抽出・PDF書き出しを行う。
ファイルはすべてブラウザの中で処理し、外部には送らない。
"""
import contextlib
import json
import math
import os
import re
import uuid

import pymupdf

FONT_DIR = "/fonts"

# 画面のフォント選択肢 → フォントファイル（fonts/ に同梱、SIL OFL）
FONTS = {
    "gothic": "BIZUDPGothic-Regular.ttf",
    "gothic-b": "BIZUDPGothic-Bold.ttf",
    "mincho": "BIZUDPMincho-Regular.ttf",
    "mono": "BIZUDGothic-Regular.ttf",
}
# 英数字専用：PDF標準フォント（埋め込み不要）
BASE14 = {"arial": "helv", "times": "tiro"}

# 書き出しごとのフォント名の接尾辞（このツールで作ったPDFを再編集したとき、
# 既存の部分フォントと名前がぶつかって文字が欠けるのを防ぐ）
RUN = {"tag": "0"}

# 読み込んだPDF・画像（id → Document / bytes）
SOURCES = {}
IMAGES = {}


def font_args(key):
    """insert_text に渡す fontname / fontfile。"""
    if key in BASE14:
        return {"fontname": BASE14[key]}
    key = key if key in FONTS else "gothic"
    return {"fontname": "F" + key.replace("-", "") + RUN["tag"], "fontfile": FONT_DIR + "/" + FONTS[key]}


_FONT_OBJ = {}
FONT_XREF = {}   # 書き出し中の文書に埋め込んだフォント（名前 → xref）。2ページ目からは参照だけ足す


def _add_font_ref(page, name, xref):
    """ページの /Resources/Font に既存フォントへの参照を足す（フォントを再び埋め込まない）。"""
    doc = page.parent
    t, v = doc.xref_get_key(page.xref, "Resources")
    if t == "xref":
        rx = int(v.split()[0])
        t2, v2 = doc.xref_get_key(rx, "Font")
        if t2 == "xref":
            doc.xref_set_key(int(v2.split()[0]), name, f"{xref} 0 R")
        else:
            doc.xref_set_key(rx, "Font/" + name, f"{xref} 0 R")
    elif t == "dict":
        t2, v2 = doc.xref_get_key(page.xref, "Resources/Font")
        if t2 == "xref":
            doc.xref_set_key(int(v2.split()[0]), name, f"{xref} 0 R")
        else:
            doc.xref_set_key(page.xref, "Resources/Font/" + name, f"{xref} 0 R")
    else:
        return False   # 継承された Resources など。安全のため通常の埋め込みにする
    return True


def page_font(page, key):
    """insert_text に渡すフォント指定。同じ文書では1回だけ埋め込み、他のページは参照する。"""
    if key in BASE14:
        return {"fontname": BASE14[key]}
    key = key if key in FONTS else "gothic"
    name = "F" + key.replace("-", "") + RUN["tag"]
    if any(f[4] == name for f in page.get_fonts()):
        return {"fontname": name}
    k = (id(page.parent), name)
    if k in FONT_XREF and _add_font_ref(page, name, FONT_XREF[k]):
        return {"fontname": name}
    FONT_XREF[k] = page.insert_font(fontname=name, fontfile=FONT_DIR + "/" + FONTS[key])
    return {"fontname": name}


def text_width(text, key, size):
    """PDFに書いたときの文字列の幅（中央・右寄せの位置合わせ用）。"""
    if key in BASE14:
        return pymupdf.get_text_length(text, fontname=BASE14[key], fontsize=size)
    key = key if key in FONTS else "gothic"
    if key not in _FONT_OBJ:
        _FONT_OBJ[key] = pymupdf.Font(fontfile=FONT_DIR + "/" + FONTS[key])
    return _FONT_OBJ[key].text_length(text, fontsize=size)


def hex2rgb(h, default=(0, 0, 0)):
    if not h:
        return default
    h = h.lstrip("#")
    if len(h) != 6:
        return default
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


# PDF以外で開けるファイル（読み込み時にPDFへ変換）
OTHER_TYPES = {"svg", "xps", "oxps", "epub", "cbz", "fb2", "txt", "mobi"}


def add_source(data, name, path=None):
    """PDF・画像・その他文書を登録し、ページ情報を返す。

    path を渡すと仮想ファイル（ブラウザ側のメモリ）から開くので、巨大なPDFでも
    Python 側のメモリに丸ごと複製しない。
    """
    ext = os.path.splitext(name)[1].lower().lstrip(".")
    head = data[:1024] if data is not None else open(path, "rb").read(1024)
    if b"%PDF" in head:
        doc = pymupdf.open(path) if path else pymupdf.open(stream=data, filetype="pdf")
        if doc.needs_pass:
            raise ValueError("パスワード付きPDFは開けません（パスワードを解除してから開いてください）")
    else:
        # 画像（複数ページTIFFも可）・SVG・XPS・テキスト等 → PDFに変換
        ft = ext if ext in OTHER_TYPES else None
        src = pymupdf.open(path, filetype=ft) if path else pymupdf.open(stream=data, filetype=ft)
        doc = pymupdf.open("pdf", src.convert_to_pdf())
    sid = uuid.uuid4().hex[:12]
    SOURCES[sid] = doc
    pages = []
    toc = {}  # PDF にもとから入っている目次（v1.0.92）
    try:
        for lv, t, pno in (doc.get_toc(simple=True) if doc.is_pdf else [])[:3000]:
            if t and t.strip() and 1 <= pno <= doc.page_count:
                toc.setdefault(pno - 1, []).append({"t": t.strip(), "lv": min(int(lv), 9)})
    except Exception:
        toc = {}
    for p in doc:
        info = {"src": sid, "index": p.number,
                "w": p.rect.width, "h": p.rect.height,  # 回転反映後の見た目サイズ
                "rot": p.rotation}
        if p.number in toc:
            info["toc"] = toc[p.number]
        if doc.is_pdf and p.first_annot:
            anns = import_annots(p)
            if anns:
                info["anns"] = anns
        pages.append(info)
    return {"id": sid, "name": name, "pages": pages}


def _hex(c):
    if not c:
        return ""
    if len(c) == 1:
        c = (c[0], c[0], c[0])
    return "#%02x%02x%02x" % tuple(max(0, min(255, round(v * 255))) for v in c[:3])


def _da(doc, xref):
    """FreeText の /DA から文字サイズと色。"""
    try:
        da = doc.xref_get_key(xref, "DA")[1]
    except Exception:
        da = ""
    m = re.search(r"([\d.]+)\s+Tf", da)
    size = float(m.group(1)) if m else 12.0
    col = "#000000"
    m = re.search(r"([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+rg", da)
    if m:
        col = _hex([float(v) for v in m.groups()])
    else:
        m = re.search(r"([\d.]+)\s+g\b", da)
        if m:
            col = _hex([float(m.group(1))])
    return size or 12.0, col


IMPORT_TYPES = {pymupdf.PDF_ANNOT_FREE_TEXT, pymupdf.PDF_ANNOT_SQUARE, pymupdf.PDF_ANNOT_CIRCLE,
                pymupdf.PDF_ANNOT_LINE, pymupdf.PDF_ANNOT_INK, pymupdf.PDF_ANNOT_HIGHLIGHT,
                pymupdf.PDF_ANNOT_UNDERLINE, pymupdf.PDF_ANNOT_STRIKE_OUT,
                pymupdf.PDF_ANNOT_POLYGON, pymupdf.PDF_ANNOT_POLY_LINE}


def _pen_info(doc, xref, subj):
    """書き出したときの筆圧（subject の vgn:pen:v:pw:tol と、注釈の辞書の /VGNPr）を読む。無ければ None。"""
    if not subj.startswith("vgn:pen"):
        return None
    try:
        f = (subj.split(":") + ["", "", ""])[2:5]
        typ, val = doc.xref_get_key(xref, "VGNPr")
        if typ != "array":
            return None
        pr = [float(v) for v in val.strip("[] ").split()]
        num = lambda v: float(v) if v not in ("", "None") else None
        return {"pr": pr, "v": int(float(f[0] or 3)), "pw": num(f[1]), "tol": num(f[2])}
    except Exception:
        return None


def import_annots(page):
    """Acrobat などで付けた注釈（文字・四角・円・線・手書き・マーカー）を編集できる形に取り込み、
    元の注釈はページから外す（保存時に取り込んだものを書き直すので二重にならない）。"""
    m = page.rotation_matrix
    out, done = [], []
    for a in page.annots():
        t = a.type[0]
        if t not in IMPORT_TYPES:
            continue
        stroke = _hex((a.colors or {}).get("stroke"))
        fill = _hex((a.colors or {}).get("fill"))
        bw = float((a.border or {}).get("width", 1) or 1)
        if bw < 0:
            bw = 1.0
        r = a.rect * m
        o = None
        if t == pymupdf.PDF_ANNOT_FREE_TEXT and (a.info or {}).get("subject", "") == "vgn:pshape:label":
            done.append(a)   # 周長の値の文字：周長の書き込みが描くので捨てる
            continue
        if t in (pymupdf.PDF_ANNOT_POLYGON, pymupdf.PDF_ANNOT_POLY_LINE):
            # 周長・折れ線・多角形（PC の pc.js で編集、iPad では表示だけ）
            pts = [[round(q.x, 2), round(q.y, 2)] for q in (pymupdf.Point(p) * m for p in (a.vertices or []))]
            subj = (a.info or {}).get("subject", "")
            kind = subj.split(":")[2] if subj.startswith("vgn:pshape:") else ("pline" if t == pymupdf.PDF_ANNOT_POLY_LINE else "pgon")
            if len(pts) >= 2:
                o = {"type": "pshape", "pc": 1, "kind": kind, "points": pts, "color": stroke or "#e00000", "width": bw}
                if fill and kind == "pgon":
                    o["fill"] = fill
                if kind == "perim":
                    o["label"] = (a.info or {}).get("content", "")
                    o["size"] = 9
                    try:
                        o["ratio"] = float(subj.split(":")[3])
                    except (IndexError, ValueError):
                        pass
                o["prims"] = pshape_prims(o)
                xs = [q[0] for q in pts]
                ys = [q[1] for q in pts]
                o.update(x=min(xs) - bw - 2, y=min(ys) - bw - 2, w=max(xs) - min(xs) + 2 * bw + 4, h=max(ys) - min(ys) + 2 * bw + 4)
                out.append(o)
            done.append(a)
            continue
        if t == pymupdf.PDF_ANNOT_FREE_TEXT:
            size, col = _da(page.parent, a.xref)
            fill = fill or stroke   # FreeText は /C が背景色
            text = (a.info or {}).get("content", "")
            subj = (a.info or {}).get("subject", "")
            own = (a.info or {}).get("title", "") == "PDF編集ソフト"   # このソフトで書いた文字は枠の左上がそのまま位置（余白を足すと開き直すたびにずれる）
            if text.strip():
                o = {"type": "text", "text": text, "font": "gothic", "size": round(size, 1), "color": col,
                     "x": r.x0 + (0 if own else 2), "y": r.y0 + (0 if own else 1)}
                if subj.startswith("vgn:textbg:"):   # 背景色つきの文字（v1.0.89）
                    _, _, bg, bga = (subj.split(":") + ["", ""])[:4]
                    o.update(bg=bg if bg.startswith("#") else fill, bga=float(bga or 1))
                elif fill:
                    o.update(type="note", fill=fill, w=r.width, h=r.height, x=r.x0, y=r.y0)
        elif t in (pymupdf.PDF_ANNOT_SQUARE, pymupdf.PDF_ANNOT_CIRCLE):
            rr = pymupdf.Rect(r.x0 + bw / 2, r.y0 + bw / 2, r.x1 - bw / 2, r.y1 - bw / 2)
            o = {"type": "rect" if t == pymupdf.PDF_ANNOT_SQUARE else "ellipse", "x": rr.x0, "y": rr.y0,
                 "w": rr.width, "h": rr.height, "color": stroke or "#e00000", "width": bw, "fill": fill}
        elif t == pymupdf.PDF_ANNOT_LINE:
            v = [pymupdf.Point(p) * m for p in (a.vertices or [])]
            if len(v) >= 2:
                ends = a.line_ends or (0, 0)
                p1, p2 = v[0], v[-1]
                arrow = bool(ends[1]) or bool(ends[0])
                if ends[0] and not ends[1]:
                    p1, p2 = p2, p1
                o = {"type": "arrow" if arrow else "line", "x1": p1.x, "y1": p1.y, "x2": p2.x, "y2": p2.y,
                     "color": stroke or "#e00000", "width": bw}
        elif t == pymupdf.PDF_ANNOT_INK:
            # 半透明のインク注釈は蛍光ペンとして戻す（透明度を落とすと、開き直したときに塗りつぶしに見える）
            try:
                op = float(a.opacity if a.opacity is not None else 1)
            except Exception:
                op = 1.0
            if op < 0 or op > 1:
                op = 1.0
            subj = (a.info or {}).get("subject", "")
            hl = op < 0.95 or subj in ("vgn:hl", "vgn:hlstack")
            pen = _pen_info(page.parent, a.xref, subj) if not hl else None
            for stroke_pts in (a.vertices or []):
                pts = [list(pymupdf.Point(p) * m) for p in stroke_pts]
                if len(pts) >= 2:
                    o = {"type": "ink", "points": pts, "color": stroke or "#0033cc", "width": bw}
                    if pen and len(pen["pr"]) == len(pts):   # 筆圧つきの手書き（このソフト用の印 vgn:pen と /VGNPr）
                        o["points"] = [q + [p] for q, p in zip(pts, pen["pr"])]
                        o.update(pen=True, v=pen["v"])
                        if pen["pw"] is not None:
                            o["pw"] = pen["pw"]
                        if pen["tol"] is not None:
                            o["tol"] = pen["tol"]
                    if hl:
                        o.update(hl=True, opacity=round(op, 3))
                        if subj == "vgn:hlstack":
                            o["stack"] = True
                    out.append(o)
            done.append(a)
            continue
        elif t in (pymupdf.PDF_ANNOT_UNDERLINE, pymupdf.PDF_ANNOT_STRIKE_OUT) or (
                t == pymupdf.PDF_ANNOT_HIGHLIGHT and (a.info or {}).get("subject", "").startswith("vgn:tmark")):
            # 文字の強調・下線・取消線（PC の pc.js で編集、iPad では表示だけ）
            v = [pymupdf.Point(p) * m for p in (a.vertices or [])]
            q = []
            for i in range(0, len(v) - 3, 4):
                rq = pymupdf.Rect(v[i], v[i]) | v[i + 1] | v[i + 2] | v[i + 3]
                q.append([round(rq.x0, 2), round(rq.y0, 2), round(rq.width, 2), round(rq.height, 2)])
            if q:
                kind = {pymupdf.PDF_ANNOT_HIGHLIGHT: "hl", pymupdf.PDF_ANNOT_UNDERLINE: "ul"}.get(t, "so")
                content = (a.info or {}).get("content", "")
                if (a.info or {}).get("subject", "") == "vgn:tmark:rp":
                    kind = "rp"
                o = {"type": "tmark", "pc": 1, "kind": kind, "q": q, "color": stroke or ("#ffe600" if kind == "hl" else "#e00000"),
                     "text": "" if kind == "rp" else content}
                if kind == "rp":
                    o["rep"] = content
                if kind == "hl":
                    try:
                        op = float(a.opacity if a.opacity is not None and 0 < a.opacity <= 1 else 0.4)
                    except Exception:
                        op = 0.4
                    o["opacity"] = round(op, 3)
                x0 = min(r[0] for r in q); y0 = min(r[1] for r in q)
                o.update(x=x0, y=y0, w=max(r[0] + r[2] for r in q) - x0, h=max(r[1] + r[3] for r in q) - y0)
                o["prims"] = tmark_prims(o)
                if kind == "rp" and o.get("rep"):   # 枠を差し替える文字の分だけ上へ（幅は文字数からの目安。PC で描くと正しく直る）
                    size = max(6, q[0][3] * 0.8)
                    o["y"] = q[0][1] - size * 1.25
                    o["h"] += size * 1.25
                    o["w"] = max(o["w"], q[0][0] + len(o["rep"]) * size - x0)
                out.append(o)
            done.append(a)
            continue
        elif t == pymupdf.PDF_ANNOT_HIGHLIGHT:
            v = [pymupdf.Point(p) * m for p in (a.vertices or [])]
            for i in range(0, len(v) - 3, 4):
                q = pymupdf.Rect(v[i], v[i]) | v[i + 1] | v[i + 2] | v[i + 3]
                out.append({"type": "highlight", "x": q.x0, "y": q.y0, "w": q.width, "h": q.height,
                            "color": stroke or "#ffe600", "opacity": 0.35})
            done.append(a)
            continue
        if o:
            out.append(o)
            done.append(a)
    for a in done:
        page.delete_annot(a)
    return out


@contextlib.contextmanager
def rotated(src, index, extra):
    """元ページを一時的に回転させて使う（ページを複製しないので速い）。"""
    doc = SOURCES[src]
    p = doc[int(index)]
    r0 = p.rotation
    extra = int(extra or 0) % 360
    if extra:
        p.set_rotation((r0 + extra) % 360)
    try:
        yield p
    finally:
        if extra:
            p.set_rotation(r0)


def render_png(q):
    src = q["src"]
    scale = float(q.get("scale", 1))
    rot = int(q.get("rot", 0))
    if src == "blank":
        w = float(q.get("w", 595))
        h = float(q.get("h", 842))
        tmp = pymupdf.open()
        p = tmp.new_page(width=w, height=h)
        p.set_rotation(rot % 360)
        pix = p.get_pixmap(matrix=pymupdf.Matrix(scale, scale), alpha=False)
        return pix.tobytes("png")
    with rotated(src, q["index"], rot) as p:
        pix = p.get_pixmap(matrix=pymupdf.Matrix(scale, scale), alpha=False)
    return pix.tobytes("png")


def page_spans(q):
    """既存テキスト編集用：見た目座標でのテキスト行（span）一覧。"""
    src = q["src"]
    if src == "blank":
        return []
    with rotated(src, q["index"], q.get("rot", 0)) as p:
        rot_m = p.rotation_matrix
        d = p.get_text("dict", flags=pymupdf.TEXTFLAGS_TEXT)
    out = []
    for b in d["blocks"]:
        for line in b.get("lines", []):
            spans = [s for s in line["spans"] if s["text"].strip()]
            if not spans:
                continue
            text = "".join(s["text"] for s in line["spans"])
            r = pymupdf.Rect()
            for s in spans:
                r |= pymupdf.Rect(s["bbox"])
            vr = r * rot_m
            s0 = spans[0]
            c = s0["color"]
            base = pymupdf.Point(s0["origin"]) * rot_m
            out.append({
                "text": text.strip(),
                "x0": vr.x0, "y0": vr.y0, "x1": vr.x1, "y1": vr.y1,
                "size": round(s0["size"], 1),
                "color": "#%06x" % c,
                "bold": bool(s0["flags"] & 16),
                "font": s0["font"],
                "base": base.y,
            })
    return out


def page_chars(q):
    """PC の文字の選択用（pc.js）：見た目座標での行ごとの文字 [x0, y0, x1, y1, 文字]。"""
    src = q["src"]
    if src == "blank":
        return []
    with rotated(src, q["index"], q.get("rot", 0)) as p:
        rot_m = p.rotation_matrix
        d = p.get_text("rawdict", flags=pymupdf.TEXTFLAGS_TEXT)
    out = []
    for b in d["blocks"]:
        for line in b.get("lines", []):
            cs = []
            for sp in line["spans"]:
                for c in sp["chars"]:
                    r = pymupdf.Rect(c["bbox"]) * rot_m
                    cs.append([round(r.x0, 2), round(r.y0, 2), round(r.x1, 2), round(r.y1, 2), c["c"]])
            if cs:
                out.append(cs)
    return out


TMARK = {"hl": pymupdf.PDF_ANNOT_HIGHLIGHT, "ul": pymupdf.PDF_ANNOT_UNDERLINE, "so": pymupdf.PDF_ANNOT_STRIKE_OUT}


def tmark_prims(o):
    """文字の強調・下線・取消線の見た目（pc.js の KINDS.tmark.prims と同じ式）。"""
    col = o.get("color") or "#ffe600"
    out = []
    q0 = o["q"][0]
    if o.get("kind") == "rp" and o.get("rep"):   # 置換：取消線＋差し替える文字を 1 行目の上に
        size = round(max(6, q0[3] * 0.8), 2)
        out_t = {"k": "text", "x": q0[0], "y": round(q0[1] - size * 0.25, 2), "text": o["rep"], "size": size, "color": col, "font": "gothic"}
    else:
        out_t = None
    for x, y, w, h in o["q"]:
        if o.get("kind") == "hl":
            out.append({"k": "rect", "x": x, "y": y, "w": w, "h": h, "fill": col, "opacity": o.get("opacity", 0.4)})
        else:
            lw = max(0.6, h * 0.07)
            yy = y + h * (0.9 if o.get("kind") == "ul" else 0.55)
            out.append({"k": "poly", "pts": [[x, yy], [x + w, yy]], "color": col, "width": lw})
    if out_t:
        out.append(out_t)
    return out


def pshape_prims(o):
    """周長・折れ線・多角形の見た目（pc.js の KINDS.pshape.prims と同じ。周長の値は保存した文字をそのまま）。"""
    pts = o["points"]
    out = [{"k": "poly", "pts": pts, "close": o["kind"] != "pline", "color": o.get("color"), "width": o.get("width", 1),
            "fill": o.get("fill") if o["kind"] == "pgon" else None}]
    if o["kind"] == "perim" and o.get("label"):
        n = len(pts)
        size = o.get("size", 9)
        out.append({"k": "text", "x": sum(q[0] for q in pts) / n, "y": sum(q[1] for q in pts) / n + size * 0.35,
                    "text": o["label"], "size": size, "color": o.get("color"), "font": "gothic", "anchor": "middle"})
    return out


def draw_text(page, ann, derot):
    size = float(ann.get("size", 12))
    color = hex2rgb(ann.get("color"))
    fa = page_font(page, ann.get("font", "gothic"))
    lh = float(ann.get("lineHeight", 1.25))
    base = float(ann.get("baseline", 0.95))  # 画面で実測した「行の上端→基準線」の比
    pad = float(ann.get("pad", 0))
    x, y = ann["x"] + pad, ann["y"] + pad
    for i, line in enumerate(str(ann.get("text", "")).split("\n")):
        if not line:
            continue
        pt = pymupdf.Point(x, y + size * base + i * size * lh) * derot
        page.insert_text(pt, line, fontsize=size, color=color, rotate=page.rotation, **fa)


def draw_text_bg(page, a, derot):
    """文字の背景色（透過率つき、v1.0.89）。範囲は画面の文字の枠と同じ（幅は最も長い行、高さは行数×行間）。"""
    size = float(a.get("size", 12))
    lh = float(a.get("lineHeight", 1.25))
    font = a.get("font", "gothic")
    lines = str(a.get("text", "")).split("\n")
    # 画面で測った大きさ（bw・bh）があればそれを使う
    w = float(a.get("bw") or max((text_width(l, font, size) for l in lines), default=0))
    h = float(a.get("bh") or len(lines) * size * lh)
    if w <= 0:
        return
    pad = float(a.get("pad", 0))
    r = pymupdf.Rect(a["x"], a["y"], a["x"] + w + 2 * pad, a["y"] + h + 2 * pad) * derot
    al = max(0.0, min(1.0, float(a.get("bga", 1))))
    if al > 0:
        page.draw_rect(r, color=None, fill=hex2rgb(a["bg"]), fill_opacity=al, width=0)


def seal_layout(a):
    """日付印の配置（画面側 index.html の sealLayout と同じ計算）。"""
    D = float(a["w"])
    r = D / 2
    cx, cy = a["x"] + r, a["y"] + r
    band = 0.17 * D
    font = a.get("font", "gothic")
    out = []

    def fit(text, size0, avail):
        w1 = text_width(text, font, 1) or 1
        return min(size0, avail / w1)

    if a.get("date"):
        size = fit(a["date"], 0.17 * D, 2 * math.sqrt(r * r - band * band) * 0.9)
        out.append((a["date"], size, cy + size * 0.36))
    for text, sign in ((a.get("top", ""), -1), (a.get("bottom", ""), 1)):
        if not text:
            continue
        dy = (band + r) / 2
        size = fit(text, 0.19 * D, 2 * math.sqrt(r * r - dy * dy) * 0.85)
        out.append((text, size, cy + sign * dy + size * 0.36))
    return cx, cy, r, band, out


def draw_seal(page, a, derot):
    col = hex2rgb(a.get("color"), (0.85, 0, 0))
    cx, cy, r, band, texts = seal_layout(a)
    lw = max(0.8, 2 * r * 0.025)
    page.draw_circle(pymupdf.Point(cx, cy) * derot, r - lw / 2, color=col, width=lw)
    hw = math.sqrt(r * r - band * band)
    for dy in (-band, band):
        page.draw_line(pymupdf.Point(cx - hw, cy + dy) * derot, pymupdf.Point(cx + hw, cy + dy) * derot,
                       color=col, width=lw * 0.8)
    fa = page_font(page, a.get("font", "gothic"))
    for text, size, base in texts:
        x = cx - text_width(text, a.get("font", "gothic"), size) / 2
        page.insert_text(pymupdf.Point(x, base) * derot, text, fontsize=size, color=col,
                         rotate=page.rotation, **fa)


def draw_measure(page, a, derot):
    """計測（距離・面積）：線と数値を書き込む。数値と位置は画面側で計算済み。"""
    col = hex2rgb(a.get("color"), (0, 0.4, 0.8))
    w = float(a.get("width", 1))
    if a["type"] == "dim":
        p1, p2 = pymupdf.Point(a["x1"], a["y1"]), pymupdf.Point(a["x2"], a["y2"])
        page.draw_line(p1 * derot, p2 * derot, color=col, width=w)
        L = math.hypot(p2.x - p1.x, p2.y - p1.y) or 1
        nx, ny = -(p2.y - p1.y) / L * 4, (p2.x - p1.x) / L * 4   # 両端の短い目印
        for q in (p1, p2):
            page.draw_line(pymupdf.Point(q.x - nx, q.y - ny) * derot, pymupdf.Point(q.x + nx, q.y + ny) * derot,
                           color=col, width=w)
    else:
        pts = [pymupdf.Point(x, y) * derot for x, y in a["points"]]
        if len(pts) >= 3:
            page.draw_polyline(pts, color=col, fill=hex2rgb(a.get("fill"), col), width=w, closePath=True,
                               fill_opacity=0.15)
    label = a.get("label")
    if label:
        size = float(a.get("size", 9))
        font = "gothic"
        x = float(a["lx"]) - text_width(label, font, size) / 2
        page.insert_text(pymupdf.Point(x, float(a["ly"])) * derot, label, fontsize=size, color=col,
                         rotate=page.rotation, **page_font(page, font))


def draw_prims(page, a, derot):
    """雲マーク・引出線付きの文字・指摘番号・角度：画面側（primsOf）で計算した線・丸・四角・文字を描く。"""
    for q in a.get("prims") or []:
        k = q.get("k")
        col = hex2rgb(q["color"]) if q.get("color") else None
        fill = hex2rgb(q["fill"]) if q.get("fill") else None
        w = float(q.get("width", 1) or 1)
        op = float(q["opacity"]) if q.get("opacity") is not None else 1   # PC の書き込み（文字の強調など）は半透明
        if k == "poly":
            pts = [pymupdf.Point(x, y) * derot for x, y in q["pts"]]
            if len(pts) >= 2:
                page.draw_polyline(pts, color=col, fill=fill, width=w, closePath=bool(q.get("close")),
                                   lineCap=1, lineJoin=1, stroke_opacity=op, fill_opacity=op)
        elif k == "circle":
            page.draw_circle(pymupdf.Point(q["cx"], q["cy"]) * derot, float(q["r"]), color=col, fill=fill,
                             width=w if col else 0)
        elif k == "rect":
            r = pymupdf.Rect(q["x"], q["y"], q["x"] + q["w"], q["y"] + q["h"]) * derot
            page.draw_rect(r, color=col, fill=fill, width=w, stroke_opacity=op, fill_opacity=op)
        elif k == "text":
            text = str(q.get("text", ""))
            if not text:
                continue
            size = float(q.get("size", 10))
            font = q.get("font", "gothic")
            x = float(q["x"])
            if q.get("anchor") == "middle":
                x -= text_width(text, font, size) / 2
            page.insert_text(pymupdf.Point(x, float(q["y"])) * derot, text, fontsize=size,
                             color=hex2rgb(q.get("color")), rotate=page.rotation, **page_font(page, font))


def draw_ocr(page, lines):
    """文字認識（OCR）の結果を見えない文字として重ねる（検索・コピーできるPDFになる）。"""
    derot = page.derotation_matrix
    fa = page_font(page, "gothic")
    vertical = page.rotation in (90, 270)
    for ln in lines:
        x0, y0, x1, y1 = ln["r"]
        text = ln["t"]
        h = y1 - y0
        if not text.strip() or h <= 0 or x1 <= x0:
            continue
        size = max(3.0, h * 0.85)
        tw = text_width(text, "gothic", size) or 1
        sx = (x1 - x0) / tw
        pt = pymupdf.Point(x0, y1 - h * 0.15) * derot
        mat = pymupdf.Matrix(1, sx) if vertical else pymupdf.Matrix(sx, 1)
        page.insert_text(pt, text, fontsize=size, render_mode=3, rotate=page.rotation, morph=(pt, mat), **fa)


def vrect(a, derot):
    return pymupdf.Rect(a["x"], a["y"], a["x"] + a["w"], a["y"] + a["h"]) * derot


# 線種（index.html の DASH_PAT と同じ。長さは線の太さの倍数、端は丸）
DASH_PAT = {"dot": [0, 2], "dash": [3, 2.5], "long": [7, 3], "dashdot": [7, 2.5, 0, 2.5], "dashdotdot": [7, 2.5, 0, 2.5, 0, 2.5]}


def dash_of(a):
    """描画用の dashes 文字列（実線は None）"""
    pat = DASH_PAT.get(a.get("dash") or "")
    if not pat:
        return None
    u = max(float(a.get("width", 1) or 1), 0.75)
    return "[" + " ".join(f"{v * u:.2f}" for v in pat) + "] 0"


def dash_kw(a):
    ds = dash_of(a)
    return {"dashes": ds, "lineCap": 1} if ds else {}


def dash_ints(a):
    """PDF 注釈の枠線用（整数）"""
    pat = DASH_PAT.get(a.get("dash") or "")
    if not pat:
        return None
    u = max(float(a.get("width", 1) or 1), 0.75)
    return [max(1, round(v * u)) for v in pat]


# 「注釈として保存」で PDF 注釈にする種類（Acrobat・PDF-XChange で後から移動・修正・削除できる）
NATIVE = {"text", "note", "rect", "ellipse", "line", "arrow", "ink", "highlight", "tmark", "pshape"}


def add_native(page, a, derot):
    t = a["type"]
    col = hex2rgb(a.get("color"), (1, 0, 0))
    w = float(a.get("width", 2))
    if t in ("text", "note"):
        size = float(a.get("size", 12))
        lines = str(a.get("text", "")).split("\n")
        bw = float(a.get("bw") or max(len(l) for l in lines) * size)
        bh = float(a.get("bh") or len(lines) * size * 1.25)
        pad = float(a.get("pad", 0))
        r = pymupdf.Rect(a["x"], a["y"], a["x"] + bw * 1.06 + 4 + 2 * pad, a["y"] + bh + 4 + 2 * pad) * derot
        kw = dict(fontsize=size, fontname="japan", text_color=hex2rgb(a.get("color")), rotate=page.rotation)
        if t == "note":
            kw.update(fill_color=hex2rgb(a.get("fill"), (1, 0.96, 0.6)))
        elif a.get("bg"):
            al = max(0.0, min(1.0, float(a.get("bga", 1))))
            kw.update(fill_color=tuple(c * al + (1 - al) for c in hex2rgb(a["bg"])))
        an = page.add_freetext_annot(r, str(a.get("text", "")), **kw)
        if t == "text" and a.get("bg"):
            an.set_info(title="PDF編集ソフト", subject=f"vgn:textbg:{a['bg']}:{float(a.get('bga', 1)):g}")
            an.update()
            return an
    elif t in ("rect", "ellipse"):
        r = pymupdf.Rect(a["x"], a["y"], a["x"] + a["w"], a["y"] + a["h"]) * derot
        an = page.add_rect_annot(r) if t == "rect" else page.add_circle_annot(r)
        an.set_colors(stroke=col, fill=hex2rgb(a["fill"]) if a.get("fill") else None)
        an.set_border(width=w, dashes=dash_ints(a))
    elif t in ("line", "arrow"):
        an = page.add_line_annot(pymupdf.Point(a["x1"], a["y1"]) * derot, pymupdf.Point(a["x2"], a["y2"]) * derot)
        if t == "arrow":
            an.set_line_ends(pymupdf.PDF_ANNOT_LE_NONE, pymupdf.PDF_ANNOT_LE_OPEN_ARROW)
        an.set_colors(stroke=col)
        an.set_border(width=w, dashes=dash_ints(a))
    elif t == "ink":
        an = page.add_ink_annot([[tuple(pymupdf.Point(x, y) * derot) for x, y in a["points"]]])
        an.set_colors(stroke=hex2rgb(a.get("color"), (0, 0, 1)))
        an.set_border(width=w, dashes=dash_ints(a))
        if a.get("opacity") is not None:
            an.set_opacity(float(a["opacity"]))
    elif t == "highlight":
        r = pymupdf.Rect(a["x"], a["y"], a["x"] + a["w"], a["y"] + a["h"]) * derot
        an = page.add_highlight_annot(r)
        an.set_colors(stroke=hex2rgb(a.get("color"), (1, 1, 0)))
    elif t == "pshape":   # 周長・折れ線・多角形（PC、pc.js）：Polygon／PolyLine 注釈。周長は内容に測った値
        pts = [pymupdf.Point(x, y) * derot for x, y in a["points"]]
        kind = a.get("kind", "pgon")
        an = page.add_polyline_annot(pts) if kind == "pline" else page.add_polygon_annot(pts)
        an.set_colors(stroke=col, fill=hex2rgb(a["fill"]) if kind == "pgon" and a.get("fill") else None)
        an.set_border(width=w)
        sub = "vgn:pshape:" + kind + (":%g" % float(a["ratio"]) if kind == "perim" and a.get("ratio") else "")   # 周長は縮尺も残す
        an.set_info(title="PDF編集ソフト", subject=sub, content=str(a.get("label", "")) if kind == "perim" else "")
        if kind == "perim" and a.get("label"):   # 測った値は注釈の外観に入らないので、文字の注釈を添える
            size = float(a.get("size", 9))
            n = len(a["points"])
            cx = sum(q[0] for q in a["points"]) / n
            cy = sum(q[1] for q in a["points"]) / n
            tw = text_width(a["label"], "gothic", size)
            r = pymupdf.Rect(cx - tw / 2 - 2, cy - size * 0.75, cx + tw / 2 + 4, cy + size * 0.6) * derot
            ft = page.add_freetext_annot(r, a["label"], fontsize=size, fontname="japan", text_color=col, rotate=page.rotation)
            ft.set_info(title="PDF編集ソフト", subject="vgn:pshape:label")
            ft.update()
        an.update()
        return an
    elif t == "tmark":   # 文字の強調・下線・取消線（PC、pc.js）：行ごとの四角を QuadPoints に
        rs = [pymupdf.Rect(x, y, x + w, y + h) * derot for x, y, w, h in a["q"]]
        kind = a.get("kind", "hl")
        add = {"hl": page.add_highlight_annot, "ul": page.add_underline_annot}.get(kind, page.add_strikeout_annot)
        an = add(quads=[r.quad for r in rs])
        an.set_colors(stroke=hex2rgb(a.get("color"), (1, 1, 0) if kind == "hl" else (1, 0, 0)))
        if kind == "hl" and a.get("opacity") is not None:
            an.set_opacity(float(a["opacity"]))
        # 置換は内容に新しい文字（Acrobat の「テキストを置換」と同じく取消線の注釈に書く）
        an.set_info(title="PDF編集ソフト", subject="vgn:tmark:" + kind, content=str(a.get("rep" if kind == "rp" else "text", "")))
        an.update()
        return an
    else:
        return
    pr = a.get("pr") if t == "ink" and a.get("pen") and not a.get("hl") else None
    if pr and len(pr) != len(a["points"]):
        pr = None
    subj = ("vgn:hlstack" if a.get("stack") else "vgn:hl") if t == "ink" and a.get("hl") else ""
    if pr:
        subj = "vgn:pen:%s:%s:%s" % (a.get("v", 3), a.get("pw"), a.get("tol"))
    an.set_info(title="PDF編集ソフト", subject=subj)
    an.update()
    if t == "ink" and a.get("pen") and a.get("outline"):
        ink_pressure_ap(page, an, a, derot)
    if pr:   # 筆圧は点ごとの値を注釈の辞書に残す（ほかのソフトは知らない鍵として無視する）
        page.parent.xref_set_key(an.xref, "VGNPr", "[" + " ".join("%.3f" % float(v) for v in pr) + "]")


def ink_pressure_ap(page, an, a, derot):
    """筆圧つきの手書き：インク注釈のまま、見た目（外観）だけ太さの変わる輪郭の塗りに差し替える。"""
    doc = page.parent
    try:
        typ, val = doc.xref_get_key(an.xref, "AP/N")
        if typ != "xref":
            return
        apx = int(val.split()[0])
        mt = doc.xref_get_key(apx, "Matrix")[1].strip("[] ").split()
        if mt and [float(v) for v in mt] != [1, 0, 0, 1, 0, 0]:
            return
        m = derot * ~page.transformation_matrix
        pts = [pymupdf.Point(x, y) * m for x, y in a["outline"]]
        col = hex2rgb(a.get("color"), (0, 0, 1))
        s = "q %.4f %.4f %.4f rg " % col + " ".join(
            "%.2f %.2f %s" % (q.x, q.y, "m" if i == 0 else "l") for i, q in enumerate(pts)) + " h f Q"
        doc.update_stream(apx, s.encode())
        xs = [q.x for q in pts]
        ys = [q.y for q in pts]
        bb = [min(xs) - 1, min(ys) - 1, max(xs) + 1, max(ys) + 1]
        old = [float(v) for v in doc.xref_get_key(an.xref, "Rect")[1].strip("[] ").split()]
        rc = [min(bb[0], old[0]), min(bb[1], old[1]), max(bb[2], old[2]), max(bb[3], old[3])]
        doc.xref_set_key(apx, "BBox", "[%.2f %.2f %.2f %.2f]" % tuple(rc))
        doc.xref_set_key(an.xref, "Rect", "[%.2f %.2f %.2f %.2f]" % tuple(rc))
    except Exception:
        pass


MMPT = 72 / 25.4


def draw_paper(page, kind):
    """ノートの紙（方眼・罫線・ドット）。画面側 notebook.js の paperSVG と同じ寸法。"""
    W, H = page.rect.width, page.rect.height
    derot = page.derotation_matrix
    sh = page.new_shape()
    P = lambda x, y: pymupdf.Point(x, y) * derot
    if kind == "grid":
        st = 5 * MMPT
        x = st
        while x < W - 0.1:
            sh.draw_line(P(x, 0), P(x, H))
            x += st
        y = st
        while y < H - 0.1:
            sh.draw_line(P(0, y), P(W, y))
            y += st
        sh.finish(color=hex2rgb("#cdd6e0"), width=0.35)
    elif kind == "lined":
        st = 7 * MMPT
        y = 22 * MMPT
        while y < H - 12 * MMPT:
            sh.draw_line(P(0, y), P(W, y))
            y += st
        sh.finish(color=hex2rgb("#bcc9d8"), width=0.45)
    elif kind == "dot":
        st = 5 * MMPT
        y = st
        while y < H - 0.1:
            x = st
            while x < W - 0.1:
                sh.draw_circle(P(x, y), 0.55)
                x += st
            y += st
        sh.finish(color=None, fill=hex2rgb("#a3aebb"))
    elif kind == "cornell":
        st = 7 * MMPT
        yb = H - 50 * MMPT
        y = 22 * MMPT
        while y < yb - 0.1:
            sh.draw_line(P(0, y), P(W, y))
            y += st
        sh.finish(color=hex2rgb("#bcc9d8"), width=0.45)
        sh.draw_line(P(60 * MMPT, 22 * MMPT), P(60 * MMPT, yb))
        sh.draw_line(P(0, yb), P(W, yb))
        sh.finish(color=hex2rgb("#8fa3b8"), width=0.9)
    elif kind == "music":
        y = 22 * MMPT
        while y + 8 * MMPT < H - 12 * MMPT:
            for i in range(5):
                sh.draw_line(P(15 * MMPT, y + i * 2 * MMPT), P(W - 15 * MMPT, y + i * 2 * MMPT))
            y += 16 * MMPT
        sh.finish(color=hex2rgb("#8a96a3"), width=0.45)
    else:
        return
    sh.commit(overlay=False)


def flat_key(a):
    return (a["type"], str(a.get("color", "")).lower(), float(a.get("opacity", 0.35) or 0.35),
            float(a.get("width", 10) or 10) if a["type"] == "ink" else 0)


def draw_flat_group(page, group, derot):
    """重ね塗りでない蛍光ペン・マーカー：同じ色・濃さ・太さを 1 つの図形にまとめて描く（重なっても濃くならない）。"""
    a0 = group[0]
    col = hex2rgb(a0.get("color"), (1, 0.9, 0))
    op = float(a0.get("opacity", 0.35) or 0.35)
    sh = page.new_shape()
    if a0["type"] == "ink":
        for a in group:
            pts = [pymupdf.Point(x, y) * derot for x, y in a["points"]]
            if len(pts) >= 2:
                sh.draw_polyline(pts)
        sh.finish(color=col, fill=None, width=float(a0.get("width", 10) or 10), stroke_opacity=op,
                  lineCap=1, lineJoin=1, closePath=False)
    else:
        for a in group:
            sh.draw_rect(vrect(a, derot))
        sh.finish(color=None, fill=col, fill_opacity=op)
    sh.commit()


def add_flat_native(page, group, derot):
    """注釈で保存するとき：重ね塗りでない蛍光ペンは 1 つのインク注釈（複数の線）にまとめる。"""
    a0 = group[0]
    an = page.add_ink_annot([[tuple(pymupdf.Point(x, y) * derot) for x, y in a["points"]] for a in group])
    an.set_colors(stroke=hex2rgb(a0.get("color"), (1, 0.9, 0)))
    an.set_border(width=float(a0.get("width", 10) or 10))
    an.set_opacity(float(a0.get("opacity", 0.35) or 0.35))
    an.set_info(title="PDF編集ソフト", subject="vgn:hl")
    an.update()


def group_flat(anns):
    """重ね塗りでない蛍光ペン・マーカーを、最初に出てきた位置で 1 つにまとめる。"""
    out, groups = [], {}
    for a in anns:
        if a.get("flat") and a["type"] in ("ink", "highlight"):
            k = flat_key(a)
            if k in groups:
                groups[k].append(a)
                continue
            groups[k] = [a]
            out.append({"type": "flatgroup", "items": groups[k]})
        else:
            out.append(a)
    return out


def draw_pbg(page, a, derot):
    """背景（PC）：ページ全体に乗算（/BM /Multiply）で色を重ねる。白い所だけ色が付き、文字・線・画像はそのまま見える。"""
    sh = page.new_shape()
    sh.draw_rect(page.rect * derot)
    sh.finish(color=None, fill=hex2rgb(a.get("fill"), (1, 1, 1)), fill_opacity=0.99991)   # この不透明度の ExtGState を乗算に書き換える
    sh.commit()
    doc = page.parent
    kind, val = doc.xref_get_key(page.xref, "Resources")
    if kind == "xref":
        doc.xref_set_key(int(val.split()[0]), "ExtGState/fitzca9999", "<</CA 1/ca 1/BM/Multiply>>")
    else:
        doc.xref_set_key(page.xref, "Resources/ExtGState/fitzca9999", "<</CA 1/ca 1/BM/Multiply>>")


def apply_annotations(page, anns, native=False):
    derot = page.derotation_matrix
    anns = [a for a in anns if a.get("type") != "plink"]   # リンク（PC）は全ページを入れた後に add_links で付ける
    anns = group_flat(anns)
    if native:
        for a in anns:
            if a["type"] == "flatgroup" and a["items"][0]["type"] == "ink":
                add_flat_native(page, a["items"], derot)
            elif a["type"] == "flatgroup":
                for x in a["items"]:
                    add_native(page, x, derot)
            elif a["type"] in NATIVE:
                add_native(page, a, derot)
        anns = [a for a in anns if a["type"] != "flatgroup" and a["type"] not in NATIVE]
    # 1) 既存テキストの置換：先に墨消し（文字だけ除去）
    redacts = [a for a in anns if a["type"] == "edittext"]
    if redacts:
        for a in redacts:
            r = pymupdf.Rect(a["ox0"], a["oy0"], a["ox1"], a["oy1"]) * derot
            page.add_redact_annot(r, fill=False)
        page.apply_redactions(images=pymupdf.PDF_REDACT_IMAGE_NONE,
                              graphics=pymupdf.PDF_REDACT_LINE_ART_NONE)
    # 2) 墨消し：範囲内の文字・画像・図形を本当に削除して塗りつぶす
    blacks = [a for a in anns if a["type"] == "redact"]
    if blacks:
        for a in blacks:
            page.add_redact_annot(vrect(a, derot), fill=hex2rgb(a.get("fill"), (0, 0, 0)))
        page.apply_redactions(images=pymupdf.PDF_REDACT_IMAGE_PIXELS,
                              graphics=pymupdf.PDF_REDACT_LINE_ART_REMOVE_IF_TOUCHED)
    for a in anns:
        if a["type"] == "pbg":
            draw_pbg(page, a, derot)   # 背景（PC）：墨消しの後、ほかの書き込みの下に、乗算で中身の上へ重ねる
    for a in anns:
        t = a["type"]
        if t == "pbg":
            continue
        if t == "flatgroup":
            draw_flat_group(page, a["items"], derot)
            continue
        if t in ("text", "edittext", "stamp", "note"):
            if t == "text" and a.get("bg"):
                draw_text_bg(page, a, derot)
            if t == "stamp":
                r = vrect(a, derot)
                page.draw_rect(r, color=hex2rgb(a.get("color"), (0.8, 0, 0)), width=1.5,
                               radius=min(3 / max(a["w"], 1), 3 / max(a["h"], 1)))
            if t == "note":
                page.draw_rect(vrect(a, derot), color=hex2rgb(a.get("border"), (0.85, 0.7, 0.1)),
                               fill=hex2rgb(a.get("fill"), (1, 0.96, 0.6)), width=0.75)
            draw_text(page, a, derot)
        elif t == "dateseal":
            draw_seal(page, a, derot)
        elif t in ("dim", "area"):
            draw_measure(page, a, derot)
        elif a.get("prims"):
            draw_prims(page, a, derot)
        elif t == "whiteout":
            page.draw_rect(vrect(a, derot), color=None, fill=hex2rgb(a.get("fill"), (1, 1, 1)))
        elif t == "rect":
            fill = hex2rgb(a["fill"]) if a.get("fill") else None
            page.draw_rect(vrect(a, derot), color=hex2rgb(a.get("color"), (1, 0, 0)),
                           fill=fill, width=float(a.get("width", 2)), **dash_kw(a))
        elif t == "ellipse":
            fill = hex2rgb(a["fill"]) if a.get("fill") else None
            page.draw_oval(vrect(a, derot), color=hex2rgb(a.get("color"), (1, 0, 0)),
                           fill=fill, width=float(a.get("width", 2)), **dash_kw(a))
        elif t == "highlight":
            page.draw_rect(vrect(a, derot), color=None, fill=hex2rgb(a.get("color"), (1, 1, 0)),
                           fill_opacity=float(a.get("opacity", 0.35)))
        elif t in ("line", "arrow"):
            p1 = pymupdf.Point(a["x1"], a["y1"]) * derot
            p2 = pymupdf.Point(a["x2"], a["y2"]) * derot
            col = hex2rgb(a.get("color"), (1, 0, 0))
            w = float(a.get("width", 2))
            page.draw_line(p1, p2, color=col, width=w, **({**dash_kw(a)} or {"lineCap": 1}))
            if t == "arrow":
                import math
                vx, vy = a["x2"] - a["x1"], a["y2"] - a["y1"]
                L = math.hypot(vx, vy) or 1
                ux, uy = vx / L, vy / L
                hl = max(8, w * 4)
                for sgn in (1, -1):
                    ang = math.radians(25) * sgn
                    rx = ux * math.cos(ang) - uy * math.sin(ang)
                    ry = ux * math.sin(ang) + uy * math.cos(ang)
                    q = pymupdf.Point(a["x2"] - rx * hl, a["y2"] - ry * hl) * derot
                    page.draw_line(p2, q, color=col, width=w)
        elif t == "ink":
            col = hex2rgb(a.get("color"), (0, 0, 1))
            op = float(a["opacity"]) if a.get("opacity") is not None else 1
            if a.get("outline"):
                pts = [pymupdf.Point(x, y) * derot for x, y in a["outline"]]
                if len(pts) >= 3:
                    page.draw_polyline(pts, color=None, fill=col, fill_opacity=op, closePath=True)
                continue
            pts = [pymupdf.Point(x, y) * derot for x, y in a["points"]]
            if len(pts) >= 2:
                page.draw_polyline(pts, color=col, stroke_opacity=op,
                                   width=float(a.get("width", 2)), closePath=False,
                                   **(dash_kw(a) or {"lineCap": 1, "lineJoin": 1}))
        elif t == "image":
            data = IMAGES.get(a["img"])
            if data:
                page.insert_image(vrect(a, derot), stream=data, keep_proportion=False,
                                  rotate=page.rotation)


def mark_pos(mk, W, H, tw):
    """ページ番号・ヘッダー/フッターの基準点（画面側 markPos と同じ計算）。"""
    pos = mk.get("pos", "bottom-center")
    size = float(mk.get("size", 10))
    mx, my = float(mk.get("mx", 20)), float(mk.get("my", 20))
    if pos.endswith("center"):
        x = (W - tw) / 2
    elif pos.endswith("right"):
        x = W - mx - tw
    else:
        x = mx
    y = my + size * 0.8 if pos.startswith("top") else H - my
    return x, y


PAPER = {"A4": (595.28, 841.89), "A3": (841.89, 1190.55)}


def fit_paper(out, paper):
    """全ページを指定の用紙サイズに拡大縮小（縦横は元ページに合わせる）。"""
    W0, H0 = PAPER[paper]
    new = pymupdf.open()
    for p in out:
        W, H = (H0, W0) if p.rect.width > p.rect.height else (W0, H0)
        np_ = new.new_page(width=W, height=H)
        np_.show_pdf_page(np_.rect, out, p.number)
    return new


def stamp_all(out, opts):
    """ページ番号・透かし・ヘッダー等、全ページ共通の書き込み。"""
    wm = opts.get("watermark")
    marks_by_page = opts.get("marks") or []
    for i, page in enumerate(out):
        derot = page.derotation_matrix
        W, H = page.rect.width, page.rect.height  # 見た目サイズ
        # ページ番号・ヘッダー/フッター（ページごとの文字列は画面側で組み立て済み）
        for mk in (marks_by_page[i] if i < len(marks_by_page) else None) or []:
            txt = mk["text"]
            size = float(mk.get("size", 10))
            font = mk.get("font", "gothic")
            x, y = mark_pos(mk, W, H, text_width(txt, font, size))
            page.insert_text(pymupdf.Point(x, y) * derot, txt, fontsize=size, rotate=page.rotation,
                             color=hex2rgb(mk.get("color")), **page_font(page, font))
        if wm and wm.get("enabled") and wm.get("text"):
            size = float(wm.get("size", 60))
            txt = wm["text"]
            col = hex2rgb(wm.get("color"), (0.6, 0.6, 0.6))
            fa = page_font(page, wm.get("font", "gothic"))
            # 中央に斜め45°で配置（Shape + morph で回転）
            tl = len(txt) * size
            cx, cy = W / 2, H / 2
            start = pymupdf.Point(cx - tl / 2, cy + size * 0.35)
            ang = float(wm.get("angle", 45))
            mat = pymupdf.Matrix(ang)  # 左下→右上の向き
            sh = page.new_shape()
            sh.insert_text(start * derot, txt, fontsize=size, color=col, rotate=page.rotation,
                           morph=(pymupdf.Point(cx, cy) * derot, mat),
                           fill_opacity=float(wm.get("opacity", 0.25)),
                           stroke_opacity=float(wm.get("opacity", 0.25)), **fa)
            sh.commit(overlay=True)


def build_pdf(spec, path=None):
    RUN["tag"] = uuid.uuid4().hex[:6]
    FONT_XREF.clear()
    opts = spec.get("options", {})
    native = opts.get("annotMode") == "annot"
    out = pymupdf.open()
    pages = spec["pages"]
    # 同じ元ファイルの連続したページはまとめて取り込む（大きな文書で速い）
    i = 0
    while i < len(pages):
        pg = pages[i]
        if pg["src"] == "blank":
            p = out.new_page(width=float(pg.get("w", 595)), height=float(pg.get("h", 842)))
            p.set_rotation(int(pg.get("rot", 0)) % 360)
            i += 1
            continue
        j = i
        while (j + 1 < len(pages) and pages[j + 1]["src"] == pg["src"]
               and int(pages[j + 1]["index"]) == int(pages[j]["index"]) + 1):
            j += 1
        out.insert_pdf(SOURCES[pg["src"]], from_page=int(pg["index"]), to_page=int(pages[j]["index"]))
        i = j + 1
    for k, pg in enumerate(pages):
        rot = int(pg.get("rot", 0)) % 360
        if not rot and not pg.get("annotations") and not pg.get("paper"):
            continue
        p = out[k]
        if rot and pg["src"] != "blank":
            p.set_rotation((p.rotation + rot) % 360)
        if pg.get("paper"):
            draw_paper(p, pg["paper"])
        if pg.get("annotations"):
            apply_annotations(p, pg["annotations"], native)
    for k, pg in enumerate(pages):
        if pg.get("ocr"):
            draw_ocr(out[k], pg["ocr"])
    add_links(out, pages)
    if opts.get("paper") in PAPER:
        out = fit_paper(out, opts["paper"])
        RUN["tag"] = uuid.uuid4().hex[:6]  # 縮小前に埋め込んだフォントと名前を分ける
    stamp_all(out, opts)
    # しおり（目次）
    toc, prev = [], 0
    for i, pg in enumerate(spec["pages"]):
        items = pg.get("toc") or ([{"t": pg["bookmark"], "lv": 1}] if pg.get("bookmark") else [])
        for e in items:
            t = str(e.get("t", "")).strip()
            if not t:
                continue
            lv = max(1, min(int(e.get("lv", 1) or 1), prev + 1))  # 段は 1 つずつしか下げられない
            toc.append([lv, t, i + 1])
            prev = lv
    if toc:
        out.set_toc(toc)

    meta = spec.get("options", {}).get("meta")
    if meta:
        m = out.metadata or {}
        m.update({k: v for k, v in meta.items() if v})
        out.set_metadata(m)
    if fonts_needed(spec):
        try:
            out.subset_fonts()
        except Exception:
            pass
    big = len(out) > 300
    kw = dict(garbage=1 if big else 3, deflate=True, clean=bool(opts.get("compress")))
    if opts.get("compress"):
        kw.update(garbage=3, deflate_images=True, deflate_fonts=True)
    pw = opts.get("password")
    if pw:
        kw.update(encryption=pymupdf.PDF_ENCRYPT_AES_256, user_pw=pw, owner_pw=pw,
                  permissions=-1)
    if path:
        out.save(path, **kw)   # 仮想ファイルへ（巨大PDFでも Python 側のメモリを使い切らない）
        out.close()
        return path
    return out.tobytes(**kw)


def add_links(out, pages):
    """リンク（PC の pc.js）：枠に URL かページ（tpi：書き出す PDF の中のページ番号、0 始まり）へのリンクを付ける。
    リンクは PDF の注釈なので、平らに保存・注釈として保存のどちらでも付ける（枠の線は描かない）。"""
    for k, pg in enumerate(pages):
        for a in pg.get("annotations") or []:
            if a.get("type") != "plink":
                continue
            page = out[k]
            r = pymupdf.Rect(a["x"], a["y"], a["x"] + a["w"], a["y"] + a["h"]) * page.derotation_matrix
            r.normalize()
            if a.get("uri"):
                page.insert_link({"kind": pymupdf.LINK_URI, "from": r, "uri": str(a["uri"])})
            elif a.get("tpi") is not None and 0 <= int(a["tpi"]) < len(out):
                page.insert_link({"kind": pymupdf.LINK_GOTO, "from": r, "page": int(a["tpi"]), "to": pymupdf.Point(0, 0), "zoom": 0})


def add_image(data):
    pix = pymupdf.Pixmap(data)  # 形式チェック兼サイズ取得
    iid = uuid.uuid4().hex[:12]
    IMAGES[iid] = data
    return {"id": iid, "w": pix.width, "h": pix.height}


def fonts_needed(spec):
    """書き出しに必要なフォントファイル名（worker が事前に読み込む）。"""
    keys = set()
    for pg in spec["pages"]:
        for a in pg.get("annotations") or []:
            if a.get("type") in ("text", "edittext", "stamp", "note", "dateseal"):
                keys.add(a.get("font", "gothic"))
            if a.get("type") in ("dim", "area") and a.get("label"):
                keys.add("gothic")
            for q in a.get("prims") or []:
                if q.get("k") == "text":
                    keys.add(q.get("font", "gothic"))
    if any(pg.get("ocr") for pg in spec["pages"]):
        keys.add("gothic")
    o = spec.get("options") or {}
    for marks in o.get("marks") or []:
        for mk in marks or []:
            keys.add(mk.get("font", "gothic"))
    if (o.get("watermark") or {}).get("enabled"):
        keys.add((o["watermark"]).get("font", "gothic"))
    return sorted({FONTS.get(k, FONTS["gothic"]) for k in keys if k not in BASE14})


# ---- worker.js から呼ぶ入口（引数・戻り値は JSON 文字列 / bytes） ----
def _bytes(data):
    return data.to_bytes() if hasattr(data, "to_bytes") else bytes(data)


def api_open(data, name):
    return json.dumps(add_source(_bytes(data), name), ensure_ascii=False)


def import_only(path):
    """注釈を書き込みに取り込むだけ（開いて表示するのは PDF.js、index.html の pjImportLater）。
    取り込んだ注釈を外した PDF と、ページごとの書き込みを返す。この PDF は残さない（メモリを使わない）。"""
    doc = pymupdf.open(path)
    try:
        pages = [import_annots(p) if p.first_annot else [] for p in doc]
        return pages, doc.tobytes(garbage=0)
    finally:
        doc.close()


def api_import_only(path):
    pages, data = import_only(path)
    return json.dumps(pages, ensure_ascii=False), data


def api_open_path(path, name):
    return json.dumps(add_source(None, name, path), ensure_ascii=False)


def api_export_file(spec, path):
    return build_pdf(json.loads(spec), path)


def api_search(q):
    """文字検索：ページごとの一致箇所（見た目の座標）。"""
    q = json.loads(q)
    needle = q["q"]
    res = []
    for k, it in enumerate(q["items"]):
        if it["src"] == "blank":
            continue
        with rotated(it["src"], it["index"], it.get("rot", 0)) as p:
            m = p.rotation_matrix
            rects = [r * m for r in p.search_for(needle)]
        if rects:
            res.append({"k": k, "rects": [[r.x0, r.y0, r.x1, r.y1] for r in rects]})
    return json.dumps(res)


def api_textin(q):
    """範囲内の文字を取り出す（文字選択ツール）。"""
    q = json.loads(q)
    if q["src"] == "blank":
        return ""
    with rotated(q["src"], q["index"], q.get("rot", 0)) as p:
        r = pymupdf.Rect(q["rect"]) * p.derotation_matrix
        return p.get_textbox(r).strip()


def api_image(data):
    return json.dumps(add_image(_bytes(data)))


def api_render(q):
    return render_png(json.loads(q))


def api_spans(q):
    return json.dumps(page_spans(json.loads(q)), ensure_ascii=False)


def crop_pages(q):
    """PC のトリミング（pc.js）：見た目座標の範囲 rect を CropBox にしたページを 1 つの PDF にまとめて返す。
    ユーザーが足した回転（rot）はページの /Rotate に入れる（切り取った後のページは rot 0 で使う）。"""
    out = pymupdf.open()
    for it in q["items"]:
        out.insert_pdf(SOURCES[it["src"]], from_page=int(it["index"]), to_page=int(it["index"]))
        p = out[-1]
        p.set_rotation((p.rotation + int(it.get("rot") or 0)) % 360)
        x0, y0, x1, y1 = (float(v) for v in it["rect"])
        r = pymupdf.Rect(x0, y0, x1, y1) * p.derotation_matrix   # 見た目 → 回転前（CropBox の左上が原点）
        r.normalize()
        cb = p.cropbox
        r = pymupdf.Rect(r.x0 + cb.x0, r.y0 + cb.y0, r.x1 + cb.x0, r.y1 + cb.y0) & p.mediabox
        if r.is_empty:
            raise ValueError("切り取る範囲がページの外です")
        p.set_cropbox(r)
    return out.tobytes(garbage=1, deflate=True)


def api_crop(q):
    return crop_pages(json.loads(q))


def summary_pdf(q):
    """PC の「指摘一覧の PDF」「注釈の一覧の PDF」（pc.js）：A4 縦の表。列は No.・ページ・種類・内容・書いた人・状態。
    文字は本体と同じ BIZ UDP ゴシック（fonts/、worker が先に読み込む）で、内容は列の幅で折り返す。"""
    RUN["tag"] = uuid.uuid4().hex[:6]
    tl = lambda t, sz: text_width(t, "gothic", sz)
    W, H, M = 595.28, 841.89, 36
    cols = q.get("cols") or [["No.", 34], ["頁", 30], ["種類", 64], ["内容", 0], ["書いた人", 62], ["状態", 46]]
    fixed = sum(w for _, w in cols)
    cols = [[n, w or (W - 2 * M - fixed)] for n, w in cols]
    size, lh, pad = 9.0, 9.0 * 1.45, 4.0
    out = pymupdf.open()

    def wrap(text, width):
        lines = []
        for para in str(text).split(chr(10)):
            cur = ""
            for ch in para:
                if cur and tl(cur + ch, size) > width:
                    lines.append(cur)
                    cur = ""
                cur += ch
            lines.append(cur)
        return lines or [""]

    page, y = None, 0.0

    def new_page():
        nonlocal page, y
        page = out.new_page(width=W, height=H)
        y = M
        if out.page_count == 1:
            page.insert_text((M, y + 14), str(q.get("title", "一覧")), fontsize=14, **page_font(page, "gothic"), color=(0.07, 0.09, 0.15))
            page.insert_text((M, y + 30), str(q.get("sub", "")), fontsize=9, **page_font(page, "gothic"), color=(0.29, 0.33, 0.39))
            y += 42
        x = M
        page.draw_rect(pymupdf.Rect(M, y, W - M, y + lh + 2 * pad), color=None, fill=(0.93, 0.95, 0.97))
        for n, w in cols:
            page.insert_text((x + pad, y + pad + size), n, fontsize=size, **page_font(page, "gothic"), color=(0.29, 0.33, 0.39))
            x += w
        y += lh + 2 * pad

    new_page()
    for r in q.get("rows", []):
        cells = [wrap(v, w - 2 * pad) for v, (_, w) in zip(r["cells"], cols)]
        h = max(len(c) for c in cells) * lh + 2 * pad
        if y + h > H - M:
            new_page()
        x = M
        col = (0.55, 0.58, 0.62) if r.get("done") else (0.07, 0.09, 0.15)
        for c, (_, w) in zip(cells, cols):
            for i, t in enumerate(c):
                if t:
                    page.insert_text((x + pad, y + pad + size + i * lh), t, fontsize=size, **page_font(page, "gothic"), color=col)
            x += w
        y += h
        page.draw_line((M, y), (W - M, y), color=(0.82, 0.84, 0.86), width=0.5)
    for i, pg in enumerate(out):   # ページ番号
        t = "%d / %d" % (i + 1, out.page_count)
        pg.insert_text((W - M - tl(t, 8), H - 18), t, fontsize=8, **page_font(pg, "gothic"), color=(0.29, 0.33, 0.39))
    try:
        out.subset_fonts()   # 使った文字だけ埋め込む（全部だと 3MB になる）
    except Exception:
        pass
    return out.tobytes(garbage=3, deflate=True)


def api_summary(q):
    return summary_pdf(json.loads(q))


# ---- XFDF（PC の pc.js）：注釈として保存した PDF の注釈 ⇔ XFDF ----
XFDF_TAG = {pymupdf.PDF_ANNOT_SQUARE: "square", pymupdf.PDF_ANNOT_CIRCLE: "circle", pymupdf.PDF_ANNOT_LINE: "line",
            pymupdf.PDF_ANNOT_INK: "ink", pymupdf.PDF_ANNOT_FREE_TEXT: "freetext", pymupdf.PDF_ANNOT_HIGHLIGHT: "highlight",
            pymupdf.PDF_ANNOT_UNDERLINE: "underline", pymupdf.PDF_ANNOT_STRIKE_OUT: "strikeout",
            pymupdf.PDF_ANNOT_POLYGON: "polygon", pymupdf.PDF_ANNOT_POLY_LINE: "polyline"}


def _xe(s):
    return str(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


def _xp(p, m):
    q = pymupdf.Point(p) * m
    return "%.2f,%.2f" % (q.x, q.y)


def xfdf_from_pdf(data, fname=""):
    """PDF の注釈を XFDF（Adobe の注釈の書き出し形式）の文字列にする。座標は PDF の座標（左下が原点、回転前）。"""
    doc = pymupdf.open(stream=data, filetype="pdf")
    out = ['<?xml version="1.0" encoding="UTF-8"?>', '<xfdf xmlns="http://ns.adobe.com/xfdf/" xml:space="preserve">', "<annots>"]
    for page in doc:
        im = ~page.transformation_matrix   # PyMuPDF の座標 → PDF の座標
        for a in page.annots():
            tag = XFDF_TAG.get(a.type[0])
            if not tag:
                continue
            r = a.rect * im
            r.normalize()
            info = a.info or {}
            cs = a.colors or {}
            at = {"page": page.number, "rect": "%.2f,%.2f,%.2f,%.2f" % (r.x0, r.y0, r.x1, r.y1),
                  "name": info.get("id") or uuid.uuid4().hex, "title": info.get("title", ""), "subject": info.get("subject", "")}
            if cs.get("stroke"):
                at["color"] = _hex(cs["stroke"])
            if cs.get("fill"):
                at["interior-color"] = _hex(cs["fill"])
            bw = (a.border or {}).get("width")
            if bw and bw > 0:
                at["width"] = "%g" % bw
            if a.opacity is not None and 0 <= a.opacity < 1:
                at["opacity"] = "%g" % a.opacity
            child = ""
            v = a.vertices or []
            if tag in ("highlight", "underline", "strikeout"):
                at["coords"] = ",".join(_xp(p, im) for p in v)
            elif tag == "line" and len(v) >= 2:
                at["start"] = _xp(v[0], im)
                at["end"] = _xp(v[-1], im)
                le = a.line_ends or (0, 0)
                if le[1]:
                    at["head"] = "None"
                    at["tail"] = "OpenArrow"
            elif tag in ("polygon", "polyline"):
                child = "<vertices>%s</vertices>" % ";".join(_xp(p, im) for p in v)
            elif tag == "ink":
                child = "<inklist>%s</inklist>" % "".join("<gesture>%s</gesture>" % ";".join(_xp(p, im) for p in st) for st in v)
            if tag == "freetext":
                size, col = _da(doc, a.xref)
                at["defaultappearance"] = "%.3f %.3f %.3f rg /Helv %g Tf" % (hex2rgb(col) + (size,))
            if info.get("content"):
                child += "<contents>%s</contents>" % _xe(info["content"])
            attrs = " ".join('%s="%s"' % (k, _xe(val)) for k, val in at.items())
            out.append("<%s %s>%s</%s>" % (tag, attrs, child, tag))
    out.append("</annots>")
    if fname:
        out.append('<f href="%s"/>' % _xe(fname))
    out.append("</xfdf>")
    return "\n".join(out)


def _xnum(s):
    return [float(v) for v in re.split(r"[,;\s]+", (s or "").strip()) if v]


def xfdf_to_anns(q):
    """XFDF を読み、ページごとに書き込み（import_annots と同じ形）にする。q = {xml, pages:[{src, index, rot, w, h}]}。
    ページの元を一時的に複製して注釈を付け、import_annots で取り込む（開くときと同じ変換）。"""
    import xml.etree.ElementTree as ET
    root = ET.fromstring(q["xml"].encode("utf-8"))
    ns = lambda t: t.split("}")[-1]
    ann_el = next((e for e in root.iter() if ns(e.tag) == "annots"), None)
    if ann_el is None:
        raise ValueError("XFDF に注釈（annots）がありません")
    by_page, skipped = {}, {}
    for e in ann_el:
        by_page.setdefault(int(e.get("page", "0")), []).append(e)
    res = {}
    for pno, els in by_page.items():
        if pno < 0 or pno >= len(q["pages"]):
            skipped["ページの外"] = skipped.get("ページの外", 0) + len(els)
            continue
        pg = q["pages"][pno]
        tmp = pymupdf.open()
        if pg["src"] == "blank":
            page = tmp.new_page(width=float(pg.get("w", 595)), height=float(pg.get("h", 842)))
        else:
            tmp.insert_pdf(SOURCES[pg["src"]], from_page=int(pg["index"]), to_page=int(pg["index"]), annots=False)
            page = tmp[0]
        page.set_rotation((page.rotation + int(pg.get("rot") or 0)) % 360)
        tm = page.transformation_matrix   # PDF の座標 → PyMuPDF の座標

        def P(x, y):
            return pymupdf.Point(x, y) * tm

        for e in els:
            tag = ns(e.tag)
            try:
                rr = _xnum(e.get("rect"))
                rect = pymupdf.Rect(P(rr[0], rr[1]), P(rr[2], rr[3])) if len(rr) == 4 else None
                if rect:
                    rect.normalize()
                col = hex2rgb(e.get("color"), (1, 0, 0))
                fill = hex2rgb(e.get("interior-color")) if e.get("interior-color") else None
                w = float(e.get("width") or 1)
                cont = "".join((c.text or "") for c in e if ns(c.tag) == "contents")
                if tag in ("square", "circle"):
                    a = page.add_rect_annot(rect) if tag == "square" else page.add_circle_annot(rect)
                    a.set_colors(stroke=col, fill=fill)
                    a.set_border(width=w)
                elif tag == "line":
                    a = page.add_line_annot(P(*_xnum(e.get("start"))), P(*_xnum(e.get("end"))))
                    if e.get("tail", "None") != "None" or e.get("head", "None") != "None":
                        a.set_line_ends(pymupdf.PDF_ANNOT_LE_NONE, pymupdf.PDF_ANNOT_LE_OPEN_ARROW)
                    a.set_colors(stroke=col)
                    a.set_border(width=w)
                elif tag == "ink":
                    gs = []
                    for g in e.iter():
                        if ns(g.tag) == "gesture":
                            n = _xnum(g.text)
                            gs.append([tuple(P(n[i], n[i + 1])) for i in range(0, len(n) - 1, 2)])
                    a = page.add_ink_annot([g for g in gs if len(g) >= 2])
                    a.set_colors(stroke=col)
                    a.set_border(width=w)
                elif tag in ("highlight", "underline", "strikeout"):
                    n = _xnum(e.get("coords"))
                    quads = [pymupdf.Quad(P(n[i], n[i + 1]), P(n[i + 2], n[i + 3]), P(n[i + 4], n[i + 5]), P(n[i + 6], n[i + 7]))
                             for i in range(0, len(n) - 7, 8)]
                    add = {"highlight": page.add_highlight_annot, "underline": page.add_underline_annot}.get(tag, page.add_strikeout_annot)
                    a = add(quads=quads)
                    a.set_colors(stroke=col)
                elif tag in ("polygon", "polyline"):
                    n = _xnum("".join((c.text or "") for c in e if ns(c.tag) == "vertices"))
                    pts = [P(n[i], n[i + 1]) for i in range(0, len(n) - 1, 2)]
                    a = page.add_polygon_annot(pts) if tag == "polygon" else page.add_polyline_annot(pts)
                    a.set_colors(stroke=col, fill=fill)
                    a.set_border(width=w)
                elif tag == "freetext":
                    da = e.get("defaultappearance", "")
                    m = re.search(r"([\d.]+)\s+Tf", da)
                    size = float(m.group(1)) if m else 12
                    m = re.search(r"([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+rg", da)
                    tc = tuple(float(x) for x in m.groups()) if m else (0, 0, 0)
                    a = page.add_freetext_annot(rect, cont, fontsize=size, fontname="japan", text_color=tc, rotate=page.rotation)
                else:
                    skipped[tag] = skipped.get(tag, 0) + 1
                    continue
                if e.get("opacity"):
                    a.set_opacity(float(e.get("opacity")))
                a.set_info(title=e.get("title", ""), subject=e.get("subject", ""), content=cont)
                a.update()
                if tag in ("square", "circle") and len(rr) == 4:   # XFDF の rect は線の太さ込み。付け直すと太るので /Rect を XFDF のとおりに戻す
                    page.parent.xref_set_key(a.xref, "Rect", "[%g %g %g %g]" % (min(rr[0], rr[2]), min(rr[1], rr[3]), max(rr[0], rr[2]), max(rr[1], rr[3])))
            except Exception as ex:   # 読めない 1 件は飛ばして数える
                k = tag + "（" + type(ex).__name__ + "）"
                skipped[k] = skipped.get(k, 0) + 1
        res[pno] = import_annots(page)
    return {"pages": {str(k): v for k, v in res.items()}, "skipped": skipped}


def api_xfdf_out(data, fname):
    return xfdf_from_pdf(_bytes(data), fname)


def api_xfdf_in(q):
    return json.dumps(xfdf_to_anns(json.loads(q)), ensure_ascii=False)


def api_chars(q):
    return json.dumps(page_chars(json.loads(q)), ensure_ascii=False)


def api_fonts(spec):
    return json.dumps(fonts_needed(json.loads(spec)))


def api_export(spec):
    return build_pdf(json.loads(spec))


def api_raster(q):
    """PDF→画像変換：1ページを PNG / JPEG に。"""
    q = json.loads(q)
    p = SOURCES[q["src"]][int(q["index"])]
    pix = p.get_pixmap(dpi=int(q.get("dpi", 150)), alpha=False)
    if q.get("fmt") == "jpg":
        return pix.tobytes("jpg", jpg_quality=int(q.get("quality", 90)))
    return pix.tobytes("png")


def api_text(src):
    """PDF→テキスト変換。"""
    doc = SOURCES[src]
    parts = []
    for p in doc:
        parts.append(f"===== {p.number + 1} ページ =====\n" + p.get_text().strip())
    return "\n\n".join(parts) + "\n"


def api_close(src):
    SOURCES.pop(src, None)


def api_hastext(q):
    """ページに文字データがあるか（OCR が必要かの判定）。"""
    out = []
    for it in json.loads(q)["items"]:
        if it["src"] == "blank":
            out.append(True)
            continue
        p = SOURCES[it["src"]][int(it["index"])]
        out.append(bool(p.get_text("text").strip()))
    return json.dumps(out)
