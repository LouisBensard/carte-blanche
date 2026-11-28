"""Render the PNG app icons (home screen / install) from the same shapes as icons/icon.svg.

Usage:
    python3 tools/make_icons.py
"""

from __future__ import annotations

import logging
from pathlib import Path

from PIL import Image, ImageDraw

logger = logging.getLogger(__name__)

ROOT = Path(__file__).resolve().parent.parent
SUPERSAMPLE = 4

BACKGROUND = "#23475f"
INK = "#1d2733"
PAPER = "#fbf8f1"
PANELS = [
    ([(96, 150), (208, 110), (208, 380), (96, 420)], PAPER),
    ([(208, 110), (304, 150), (304, 420), (208, 380)], "#e07a3f"),
    ([(304, 150), (416, 110), (416, 380), (304, 420)], PAPER),
]
DOTS = [((150, 250), 26, "#4a7fd6"), ((362, 300), 22, "#3f9e6e")]


def render(size: int, rounded: bool, inner_scale: float) -> Image.Image:
    """Draw at 512-unit coordinates scaled to `size`; inner_scale < 1 adds padding for maskable icons."""
    big = size * SUPERSAMPLE
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    unit = big / 512
    if rounded:
        draw.rounded_rectangle([0, 0, big - 1, big - 1], radius=112 * unit, fill=BACKGROUND)
    else:
        draw.rectangle([0, 0, big, big], fill=BACKGROUND)

    def tx(x: float, y: float) -> tuple[float, float]:
        c = 256
        return ((c + (x - c) * inner_scale) * unit, (c + (y - c) * inner_scale) * unit)

    for points, fill in PANELS:
        draw.polygon([tx(x, y) for x, y in points], fill=fill, outline=INK, width=round(14 * unit * inner_scale))
    for (x, y), r, fill in DOTS:
        cx, cy = tx(x, y)
        rr = r * unit * inner_scale
        draw.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=fill)
    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    outputs = {
        "icon-192.png": (192, True, 1.0),
        "icon-512.png": (512, True, 1.0),
        "icon-maskable-512.png": (512, False, 0.8),
        "apple-touch-icon.png": (180, False, 1.0),
    }
    for name, (size, rounded, inner) in outputs.items():
        path = ROOT / "icons" / name
        render(size, rounded, inner).save(path)
        logger.info(f"Wrote {path.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
