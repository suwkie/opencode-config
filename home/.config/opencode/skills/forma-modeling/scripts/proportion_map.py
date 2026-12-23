#!/usr/bin/env python3
"""Print normalised colour landmarks and an ASCII map for a reference image.

Tuned for emoji-like references on a light background. The thresholds are a
research aid, not ground truth: open the image, look at the map, and adjust
CLASSES if a colour is misclassified. The useful output is the relation
between landmarks, not the absolute pixels.

Usage:
    python3 proportion_map.py reference.png [--step 4] [--no-bands]
"""
import argparse
import math
from PIL import Image

# Edit these if your reference uses different colours.
CLASSES = {
    "face":  lambda r, g, b: r > 190 and g > 120 and b < 130 and g >= b,
    "ink":   lambda r, g, b: 40 < r < 145 and 15 < g < 95 and b < 80 and r > g + 8,
    "blue":  lambda r, g, b: b > 125 and b > r + 30 and g > 55,
    "cream": lambda r, g, b: r > 195 and g > 190 and b > 160,
    "dark":  lambda r, g, b: r < 115 and g < 80 and b < 65,
}

ORDER = ["cream", "dark", "blue", "ink", "face"]

def face_box(px, w, h):
    """Bounding box of the non-background pixels; falls back to the full image."""
    pts = []
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            if not (r > 238 and g > 238 and b > 232):
                pts.append((x, y))
    if not pts:
        return 0, 0, w - 1, h - 1
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return min(xs), min(ys), max(xs), max(ys)

def bbox_of(pts):
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return min(xs), min(ys), max(xs), max(ys)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("image")
    ap.add_argument("--step", type=int, default=4)
    ap.add_argument("--no-bands", action="store_true")
    args = ap.parse_args()

    im = Image.open(args.image).convert("RGB")
    w, h = im.size
    px = im.load()
    fx0, fy0, fx1, fy1 = face_box(px, w, h)
    fw, fh = fx1 - fx0 + 1, fy1 - fy0 + 1
    cx, cy = (fx0 + fx1) / 2, (fy0 + fy1) / 2
    radius = max(fw, fh) / 2

    print(f"image {w}x{h}; face bbox {fx0},{fy0}..{fx1},{fy1}; "
          f"centre {cx:.1f},{cy:.1f}; R {radius:.1f}")

    masks = {name: [] for name in CLASSES}
    ascii_rows = []
    for y in range(0, h, args.step):
        row = []
        for x in range(0, w, args.step):
            r, g, b = px[x, y]
            hit = None
            for name in ORDER:
                if CLASSES[name](r, g, b):
                    hit = name
                    break
            masks.setdefault(hit, []).append((x, y))
            row.append({"cream": "W", "dark": "D", "blue": "B",
                        "ink": "k", "face": "y", "None": "."}.get(str(hit), " "))
        ascii_rows.append(row)

    for name in ORDER:
        pts = masks.get(name, [])
        if len(pts) < 8:
            print(f"{name}: <8 px")
            continue
        x0, y0, x1, y1 = bbox_of(pts)
        print(f"{name}: n={len(pts):5d} bbox={x0},{y0}..{x1},{y1} "
              f"cx={((x0+x1)/2-cx)/radius:+7.2f}R cz={(cy-(y0+y1)/2)/radius:+7.2f}R "
              f"w={(x1-x0+1)/(2*radius):.3f} h={(y1-y0+1)/(2*radius):.3f}")
        if args.no_bands:
            continue
        rows = {}
        for x, y in pts:
            rows[y] = rows.get(y, 0) + 1
        ys = sorted(y for y, c in rows.items() if c >= 3)
        bands = []
        start = prev = None
        for y in ys:
            if start is None:
                start = prev = y
            elif y == prev + 1:
                prev = y
            else:
                bands.append((start, prev))
                start = prev = y
        if start is not None:
            bands.append((start, prev))
        for y0b, y1b in bands:
            xs = [x for x, y in pts if y0b <= y <= y1b]
            print(f"  band y={y0b}..{y1b} z={((cy-y1b)/radius):+.2f}..{((cy-y0b)/radius):+.2f} "
                  f"x={min(xs)}..{max(xs)}")

    print()
    for y, row in zip(range(0, h, args.step), ascii_rows):
        print(f"{y:4d} " + "".join(row))

if __name__ == "__main__":
    main()
