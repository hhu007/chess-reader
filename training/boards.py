"""Draws random chessboards in many styles and cuts them into labelled squares."""
import glob, io, os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
CLASSES = ".PNBRQKpnbrqk"
SIZE = 32          # model input
MARGIN = 0.06      # extra around each square, as a fraction of its side
CLIP = [0.1, 99.9]  # percent; tight, because an endgame has very little black ink
P = 160            # piece mask size
F = "/System/Library/Fonts/"
FONTS = {
    "arial": (F + "Supplemental/Arial Unicode.ttf", 0),
    "symbols": (F + "Apple Symbols.ttf", 0),
    "menlo": (F + "Menlo.ttc", 0),
    "stix": (F + "Supplemental/STIXTwoMath.otf", 0),
}


def fill_holes(ink):
    """Silhouette of a drawing: everything not reachable from the outside."""
    im = Image.fromarray(np.uint8(ink > 0.35) * 255).filter(ImageFilter.MaxFilter(3))
    im = Image.fromarray(np.pad(np.array(im), 1)).copy()  # floodfill needs a writable image
    ImageDraw.floodfill(im, (0, 0), 128)
    s = np.array(im)[1:-1, 1:-1] != 128
    s = Image.fromarray(np.uint8(s) * 255).filter(ImageFilter.MinFilter(3))
    return np.maximum(np.asarray(s, np.float32) / 255, ink)


