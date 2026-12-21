"""グレースケール（PC の pc.js「グレースケールで保存」）。worker.js が初めて使うときだけ読み込む（iPad では読まない）。

文字・線は PDF のまま、色だけ灰色にする。
- 描画命令の色（rg RG k K と、直前の cs／CS が DeviceRGB・DeviceCMYK・CalRGB・ICC（N＝3,4）のときの sc SC scn SCN）の
  数値だけを明るさ（0.299R＋0.587G＋0.114B）にそろえる。命令は変えないので色空間の指定は壊れない。数値は固定小数で書く。
- 画像は色の部分だけ灰色にし、/SMask（透明）・/Mask はそのまま残す。
- 文字列・16 進・インライン画像（ID〜EI）・コメントは写すだけ。
- グラデーション（shading）・特色・Lab・インライン画像など書き換えない色は、描いて色の画素を数え、ページ番号を返す。
"""
import re
import pymupdf

_WS = b" \t\r\n\f\x00"
_DELIM = b"()<>[]{}/%"
_RGB, _CMYK = "rgb", "cmyk"


def _fmt(v):
    v = min(1.0, max(0.0, v))
    s = "%.4f" % v
    s = s.rstrip("0").rstrip(".")
    return s or "0"


def _gray_vals(vals):
    if len(vals) == 3:
        L = 0.299 * vals[0] + 0.587 * vals[1] + 0.114 * vals[2]
        return [L, L, L]
    c, m, y, k = vals
    L = (1 - min(1, c + k)) * 0.299 + (1 - min(1, m + k)) * 0.587 + (1 - min(1, y + k)) * 0.114
    return [0, 0, 0, 1 - L]


def _direct_kind(name):
    return {b"DeviceRGB": _RGB, b"RGB": _RGB, b"CalRGB": _RGB, b"DeviceCMYK": _CMYK, b"CMYK": _CMYK}.get(name)


def gray_stream(src, csmap=None):
    """描画命令の列の色の数値だけを書き換える。csmap は資源の色空間の名前（bytes）→ 'rgb'／'cmyk'／None。"""
    csmap = csmap or {}
    out = bytearray()
    i, n = 0, len(src)
    nums = []        # 直前の命令からの数値 [(開始, 終了, 値)]
    lastname = None  # 直前の /名前
    last = 0         # out に写し終えた位置
    fill = stroke = None   # 今の色空間（'rgb'／'cmyk'／None）
    stack = []
    while i < n:
        c = src[i]
        if c in _WS:
            i += 1
            continue
        if c == 0x25:   # % コメント
            while i < n and src[i] not in b"\r\n":
                i += 1
            nums = []
            continue
        if c == 0x28:   # ( 文字列 )
            depth, i = 1, i + 1
            while i < n and depth:
                if src[i] == 0x5C:
                    i += 2
                    continue
                if src[i] == 0x28:
                    depth += 1
                elif src[i] == 0x29:
                    depth -= 1
                i += 1
            nums = []
            continue
        if c == 0x3C and i + 1 < n and src[i + 1] != 0x3C:   # <16 進>
            j = src.find(b">", i)
            i = n if j < 0 else j + 1
            nums = []
            continue
        if c in b"<>[]{})":
            i += 2 if (c in b"<>" and i + 1 < n and src[i + 1] == c) else 1
            nums = []
            continue
        if c == 0x2F:   # /名前
            j = i + 1
            while j < n and src[j] not in _WS and src[j] not in _DELIM:
                j += 1
            lastname = src[i + 1:j]
            i = j
            nums = []
            continue
        j = i
        while j < n and src[j] not in _WS and src[j] not in _DELIM:
            j += 1
        tok = src[i:j]
        try:
            nums.append((i, j, float(tok)))
        except ValueError:
            conv = None
            if tok in (b"rg", b"RG") and len(nums) == 3:
                conv = True
            elif tok in (b"k", b"K") and len(nums) == 4:
                conv = True
            elif tok in (b"sc", b"scn") and fill and len(nums) == (3 if fill == _RGB else 4):
                conv = True
            elif tok in (b"SC", b"SCN") and stroke and len(nums) == (3 if stroke == _RGB else 4):
                conv = True
            if conv:
                vals = _gray_vals([v for _, _, v in nums])
                out += src[last:nums[0][0]]
                out += b" ".join(_fmt(v).encode() for v in vals)
                last = nums[-1][1]
            # 色空間の追跡
            if tok in (b"rg", b"g", b"k"):
                fill = {b"rg": _RGB, b"g": None, b"k": _CMYK}[tok]
            elif tok in (b"RG", b"G", b"K"):
                stroke = {b"RG": _RGB, b"G": None, b"K": _CMYK}[tok]
            elif tok == b"cs":
                fill = _direct_kind(lastname) or csmap.get(lastname)
            elif tok == b"CS":
                stroke = _direct_kind(lastname) or csmap.get(lastname)
            elif tok == b"q":
                stack.append((fill, stroke))
            elif tok == b"Q":
                if stack:
                    fill, stroke = stack.pop()
            elif tok == b"ID":   # インライン画像：EI までそのまま
                k = src.find(b"EI", j + 1)
                while k > 0 and not (src[k - 1] in _WS and (k + 2 >= n or src[k + 2] in _WS)):
                    k = src.find(b"EI", k + 2)
                j = n if k < 0 else k + 2
            nums = []
        i = j
    out += src[last:]
    return bytes(out)


