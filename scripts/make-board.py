"""Draws the wooden board: src/assets/board.webp (64 squares) and frame.webp. Needs numpy and pillow."""
import os
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "assets")
S = 128
LIGHT, DARK, FRAME = (224, 205, 176), (164, 101, 68), (92, 43, 40)
rng = np.random.default_rng(12)


def noise(h, w, ny, nx):
    """Smooth random field with about ny x nx bumps, spread of 1."""
    g = rng.normal(0, 1, (ny + 3, nx + 3)).astype(np.float32)
    return np.asarray(Image.fromarray(g).resize((w, h), Image.BICUBIC))


def wood(angle, strength):
    """Grain cut from a larger plank, turned so neighbouring squares differ."""
    n = S * 2
    y, x = np.mgrid[0:n, 0:n].astype(np.float32) / S
    bend = 0.16 * noise(n, n, 3, 2)
    rings = np.sin((y + bend) * rng.uniform(16, 26) + rng.uniform(0, 6))
    fibres = noise(n, n, 90, 5)
    clouds = noise(n, n, 4, 3)
    v = 0.4 * rings + 0.35 * fibres + 0.6 * clouds
    im = Image.fromarray(v.astype(np.float32)).rotate(angle, Image.BICUBIC)
    a = (n - S) // 2
    return np.asarray(im)[a:a + S, a:a + S] * strength


def tint(color, v):
    # Red moves least, so darker grain looks browner instead of greyer.
    return np.array(color)[None, None] * (1 + v[..., None] * np.array([0.8, 1.0, 1.15]))


board = np.zeros((8 * S, 8 * S, 3))
for r in range(8):
    for c in range(8):
        dark = (r + c) % 2
        tile = tint(DARK if dark else LIGHT, wood(rng.uniform(-50, 50), 0.07 if dark else 0.028))
        board[r * S:(r + 1) * S, c * S:(c + 1) * S] = tile
frame = tint(FRAME, 0.10 * noise(512, 512, 14, 14) + 0.05 * noise(512, 512, 60, 60))
for name, a in (("board", board), ("frame", frame)):
    Image.fromarray(np.uint8(np.clip(a, 0, 255))).save(f"{OUT}/{name}.webp", quality=82)
