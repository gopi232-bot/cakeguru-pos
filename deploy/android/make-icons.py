"""Draws the app icons into public/icons/ (python deploy/android/make-icons.py).

One layered-cake glyph on a full-bleed colour, kept inside the central 60% so Android's
round / squircle masks never clip it ("maskable"). Each app has its own colour.
"""
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[2] / 'public' / 'icons'
APPS = {'staff': '#003d39', 'shop': '#005954', 'portal': '#2f5048', 'dashboard': '#1d2b29'}
CREAM, ICING, FLAME = '#f6f3ea', '#d6b469', '#ffcf5a'


def draw(bg, size):
    s = size * 4                                     # draw large, scale down for smooth edges
    im = Image.new('RGB', (s, s), bg)
    d = ImageDraw.Draw(im)
    u = s / 100                                      # 1 unit = 1% of the icon
    r = 3 * u
    # bottom tier, top tier, icing drips, plate
    d.rounded_rectangle([24 * u, 52 * u, 76 * u, 72 * u], r, fill=CREAM)
    d.rounded_rectangle([32 * u, 36 * u, 68 * u, 54 * u], r, fill=CREAM)
    d.rounded_rectangle([24 * u, 52 * u, 76 * u, 57 * u], r, fill=ICING)
    d.rounded_rectangle([32 * u, 36 * u, 68 * u, 41 * u], r, fill=ICING)
    for x in (30, 42, 54, 66):
        d.ellipse([(x - 2.5) * u, 54 * u, (x + 2.5) * u, 60 * u], fill=ICING)
    d.rounded_rectangle([20 * u, 72 * u, 80 * u, 76 * u], 2 * u, fill=CREAM)
    # candle and flame
    d.rounded_rectangle([48.5 * u, 24 * u, 51.5 * u, 36 * u], 1 * u, fill=CREAM)
    d.ellipse([46.5 * u, 15 * u, 53.5 * u, 24 * u], fill=FLAME)
    return im.resize((size, size), Image.LANCZOS)


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    for app, bg in APPS.items():
        for size in (96, 192, 512):
            draw(bg, size).save(OUT / f'{app}-{size}.png', optimize=True)
        draw(bg, 180).save(OUT / f'{app}-apple-180.png', optimize=True)
    print('icons written to', OUT)