# ---- 資源の色空間の名前 → 種類 ----
_ENTRY = re.compile(r"/([^\s/<>\[\]()]+)\s*(\d+\s+\d+\s+R|\[[^\]]*\]|/[^\s/<>\[\]()]+)")


def _cs_kind(doc, val, depth=0):
    val = val.strip()
    if depth > 4:
        return None
    if val.startswith("/"):
        return _direct_kind(val[1:].encode())
    m = re.fullmatch(r"(\d+)\s+\d+\s+R", val)
    if m:
        try:
            return _cs_kind(doc, doc.xref_object(int(m.group(1)), compressed=True), depth + 1)
        except Exception:
            return None
    m = re.match(r"\[\s*/ICCBased\s+(\d+)\s+\d+\s+R", val)
    if m:
        try:
            nn = doc.xref_get_key(int(m.group(1)), "N")[1]
            return {"3": _RGB, "4": _CMYK}.get(nn.strip())
        except Exception:
            return None
    m = re.match(r"\[\s*/CalRGB", val)
    if m:
        return _RGB
    return None


def _dict_text(doc, xref, key):
    """xref の key（"Resources/ColorSpace" など）の辞書の文字列。"""
    try:
        t, v = doc.xref_get_key(xref, key)
    except Exception:
        return ""
    if t == "xref":
        try:
            return doc.xref_object(int(v.split()[0]), compressed=True)
        except Exception:
            return ""
    return v if t == "dict" else ""


def _csmap(doc, xref):
    txt = _dict_text(doc, xref, "Resources/ColorSpace")
    return {m.group(1).encode(): _cs_kind(doc, m.group(2)) for m in _ENTRY.finditer(txt)}


def _gray_image(doc, x):
    """画像の色の部分を灰色に（/SMask・/Mask はそのまま）。書き換えたら True。"""
    if doc.xref_get_key(x, "ImageMask")[1] == "true":
        return False
    pix = pymupdf.Pixmap(doc, x)
    if not pix.colorspace or pix.colorspace.n < 3:
        return False
    if pix.alpha:
        pix = pymupdf.Pixmap(pix, 0)
    g = pymupdf.Pixmap(pymupdf.csGRAY, pix)
    doc.update_stream(x, g.samples, compress=True)
    doc.xref_set_key(x, "Filter", "/FlateDecode")
    for k in ("DecodeParms", "Decode", "Intent", "ColorTransform"):
        doc.xref_set_key(x, k, "null")
    doc.xref_set_key(x, "ColorSpace", "/DeviceGray")
    doc.xref_set_key(x, "BitsPerComponent", "8")
    doc.xref_set_key(x, "Width", str(g.width))
    doc.xref_set_key(x, "Height", str(g.height))
    return True


def gray_doc(doc, check=True):
    """開いた PDF の色を灰色にする。戻り値は {'images': 書き換えた画像の数, 'color_pages': 色が残ったページ番号（1 始まり）}。"""
    done = set()
    allmap = {}
    for page in doc:
        cm = _csmap(doc, page.xref)
        allmap.update(cm)
        for x in page.get_contents():
            if x not in done:
                doc.update_stream(x, gray_stream(doc.xref_stream(x), cm))
                done.add(x)
    nimg = 0
    for x in range(1, doc.xref_length()):
        if x in done or not doc.xref_is_stream(x):
            continue
        try:
            st = doc.xref_get_key(x, "Subtype")[1]
            if st == "/Form" or doc.xref_get_key(x, "PatternType")[1] == "1":   # 図形のまとまり・注釈の見た目・模様
                cm = _csmap(doc, x) or allmap
                doc.update_stream(x, gray_stream(doc.xref_stream(x), {**allmap, **cm}))
            elif st == "/Image":
                if _gray_image(doc, x):
                    nimg += 1
        except Exception:
            pass
    color = []
    if check:
        for page in doc:
            pix = page.get_pixmap(dpi=24)
            s, w = pix.samples, pix.n
            if any(max(s[k:k + 3]) - min(s[k:k + 3]) > 16 for k in range(0, len(s), w)):
                color.append(page.number + 1)
    return {"images": nimg, "color_pages": color}


def gray_file(path):
    """path の PDF を灰色にして上書きする（worker.js の gray）。結果は JSON 文字列。"""
    import json
    doc = pymupdf.open(path)
    info = gray_doc(doc)
    data = doc.tobytes(garbage=3, deflate=True)
    doc.close()
    with open(path, "wb") as f:
        f.write(data)
    return json.dumps(info)
