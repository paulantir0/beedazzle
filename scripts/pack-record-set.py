"""Regenerate Record room from the editable film set.

The application ships a baked BDR1 file. This optional conversion needs the
original BeeDazzle film workspace, numpy and skia-python. It reads only the
exported geometry and named art props and never opens a Spotify account.
"""

import argparse
import gzip
import json
import struct
from hashlib import sha256
from pathlib import Path

import numpy as np
import skia
from room_sky import sky_bytes

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("film", type=Path)
parser.add_argument(
    "--output",
    type=Path,
    default=Path(__file__).resolve().parents[1]
    / "extension/featured/needle/record-room.bin",
)
args = parser.parse_args()
src = args.film / "assets"
v = args.film / "cache/viewer"


def room_paper():
    """Decorative stock only. Actual listening history never enters this atlas."""
    from random import Random

    painter = Random(6316)
    cell = 96
    art = skia.Surface(32 * cell, 25 * cell)
    c = art.getCanvas()
    palettes = [
        ("171e2c", "e9c99c", "bf543a", "436697"),
        ("f1ebdd", "1c2522", "e25e2e", "e6a852"),
        ("c79967", "211d21", "7a3633", "eee9cf"),
        ("2e253e", "e8b6ad", "8c676d", "764535"),
        ("e3ead6", "18383a", "80a1b3", "8c423c"),
        ("392524", "e0c9a5", "ac6c40", "261b15"),
        ("16222b", "c1d0cf", "3b5548", "6e8491"),
        ("212225", "f1ece2", "a99f91", "6c655b"),
    ]
    face = skia.Typeface.MakeFromFile(str(src / "win" / "segoeuib.ttf"))

    def ink(color):
        return skia.Paint(Color=0xFF000000 + int(color, 16), AntiAlias=True)

    def rect(x, y, w, h, col):
        c.drawRect(skia.Rect.MakeXYWH(x, y, w, h), ink(col))

    words = [
        "ECHO",
        "BLU",
        "NORTH",
        "MESA",
        "YARD",
        "FIELD",
        "NINE",
        "CITY",
        "RIVER",
        "EMBER",
        "NOON",
        "AIR",
        "MOTION",
        "ORBIT",
        "NIGHT",
    ]
    for j in range(800):
        c.save()
        c.translate(j % 32 * cell, j // 32 * cell)
        c.clipRect(skia.Rect.MakeWH(cell, cell))
        bg, fg, tone, shadow = painter.choice(palettes)
        rect(0, 0, 96, 96, bg)
        a = painter.randrange(12, 78)
        b = painter.randrange(28, 68)
        form = painter.randrange(6)
        if form == 0:
            for k in range(13):
                c.drawCircle(a, b, 52 - 4 * k, ink([tone, fg, shadow, bg][k % 4]))
        elif form == 1:
            rect(6, 12, 84, 73, shadow)
            c.drawCircle(a, b, 16, ink(fg))
            for layer in range(3):
                path = skia.Path()
                path.moveTo(6, 85)
                for i in range(6, 91, 4):
                    path.lineTo(
                        i,
                        40
                        + layer * 11
                        + 11 * np.sin(i / 29 + layer * 2)
                        + painter.uniform(-3, 3),
                    )
                path.lineTo(90, 85)
                path.close()
                c.drawPath(path, ink([tone, bg, fg][layer]))
        elif form == 2:
            c.save()
            c.rotate(painter.uniform(-48, 48), 48, 48)
            for i in range(-1, 10):
                rect(
                    i * 10,
                    b - 44 + painter.uniform(-10, 18),
                    7,
                    painter.uniform(33, 80),
                    [tone, fg, shadow][i % 3],
                )
            c.restore()
        elif form == 3:
            for k in range(9):
                x, y = k % 3 * 30 + 3, k // 3 * 30 + 3
                rect(x, y, 29, 29, painter.choice([shadow, tone, fg]))
                c.drawCircle(x + 15, y + 15, 12, ink(bg))
        elif form == 4:
            rect(8, 14, 80, 72, shadow)
            c.drawOval(skia.Rect.MakeXYWH(24, 15, 52, 68), ink(tone))
            for n in range(8):
                rect(7 + n * n / 4, 50 + 4 * n, 80 - n * n / 2, 2, bg)
            c.drawCircle(56, 37, 8, ink(fg))
        else:
            c.drawString(
                str(painter.randrange(10, 99)), 0, 78, skia.Font(face, 75), ink(fg)
            )
            rect(6, b, 84, 3, tone)
        rect(0, 0, 96, 12, bg)
        c.drawString(painter.choice(words), 5, 10, skia.Font(face, 10), ink(fg))
        rect(77, 5, 14, 2, fg)
        rect(0, 92, 96, 4, shadow)
        c.restore()
    return bytes(art.makeImageSnapshot().encodeToData(skia.kWEBP, 86))


def blank_label():
    paper = skia.Surface(512, 512)
    c = paper.getCanvas()
    c.clear(0xFFECC080)
    for r in (35, 107, 114, 237, 242):
        p = skia.Paint(
            Color=0xFF774935,
            Style=skia.Paint.kStroke_Style,
            StrokeWidth=2,
            AntiAlias=True,
        )
        c.drawCircle(256, 256, r, p)
    face = skia.Typeface.MakeFromFile(str(src / "win" / "segoeuib.ttf"))
    for text, y, pt in [
        ("STEREO", 82, 19),
        ("Record room", 131, 39),
        ("33⅓   •   SIDE A", 405, 20),
    ]:
        font = skia.Font(face, pt)
        c.drawString(
            text,
            256 - font.measureText(text) / 2,
            y,
            font,
            skia.Paint(Color=0xFF332719, AntiAlias=True),
        )
    return paper.makeImageSnapshot()


def signage():
    # Build the UV sheet anew from the film props. A dedicated stereo marker
    # occupies the old aisle panel, so no playlist photo or personal name ships.
    surface = skia.Surface(2048, 2048)
    canvas = surface.getCanvas()
    canvas.clear(0xFF100E0C)

    def panel(name, x, y, width, height):
        im = skia.Image.open(str(src / "materials" / (name + ".png")))
        rect = skia.Rect.MakeXYWH(x, y, width, height)
        canvas.drawImageRect(
            im, rect, skia.SamplingOptions(skia.CubicResampler.Mitchell())
        )

    panel("liked", 0, 0, 1856, 377)
    face = skia.Typeface.MakeFromFile(str(src / "win" / "segoeuib.ttf"))

    def paint(color):
        return skia.Paint(Color=color, AntiAlias=True)

    def text(label, x, y, size, color=0xFFFFF9E8):
        canvas.drawString(label, x, y, skia.Font(face, size), paint(color))

    # Physical dimensions and face orientation match material 37 in the set.
    canvas.save()
    canvas.translate(0, 388)
    for radius, color in [
        (141, 0xFF1ED760),
        (127, 0xFF191815),
        (118, 0xFF322E26),
        (114, 0xFF191815),
        (99, 0xFF403B30),
        (96, 0xFF191815),
        (49, 0xFFF0BA69),
        (12, 0xFF191815),
    ]:
        canvas.drawCircle(194, 188, radius, paint(color))
    text("Stereo", 399, 248, 183)
    canvas.drawRect(skia.Rect.MakeXYWH(1518, 62, 3, 251), paint(0xFF826949))
    text("RPM", 1591, 149, 46, 0xFFDDB67B)
    text("33⅓", 1588, 267, 83, 0xFFFFD292)
    canvas.restore()
    for k in range(8):
        panel(f"cat{k:02d}", k * 255, 780, 251, 100)
    canvas.drawImageRect(
        blank_label(),
        skia.Rect.MakeXYWH(0, 898, 770, 770),
        skia.SamplingOptions(skia.CubicResampler.Mitchell()),
    )
    panel("amp", 0, 1680, 2048, 198)
    panel("deck", 0, 1893, 892, 150)
    panel("meter", 791, 899, 920, 472)
    panel("start", 801, 1384, 364, 251)
    panel("pitch", 1188, 1392, 387, 249)
    panel("mc", 955, 1893, 647, 146)
    # The prop stickers in the film include three track titles and durations.
    # Produce neutral shop inventory labels for the reusable room instead.
    for j, stock in enumerate(("STEREO", "MONO", "HI-FI"), 1):
        canvas.save()
        canvas.translate(1720, 916 + 134 * j)
        ink = 0xFF191A17
        canvas.drawRect(skia.Rect.MakeWH(320, 110), paint(0xFFF6EFD9))
        for r in (17, 11, 8, 3):
            canvas.drawCircle(25, 29, r, paint(ink if r in (17, 8) else 0xFFF6EFD9))
        text("Record room", 52, 34, 22, ink)
        text(f"0{j}", 259, 36, 31, ink)
        canvas.drawRect(skia.Rect.MakeXYWH(10, 54, 300, 1.7), paint(ink))
        x0 = 11
        for n0 in range(54):
            thick = 1 + ((n0 * 13 + j * 17 + n0 * n0) % 5)
            if x0 + thick > 174:
                break
            canvas.drawRect(skia.Rect.MakeXYWH(x0, 65, thick, 31), paint(ink))
            x0 += thick + 1 + (n0 % 2)
        text(stock, 185, 86, 15, ink)
        text("33⅓", 267, 89, 18, ink)
        canvas.restore()
    return bytes(surface.makeImageSnapshot().encodeToData(skia.kWEBP, 93))


cfg = json.loads((v / "parameters.json").read_text())
a = gzip.decompress((v / "set.gz").read_bytes())
n = cfg["verts"]
f = np.frombuffer(a, "u1", count=n * 20).reshape(20, n).T.copy()
i = np.frombuffer(a, "<u4", offset=n * 20).reshape(-1, 3)
p = f[:, :8].copy().view("<u2")
pos = p[:, :3] / [5920, 3010, 10030] - [5.45, 6.8, 0.42]
q = pos[i].mean(1)
t = f[i[:, 0], 11]
m = p[i[:, 0], 3]
x, y, z = q.T
mids = np.array([-2.23, 0.991, 4.806, 8.6])
ys = (mids[:, None] + (np.arange(8) - 3.5) * 0.357).reshape(-1)
slot = np.round(
    (y - np.clip(mids[np.argmin(abs(mids[:, None] - y), axis=0)], -5, 10)) / 0.357 + 3.5
).astype(int)
slot = (
    np.argmin(abs(mids[:, None] - y), axis=0) * 8 + np.clip(slot, 0, 7) + (x > 0) * 32
)
zone = (
    (t == 1)
    & (z > 0.92)
    & (abs(x) > 1.32)
    & (abs(x) < 1.94)
    & (np.abs(ys[slot % 32] - y) < 0.167)
)

batches = []
triangles = []
cursor = 0


def batch(t, idx):
    global cursor
    if len(idx) == 0:
        return
    bounds = pos[idx.flatten()]
    batches.append(
        [
            int(t),
            cursor,
            int(idx.size),
            *(np.round(bounds.min(0) - 0.0003, 5)).tolist(),
            *(np.round(bounds.max(0) + 0.0003, 5)).tolist(),
        ]
    )
    triangles.append(idx.astype("<u4"))
    cursor += idx.size


# Remove the duplicate aisle sign on the left, and suspend the right sign
# from the ceiling so no rods cut through the records when you approach them.
left = (
    (abs(y - 3.562) < 0.061)
    & (abs(x + 1.962) < 0.647)
    & (z >= 1.119)
    & (z < 2.26)
    & np.isin(m, [8, 9, 11, 36])
)
right = (abs(y - 7.356) < 0.06) & (abs(x - 1.962) < 0.65) & (z >= 1.119) & (z < 1.77)
exclude = left | (right & (m == 9))
rods = np.unique(i[right & (m == 11)].flatten())
pos[rods, 2] = 2.055 + (pos[rods, 2] - 1.12) * 5.09
p[rods, 2] = np.minimum(65534, np.round((pos[rods, 2] + 0.42) * 10030))
f[rods, :8] = p[rods].view("u1")
print("sign cleanup", exclude.sum(), len(rods))
for tag, b, count, *_ in cfg["batches"]:
    r = slice(b // 3, (b + count) // 3)
    batch(tag, i[r][~zone[r] & ~exclude[r]])
for j in range(64):
    idx = i[zone & (slot == j)]
    if j == 21:
        sample = i[zone & (slot == 20)]
        vertices, mapidx = np.unique(sample.flatten(), return_inverse=True)
        idx = mapidx.reshape(-1, 3) + len(f)
        new = f[vertices].copy()
        coords = new[:, :8].copy().view("<u2")
        coords[:, 1] += round(3010 * 0.357)
        new[:, :8] = coords.view("u1")
        f = np.vstack([f, new])
        pos = np.vstack([pos, pos[vertices] + [0, 0.357, 0]])
    assert len(idx) == 296
    batch(700 + j, idx)
cfg.update(batches=batches, verts=len(f), indices=cursor)
geo = gzip.compress(
    f.T.copy().tobytes() + np.vstack(triangles).astype("<u4").tobytes(),
    compresslevel=5,
    mtime=0,
)
# No track order, personal cover sheets, artist-specific labels or hero JPEGs.
generated = {
    "sky": sky_bytes(),
    "press": room_paper(),
    "plates": signage(),
    "label": bytes(blank_label().encodeToData(skia.kWEBP, 93)),
}
blobs = [("geometry", geo)] + [
    (k, generated[k] if k in generated else (v / (k + ".webp")).read_bytes())
    for k in ["walnut", "smoke", "stone", "press", "plates", "sky", "label"]
]
cfg.update(files=[[name, len(b)] for name, b in blobs])
header = json.dumps(cfg, separators=(",", ":")).encode()
out = b"BDR1" + struct.pack("<I", len(header)) + header + b"".join(b for k, b in blobs)
if len(out) > 16 * 1024 * 1024:
    raise ValueError("Scene exceeds the client package size limit")
args.output.write_bytes(out)
print(
    "Set geometry",
    cfg["verts"],
    "vertices,",
    cursor // 3,
    "triangles,",
    len(batches),
    "groups.",
)
print("Scene", len(out), sha256(out).hexdigest())
