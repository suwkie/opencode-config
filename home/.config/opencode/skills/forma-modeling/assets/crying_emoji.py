#!/usr/bin/env python3
"""Generate the measured crying-emoji Forma-Pipe source (v55).

Usage:
    python3 crying_emoji.py out.forma
    forma eval --scene --strict --out out.glb --render out-front.png --view front --size 1024 out.forma
    forma render --scene --view iso --size 1024 --out out-iso.png out.forma

The Forma source is the blockout. The final clean asset is built in Blender by
scripts/build_emoji_blender.py from the spherical texture; see SKILL.md. The old
render_glb.py path is for an imported GLB, not for this clean build.

Proportions come from references/art-direction.md. The eyes are deliberately
asymmetric half-moons: a symmetric band reads as a second pair of eyebrows.
"""
import math
import sys

def sp(x, z, off=0.0):
    y = -math.sqrt(max(0.0, 1 - x*x - z*z)) - off
    return (x, y, z)

def sy(x, z):
    return -math.sqrt(max(0.0, 1 - x*x - z*z))

def fmt(pts):
    return "[" + ", ".join(f"({x:.3f},{y:.3f},{z:.3f})" for x, y, z in pts) + "]"

def arc_xz(cx, cz, rx, rz, tilt, n):
    pts = []
    for i in range(n):
        th = math.pi * i / (n - 1)
        pts.append((cx + rx * math.cos(th), cz + rz * math.sin(th) - tilt * math.cos(th)))
    return pts

def sym_band(name, xz, w, t=0.02, taper=0.30):
    n = len(xz)
    lo, hi = [], []
    for i, (x, z) in enumerate(xz):
        k = i / (n - 1)
        wi = w * (taper + (1 - taper) * math.sin(math.pi * k))
        lo.append(sp(x, z - wi / 2))
        hi.append(sp(x, z + wi / 2))
    return (f'{name} = sheet([{fmt(lo)}, {fmt(hi)}], t={t}) | '
            f'mat("ink", color=(0.20,0.09,0.035), roughness=0.55) | smooth(45)')

def eye_band(name, cx, cz, rx, tilt, w, t=0.02):
    n = 21
    lo, hi = [], []
    for i in range(n):
        th = math.pi * i / (n - 1)
        x = cx + rx * math.cos(th)
        zb = cz + 0.03 * math.sin(th) - tilt * math.cos(th)
        wt = w * (0.25 + 0.75 * math.sin(th))
        lo.append(sp(x, zb))
        hi.append(sp(x, zb + wt))
    return (f'{name} = sheet([{fmt(lo)}, {fmt(hi)}], t={t}) | '
            f'mat("ink", color=(0.20,0.09,0.035), roughness=0.55) | smooth(45)')

def loft_tear(side):
    zs = [-0.84 + 0.87 * i / 15 for i in range(16)]
    secs = []
    for k, z in enumerate(zs):
        t = k / (len(zs) - 1)
        f = 0.55 + 0.45 * math.sin(math.pi * t)
        rx, ry = 0.115 * f, 0.048 * f
        cx = side * 0.45
        cy = sy(cx, z) - 0.02
        pts = [(cx + rx * math.cos(2 * math.pi * i / 16),
                cy + ry * math.sin(2 * math.pi * i / 16)) for i in range(16)]
        secs.append((z, pts))
    s = "[" + ", ".join(
        f'({z:.3f}, [' + ", ".join(f"({x:.4f},{y:.4f})" for x, y in pts) + "])"
        for z, pts in secs) + "]"
    name = "tear_l" if side < 0 else "tear_r"
    return (f'{name} = loft({s}, segs=32) | '
            f'mat("tear", color=(0.16,0.55,1.0), roughness=0.08) | smooth(60)')

def mouth_profile():
    prof = []
    for i in range(32):
        th = 2 * math.pi * i / 32
        x = 0.32 * math.copysign(abs(math.cos(th)) ** 0.65, math.cos(th))
        y = 0.27 * math.copysign(abs(math.sin(th)) ** 0.65, math.sin(th))
        prof.append((x, y))
    return "[" + ", ".join(f"({x:.4f},{y:.4f})" for x, y in prof) + "]"

def main(out):
    brow_l = arc_xz(-0.37, 0.31, 0.24, 0.10, 0.08, 21)
    pf = mouth_profile()

    parts = []
    parts.append('head = sphere(1) | mat("face", color=(1.0,0.62,0.015), roughness=0.26) | smooth(30)')
    parts.append(f'head = head | cut(extrude2d({pf}, -1, 1) | rot(90,0,0) | mat("mouth", color=(0.34,0.14,0.05), roughness=0.55), at=(0,-0.98,-0.46))')
    parts.append(sym_band('brow_l', brow_l, 0.080))
    parts.append(sym_band('brow_r', [(-x, z) for x, z in brow_l], 0.080))
    parts.append(eye_band('eye_l', -0.34, 0.02, 0.22, 0.03, 0.140))
    parts.append(eye_band('eye_r', 0.34, 0.02, 0.22, 0.03, 0.140))
    parts.append(loft_tear(-1))
    parts.append(loft_tear(1))
    parts.append('tooth = sphere(1) | scale(0.20,0.05,0.055) | move(0,-0.90,-0.32) | mat("tooth", color=(1.0,0.82,0.55), roughness=0.35) | smooth(30)')
    parts.append('tooth')
    open(out, "w").write("\n".join(parts) + "\n")
    print("wrote", out)

if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "crying.forma")
