#!/usr/bin/env python3
"""Convert the front-planar face texture to a spherical equirectangular map.

Usage:
    python3 make_spherical_texture.py /tmp/face-paint.png /tmp/face-paint-spherical.png

For every equirectangular pixel, map it to the sphere, keep the front hemisphere
(y < 0), and sample the planar texture at the same (x, z). The back and sides become
the yellow background. The Blender build then uses spherical UVs, so the painted
features sit on the surface and the iso view does not smear.
"""
from PIL import Image
import numpy as np
import math
import sys

W = 2048
HALF = 2.18 / 2.0
planar_path = sys.argv[1] if len(sys.argv) > 1 else "/tmp/face-paint.png"
out_path = sys.argv[2] if len(sys.argv) > 2 else "/tmp/face-paint-spherical.png"

planar = np.array(Image.open(planar_path).convert("RGBA"))
YELLOW = np.array([255, 207, 33, 255], dtype=np.uint8)
out = np.zeros((W, W, 4), dtype=np.uint8)
out[:, :] = YELLOW

for r in range(W):
    v = 1.0 - (r + 0.5) / W
    lat = (v - 0.5) * math.pi
    cl = math.cos(lat)
    sl = math.sin(lat)
    for c in range(W):
        u = (c + 0.5) / W
        lon = (u - 0.5) * 2.0 * math.pi
        x = cl * math.sin(lon)
        z = sl
        y = -cl * math.cos(lon)
        if y < 0.0:
            col = int((x + HALF) / 2.18 * W)
            row = int((1.0 - (z + HALF) / 2.18) * W)
            if 0 <= col < W and 0 <= row < W:
                out[r, c] = planar[row, col]
Image.fromarray(out).save(out_path)
print("saved", out_path)