def load_styles():
    """style -> piece code -> (silhouette, ink), each P x P in 0..1."""
    styles = {}
    for path in glob.glob(HERE + "/data/svg/*.png") + glob.glob(HERE + "/pieces/*.png"):
        style, code = os.path.basename(path)[:-4].split("-")
        a = np.asarray(Image.open(path).convert("RGBA").resize((P, P)), np.float32) / 255
        sil = a[..., 3]
        styles.setdefault(style, {})[code] = (sil, sil * (1 - a[..., 0]))
    for name, (path, index) in FONTS.items():
        font = ImageFont.truetype(path, 400, index=index)
        glyphs, boxes = {}, []
        for i, code in enumerate(["wK", "wQ", "wR", "wB", "wN", "wP", "bK", "bQ", "bR", "bB", "bN", "bP"]):
            im = Image.new("L", (900, 900))
            ImageDraw.Draw(im).text((200, 150), chr(0x2654 + i), font=font, fill=255)
            glyphs[code] = im
            boxes.append(im.getbbox())
        # One scale for the whole set keeps pawns smaller than kings.
        tall = max(b[3] - b[1] for b in boxes)
        wide = max(b[2] - b[0] for b in boxes)
        side = int(max(tall, wide) * 1.12)
        bottom = max(b[3] for b in boxes)
        styles[name] = {}
        for (code, im), b in zip(glyphs.items(), boxes):
            cx = (b[0] + b[2]) // 2
            top = bottom - side + int(side * 0.06)
            ink = np.asarray(im.crop((cx - side // 2, top, cx - side // 2 + side, top + side)).resize((P, P), Image.LANCZOS), np.float32) / 255
            styles[name][code] = (fill_holes(ink), ink)
    return styles


def warp(sil, ink, rng, params):
    """Same smooth distortion for every piece on a board gives a 'new' style."""
    sx, sy, shear, waves, dy, (thick, turns, phase, squash) = params
    sx, sy = sx * rng.uniform(0.94, 1.06), sy * rng.uniform(0.95, 1.04)
    y, x = np.mgrid[0:P, 0:P].astype(np.float32) / P - 0.5
    u = x / sx + shear * y
    v = (y - dy) / sy
    u = u / (1 + thick * np.sin(turns * v * 6.28 + phase))   # slimmer here, wider there
    v = v + squash * np.sin(6.28 * v)                        # taller heads or taller bases
    for ax, ay, px, py, amp in waves:
        u = u + amp * np.sin(ax * v * 6.28 + px)
        v = v + amp * 0.7 * np.sin(ay * u * 6.28 + py)
    ix = np.clip(((u + 0.5) * P).astype(int), 0, P - 1)
    iy = np.clip(((v + 0.5) * P).astype(int), 0, P - 1)
    inside = (abs(u) < 0.5) & (abs(v) < 0.5)
    return sil[iy, ix] * inside, ink[iy, ix] * inside


def pil(a):
    return Image.fromarray(np.uint8(np.clip(a, 0, 1) * 255))


def arr(im):
    return np.asarray(im, np.float32) / 255


def piece_masks(styles, names, rng):
    """Picks one look for the board: masks plus grey levels for each side."""
    ws, bs = rng.choice(names, 2) if rng.random() < 0.25 else [rng.choice(names)] * 2
    params = (
        rng.uniform(0.78, 1.08), rng.uniform(0.8, 1.05), rng.uniform(-0.04, 0.04),
        [(rng.uniform(0.5, 1.8), rng.uniform(0.5, 1.8), rng.uniform(0, 6.28), rng.uniform(0, 6.28), rng.uniform(0, 0.022)) for _ in range(2)],
        rng.uniform(-0.04, 0.04),
        (rng.uniform(0, 0.14), rng.uniform(0.4, 1.6), rng.uniform(0, 6.28), rng.uniform(-0.04, 0.04)),
    )
    white_from, black_from = "w", "b"
    r = rng.random()
    if r < 0.2: white_from = "b"
    elif r < 0.4: black_from = "w"
    white_fill = rng.uniform(0.82, 1.0)
    white_line = rng.uniform(0, 0.4)
    black_line = rng.uniform(0, 0.24)
    black_fill = rng.uniform(0.0, 0.26) if black_from == "w" else rng.choice([1.0, rng.uniform(0.4, 1.0), black_line])
    weight = rng.choice([-1, 0, 0, 1, 2])
    outline = rng.random() < (0.9 if white_from == "b" else 0.35)
    # Typed diagrams often draw White as bare outlines, with the square showing through.
    hollow = white_from == "w" and rng.random() < 0.25
    if hollow: white_line = rng.uniform(0, 0.2)
    out = {}
    mirror = rng.random() < 0.12
    for t in "PNBRQK":
        for side in "wb":
            src = (white_from if side == "w" else black_from) + t
            sil, ink = warp(*styles[ws if side == "w" else bs][src], rng, params)
            if mirror: sil, ink = sil[:, ::-1], ink[:, ::-1]
            if side == "w" and white_from == "b":
                ink = np.clip(sil - ink, 0, 1) * rng.uniform(0.3, 1)   # solid shape: keep only its inner lines
            elif side == "b" and black_from == "w" and rng.random() < 0.5:
                pass
            if weight > 0 and not (side == "b" and black_from == "b"):
                ink = arr(pil(ink).filter(ImageFilter.MaxFilter(1 + 2 * int(weight))))
            elif weight < 0 and side == "b":
                ink = arr(pil(ink).filter(ImageFilter.MinFilter(3)))
            if outline:
                edge = np.clip(sil - arr(pil(sil).filter(ImageFilter.MinFilter(5))), 0, 1)
                ink = np.maximum(ink, edge)
            fill, line = (white_fill, white_line) if side == "w" else (black_fill, black_line)
            if side == "b" and black_from == "w" and params[4] > 0.015:
                line = rng.uniform(0.6, 1.0)   # light lines on a dark piece
            shade = fill * (1 - ink) + line * ink
            if hollow and side == "w":
                sil, shade = ink, np.full_like(ink, line)
            out[(t if side == "w" else t.lower())] = (sil, shade)
    return out


def texture(n, rng, light):
    """Dark-square artwork for n x n pixels."""
    y, x = np.mgrid[0:n, 0:n].astype(np.float32)
    kind = rng.choice(["flat", "hatch", "wood", "dots", "noise", "cross"], p=[0.45, 0.2, 0.18, 0.05, 0.07, 0.05])
    s = n / 8
    if kind == "flat":
        return np.full((n, n), light * rng.uniform(0.42, 0.88), np.float32), kind
    if kind == "noise":
        g = rng.normal(0, 1, (n // 6 + 2, n // 40 + 2))
        g = np.asarray(Image.fromarray(g.astype(np.float32)).resize((n, n), Image.BICUBIC))
        return np.clip(light * rng.uniform(0.45, 0.85) + g * 0.05, 0, 1), kind
    ink = rng.uniform(0, 0.7)
    gap = s / rng.uniform(5, 16)
    if kind == "dots":
        d = np.hypot((x % gap) - gap / 2, (y % gap) - gap / 2)
        m = np.clip(gap * rng.uniform(0.2, 0.42) - d + 0.5, 0, 1)
        return light * (1 - m) + ink * m, kind
    ang = rng.choice([-1, 1]) * rng.uniform(0.5, 1.05)
    t = x * np.sin(ang) + y * np.cos(ang)
    if kind == "wood":
        for _ in range(3):
            k = rng.uniform(0.3, 1.6) * 6.28 / s
            a = rng.uniform(0, 6.28)
            t = t + s * rng.uniform(0.02, 0.09) * np.sin(k * (x * np.cos(a) + y * np.sin(a)) + rng.uniform(0, 6.28))
        gap *= rng.uniform(0.8, 1.4)
    duty = rng.uniform(0.08, 0.4)
    def lines(t):
        d = abs((t / gap) % 1 - 0.5) * gap
        return np.clip(gap * duty / 2 - d + 0.5, 0, 1)
    m = lines(t)
    if kind == "cross":
        m = np.maximum(m, lines(x * np.sin(-ang) + y * np.cos(-ang)))
    return light * (1 - m) + ink * m, kind


LABEL_FONTS = [F + "Supplemental/Arial.ttf", F + "Supplemental/Arial Bold.ttf", F + "Supplemental/Times New Roman.ttf"]


def make_board(styles, names, rng):
    """Returns the grey image of one board (with a border) and its 64 labels, and the grid."""
    s = int(rng.integers(34, 84))
    n = s * 8
    pad = s // 2
    light = rng.uniform(0.78, 1.0)
    dark, kind = texture(n, rng, light)
    parity = (np.add.outer(np.arange(n) // s, np.arange(n) // s) % 2).astype(np.float32)
    img = light * (1 - parity) + dark * parity
    if rng.random() < 0.2:
        g = rng.normal(0, 0.025, (n // 5 + 2, n // 30 + 2)).astype(np.float32)
        img = np.clip(img + np.asarray(Image.fromarray(g).resize((n, n), Image.BICUBIC)), 0, 1)
    if rng.random() < 0.3:  # highlighted squares
        for _ in range(rng.integers(1, 4)):
            r, c = rng.integers(0, 8, 2) * s
            img[r:r + s, c:c + s] = img[r:r + s, c:c + s] * 0.45 + rng.uniform(0.4, 0.95) * 0.55
    masks = piece_masks(styles, names, rng)
    occupied = rng.uniform(0.02, 0.2) if rng.random() < 0.25 else rng.uniform(0.3, 0.75)
    labels = np.zeros(64, np.int64)
    scale = rng.uniform(0.82, 1.06)
    halo = kind in ("hatch", "wood", "dots", "cross") and rng.random() < 0.6
    halo_px = max(1, int(s * rng.uniform(0.02, 0.07)))
    ps = int(s * scale)
    small = {k: (arr(pil(a).resize((ps, ps), Image.BOX)), arr(pil(b).resize((ps, ps), Image.BOX))) for k, (a, b) in masks.items()}
    canvas = np.pad(img, pad, constant_values=light)
    off = (s - ps) // 2
    if rng.random() < 0.25:  # coordinates inside the squares
        im = pil(canvas); d = ImageDraw.Draw(im)
        font = ImageFont.truetype(str(rng.choice(LABEL_FONTS)), max(7, int(s * rng.uniform(0.17, 0.26))))
        tone = int(rng.uniform(0, 0.6) * 255)
        for i in range(8):
            d.text((pad + 2, pad + i * s + 1), str(8 - i), font=font, fill=tone)
            d.text((pad + (i + 1) * s - 2, pad + n - 1), "abcdefgh"[i], font=font, fill=tone, anchor="rb")
        canvas = arr(im).copy()
    for q in range(64):
        if rng.random() > occupied: continue
        k = int(rng.integers(1, 13)); labels[q] = k
        sil, shade = small[CLASSES[k]]
        r, c = divmod(q, 8)
        y, x = pad + r * s + off, pad + c * s + off
        view = canvas[y:y + ps, x:x + ps]
        if halo:
            h = arr(pil(sil).filter(ImageFilter.MaxFilter(2 * halo_px + 1)))
            view[:] = view * (1 - h) + light * h
        view[:] = view * (1 - sil) + shade * sil
    im = pil(canvas); d = ImageDraw.Draw(im)
    if rng.random() < 0.6:  # frame
        w = int(rng.integers(1, 5)); g = rng.integers(0, 3) * 3
        d.rectangle([pad - w - g, pad - w - g, pad + n + w + g - 1, pad + n + w + g - 1], outline=int(rng.uniform(0, 90)), width=w)
    if rng.random() < 0.15:  # lines between squares
        for i in range(9):
            v = pad + i * s
            d.line([v, pad, v, pad + n], fill=60); d.line([pad, v, pad + n, v], fill=60)
    if rng.random() < 0.12:  # arrow or marker drawn over the board
        a = [int(v) for v in pad + (rng.integers(0, 8, 4) + 0.5) * s]
        layer = im.copy(); ImageDraw.Draw(layer).line(a, fill=int(rng.uniform(60, 200)), width=max(2, s // 6))
        im = Image.blend(im, layer, rng.uniform(0.4, 0.8))
    if rng.random() < 0.5: im = im.filter(ImageFilter.GaussianBlur(rng.uniform(0.2, s / 45)))
    if rng.random() < 0.35:  # small source picture scaled back up
        f = rng.uniform(0.4, 0.9); w = im.width
        im = im.resize((int(w * f),) * 2, Image.BILINEAR).resize((w, w), Image.BICUBIC)
    if rng.random() < 0.5:
        b = io.BytesIO(); im.save(b, "JPEG", quality=int(rng.integers(25, 95))); im = Image.open(b).convert("L")
    a = arr(im)
    if rng.random() < 0.3: a = a + rng.normal(0, rng.uniform(0.005, 0.05), a.shape)
    a = np.clip(a, 0, 1) ** rng.uniform(0.75, 1.35)
    return a.astype(np.float32), labels, pad, s


def normalize(a):
    lo, hi = np.percentile(a, CLIP)
    return np.clip((a - lo) / max(hi - lo, 0.05), 0, 1)


def cut(a, x0, y0, sx, sy):
    """64 squares from a board image. Must match cutSquares() in src/reader.ts."""
    im = Image.fromarray(np.float32(normalize(a)))
    out = np.empty((64, SIZE, SIZE), np.float32)
    for q in range(64):
        r, c = divmod(q, 8)
        box = (x0 + (c - MARGIN) * sx, y0 + (r - MARGIN) * sy, x0 + (c + 1 + MARGIN) * sx, y0 + (r + 1 + MARGIN) * sy)
        out[q] = np.asarray(im.resize((SIZE, SIZE), Image.BOX if sx > 40 else Image.BILINEAR, box=box))
    return out


def sample(styles, names, rng):
    a, labels, pad, s = make_board(styles, names, rng)
    # The board finder is never pixel-perfect, so neither is the training grid.
    j = lambda: rng.normal(0, 0.03) * s
    x0, y0, x1, y1 = pad + j(), pad + j(), pad + 8 * s + j(), pad + 8 * s + j()
    m = int(MARGIN * s) + 1
    inner = a[max(0, int(y0) - m):int(y1) + m, max(0, int(x0) - m):int(x1) + m]
    lo, hi = np.percentile(inner, CLIP)
    a = np.clip(a, lo, hi)
    return cut(a, x0, y0, (x1 - x0) / 8, (y1 - y0) / 8), labels


if __name__ == "__main__":
    import time
    styles = load_styles(); print({k: len(v) for k, v in styles.items()})
    rng = np.random.default_rng(3)
    t = time.time()
    ims = [make_board(styles, list(styles), rng)[0] for _ in range(8)]
    print("sec/board", (time.time() - t) / 8)
    sheet = Image.new("L", (4 * 400, 2 * 400))
    for i, a in enumerate(ims): sheet.paste(pil(a).resize((395, 395)), (i % 4 * 400, i // 4 * 400))
    sheet.save(HERE + "/data/preview.png")
