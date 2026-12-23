#!/usr/bin/env python3
"""Paint the front-planar face texture: yellow background with dark brow/eye shapes.

Usage:
    python3 make_face_texture.py /tmp/face-paint.png

The shapes are in the XZ plane and are mapped with the same ortho frame as the
Blender camera (ortho_scale 2.18). The output is a 2048 px RGBA sheet used as the
source for make_spherical_texture.py; the Blender build uses the spherical map.
"""
from PIL import Image, ImageDraw
import math
import sys

SIZE = 2048
SS = 2
W = SIZE * SS
ORTHO = 2.18
HALF = ORTHO / 2.0

YELLOW = (255, 207, 33, 255)
INK = (66, 36, 18, 255)

def to_px(x, z):
    u = (x + HALF) / ORTHO
    v = (z + HALF) / ORTHO
    return (u * W, (1.0 - v) * W)

def arc(cx, cz, rx, rz, tilt, n=41):
    return [(cx + rx*math.cos(math.pi*i/(n-1)), cz + rz*math.sin(math.pi*i/(n-1)) - tilt*math.cos(math.pi*i/(n-1))) for i in range(n)]

def sym_band(cx, cz, rx, rz, tilt, w, n=41):
    xz = arc(cx, cz, rx, rz, tilt, n); lo=[]; hi=[]
    for i,(x,z) in enumerate(xz):
        k=i/(n-1); wi=w*(0.30+0.70*math.sin(math.pi*k))
        lo.append((x, z-wi/2)); hi.append((x, z+wi/2))
    return lo + list(reversed(hi))

def eye(cx, cz, rx, tilt, w, n=41):
    lo=[]; hi=[]
    for i in range(n):
        th=math.pi*i/(n-1)
        x=cx+rx*math.cos(th)
        zb=cz+0.03*math.sin(th)-tilt*math.cos(th)
        wt=w*(0.25+0.75*math.sin(th))
        lo.append((x,zb)); hi.append((x,zb+wt))
    return lo + list(reversed(hi))

img = Image.new("RGBA", (W, W), YELLOW)
draw = ImageDraw.Draw(img)
b_l = sym_band(-0.37, 0.31, 0.24, 0.10, 0.08, 0.090)
b_r = [(-x, z) for x, z in b_l]
e_l = eye(-0.34, 0.02, 0.22, 0.03, 0.140)
e_r = [(-x, z) for x, z in e_l]
for poly in (b_l, b_r, e_l, e_r):
    pts = [to_px(x, z) for x, z in poly]
    draw.polygon(pts, fill=INK)
img = img.resize((SIZE, SIZE), Image.LANCZOS)
out = sys.argv[1] if len(sys.argv) > 1 else "/tmp/face-paint.png"
img.save(out)
print("saved", out, img.size)
