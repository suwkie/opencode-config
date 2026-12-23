# Forma cookbook

Copy-paste patterns for the techniques in SKILL.md. The examples use metres and Z-up; the face front is −Y, so features sit at negative Y.

## 1. Read the language and verify the build

~~~
forma spec
forma spec --topic curves
forma spec --topic deform
~~~

Build, check and render in one call:

~~~
forma eval --scene --strict --out model.glb --render front.png --view front --size 1024 model.forma
~~~

The return line per part is the contract: WT=ok (watertight), NM=0 (non-manifold), B=0 (boundary). If any part fails, eval rolls the whole script back; fix the geometry, do not pass --no-strict.

## 2. Face and body masses

A sphere is the cleanest primary mass for an emoji or a stylized head:

~~~
head = sphere(1) | mat("face", color=(1.0,0.78,0.08), roughness=0.35) | smooth(30)
~~~

Two traps:

- box | bevel(all, 0.55, segs=10) prints "segs=10 clamped to 8" and often falls back to a one-segment chamfer, which looks like an octagon, not a rounded cube.
- box | subsurf(2) on a cube produces a faceted ball with a stray seam, not a squircle. Do not use it as a face mass.

If you need an egg rather than a sphere, scale it: sphere(1) | scale(1.02, 0.96, 1.04). If you need a true custom silhouette, build a loft of circles with varying radii; keep the sections ordered by Z.

## 3. Raised dark ink: sheet bands

Brows and closed eyes are dark strips lying on the face. A sheet band with a gentle taper is the cheapest reliable way to make them.

Generate the arc on the sphere in Python, then paste the points into Forma. The y of a point on a unit sphere is -sqrt(1 - x*x - z*z).

~~~python
import math

def sp(x, z, off=0.0):
    y = -math.sqrt(max(0.0, 1 - x*x - z*z)) - off
    return (x, y, z)

def arc(cx, cz, rx, rz, tilt, n=21):
    pts = []
    for i in range(n):
        th = math.pi * i / (n - 1)
        x = cx + rx * math.cos(th)
        z = cz + rz * math.sin(th) - tilt * math.cos(th)
        pts.append((x, z))
    return pts

def band(xz, width, taper=0.45):
    lo, hi = [], []
    n = len(xz)
    for i, (x, z) in enumerate(xz):
        k = i / (n - 1)
        w = width * (taper + (1 - taper) * math.sin(math.pi * k))
        lo.append(sp(x, z - w / 2))
        hi.append(sp(x, z + w / 2))
    return lo, hi
~~~

~~~forma
_brow_l = sheet([[<lo points>], [<hi points>]], t=0.03)
brow_l = _brow_l | mat("ink", color=(0.32,0.17,0.09), roughness=0.55) | smooth(45)
~~~

Rules:

- The sheet's thickness t must be smaller than the band width at its narrowest point. If the end width is 0.022 and t is 0.03, strict mode fails with "self-intersecting surface ... reduce bevel/shell/solidify thickness". Raise the taper floor (0.4–0.5) or lower t to 0.02.
- A sheet has a crisp rim, and the renderer outlines edges above 22°. That is fine for dark ink; for a light-coloured stripe use a loft instead.
- Taper to 40–50% at the ends, not to zero. Zero-width ends create degenerate faces.

### Half-moon eyes (the second-round fix)

A symmetric arched band reads as a second pair of eyebrows. An eye needs a **flatter bottom edge** and a **higher arched top edge**. Build the two edges separately:

~~~python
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
    return (f"{name} = sheet([[<lo>], [<hi>]], t={t}) | "
            f"mat(\"ink\", color=(0.20,0.09,0.035), roughness=0.55) | smooth(45)")
~~~

The bottom edge is a shallow arch; the top edge is the same arch plus a width that peaks in the middle. The shape is thick in the centre and tapers to the ends. In Blender this reads as a closed eye; a symmetric band does not, no matter how thick it is.

## 4. Smooth flat streams: loft

The best tear is a loft of elliptical sections. It has a smooth silhouette, no rim outline, and it can follow the face because each section's centre moves in Y.

~~~python
def sy(x, z):
    return -math.sqrt(max(0.0, 1 - x*x - z*z))

zs = [-0.84 + 0.94 * i / 15 for i in range(16)]
sections = []
for k, z in enumerate(zs):
    t = k / (len(zs) - 1)
    f = 0.55 + 0.45 * math.sin(math.pi * t)   # rounded ends, wide middle
    rx, ry = 0.12 * f, 0.028 * f
    cx = -0.45
    cy = sy(cx, z) - 0.02
    pts = [(cx + rx * math.cos(2 * math.pi * i / 16),
            cy + ry * math.sin(2 * math.pi * i / 16)) for i in range(16)]
    sections.append((z, pts))
~~~

~~~forma
tear_l = loft(<sections>, segs=32) | mat("tear", color=(0.30,0.68,1.0), roughness=0.12) | smooth(60)
~~~

- Sections are (z, [(x, y), ...]) and must be ordered by Z. The 2D points are absolute X/Y, not offsets.
- Taper the first and last section to 40–60% so the caps are small and read as rounded.
- The loft cap is flat, but at a narrow end it is barely visible; if it matters, add a small flattened sphere at the end instead of a full sphere.
- For a symmetric tear, mirror the X coordinates; do not reuse the same section list.

## 5. Round rails: tube

~~~forma
tear = tube([(-0.45,-0.90,0.10), (-0.45,-0.88,-0.10), (-0.45,-0.78,-0.40)], r=0.08)
  | mat("tear", color=(0.30,0.68,1.0), roughness=0.12) | smooth(60)
tear = tear | add(sphere(0.08), at=(-0.45,-0.95,0.10))
~~~

The classic error:

~~~
ERR: tube(): the segment from (...) to (...) is too short for the miter joints at its ends,
so the sweep self-intersects (lengthen it, soften the turn or shrink the cross-section)
~~~

The radius must be smaller than roughly half the shortest segment. For a tight arc, use fewer samples (larger segments), a smaller radius, or a loft. Add spheres at the ends to round the caps; a tube cap is a flat disc.

## 6. Tapered strokes: sweep

~~~forma
_profile = [(0.05*cos(2*pi*i/12), 0.05*sin(2*pi*i/12)) for i in range(12)]
_stroke = sweep(_profile, <path points>, scale_end=0.15)
~~~

- The profile must be CCW and non-degenerate; sweep reverses a clockwise profile automatically.
- scale_end tapers only the end. For a both-ended taper, build two sweeps from the centre outwards and union them.
- Profile orientation is the trap: a wide-flat profile can end up edge-on. Use twist to rotate it and render one view before building the other side. In testing, an elliptical profile with twist=90 on a vertical path produced a narrow strip; a loft was better.
- sweep is good for simple rails and horns; for facial ink, a sheet band is easier to control.

## 7. Cavities: cut with a material

This is the most useful discovery in the research. The faces created by cut inherit the material of the cutter, so a dark mouth needs no separate lining and no yellow rim.

~~~forma
head = sphere(1) | mat("face", color=(1.0,0.78,0.08), roughness=0.35) | smooth(30)
head = head | cut(sphere(1) | scale(0.32,0.28,0.27)
  | mat("mouth", color=(0.30,0.14,0.06), roughness=0.65),
  at=(0,-0.98,-0.46))
tooth = sphere(1) | scale(0.18,0.05,0.06) | move(0,-0.90,-0.32)
  | mat("tooth", color=(0.95,0.92,0.82), roughness=0.30) | smooth(30)
~~~

- Make the cutter deeper than the surface but shallower than the far side. A very deep cavity goes black because the fixed light cannot reach it; 0.2–0.3 R reads better.
- Extend cutting cylinders/boxes well past the target to avoid coplanar grazing.
- A cutter with no material inherits a default; always set the material you want the cavity to be.
- The cut rim is a sharp edge and the renderer will outline it; that is a useful lip line.

For an Apple-like mouth, do not cut with a sphere; cut with a rounded-rectangle prism. Build a superellipse profile, extrude it along Z, rotate it 90° around X, then cut:

~~~python
prof = []
for i in range(32):
    th = 2 * math.pi * i / 32
    x = 0.32 * math.copysign(abs(math.cos(th)) ** 0.65, math.cos(th))
    y = 0.27 * math.copysign(abs(math.sin(th)) ** 0.65, math.sin(th))
    prof.append((x, y))
~~~

~~~forma
head = head | cut(extrude2d(<prof>, -1, 1) | rot(90,0,0)
  | mat("mouth", color=(0.34,0.14,0.05), roughness=0.55),
  at=(0,-0.98,-0.46))
~~~

Exponent 1.0 is an ellipse, 0.5 is a box, 0.65 is the rounded rectangle that reads closest to the reference. Keep the cut shallow; in Blender add emission ~0.35 to the mouth material so the cavity is brown, not black.

## 8. Materials and the preview

From crates/forma-core/src/render.rs:

- Lambert shading: lum = 0.24 + 0.16*hemisphere + 0.52*key + 0.18*fill. The key is upper-left and camera-relative.
- The preview uses base colour and emissive. metallic, roughness, transmission and IOR are exported to glTF but do not affect the PNG.
- Feature edges above 22° (or the mesh's smooth angle) are drawn dark. Smooth shading is per-vertex; flat() forces faceted shading.
- The background is a light studio gradient; there is no transparency or soft shadow.

Use base colours for value grouping, and test the actual PNG. Do not spend iterations tuning roughness for the preview. For the Apple-like finish, the GLB is imported into Blender and rendered with Cycles; see references/beauty-render.md and scripts/render_glb.py. The preview is the blockout; Blender is the surface.

## 9. Export and inspect

~~~
forma eval --scene --strict --out model.glb --render front.png --view front --size 1024 model.forma
forma render --scene --view iso --size 1024 --out iso.png model.forma
forma inspect --json model.glb
~~~

- Without --scene, only the last modified part is exported or rendered.
- GLB is glTF 2.0 Y-up; Forma's internal coordinates are Z-up, so the exporter rotates.
- Parts stay separate nodes in the GLB; that is good for editing and bad if a consumer expects one merged mesh. Merging is a separate workflow (forma issue #68).
- Check the file with file and inspect; a GLB with a 0-byte or no mesh is a failed export.

## 10. Error decoder

| Error | Cause | Fix |
|---|---|---|
| tube(): segment ... too short for the miter joints | radius >= half the shortest segment | fewer points, smaller r, or loft |
| sheet: self-intersecting surface | end width <= thickness, or twisted band | raise the taper floor, lower t, keep the offset direction constant |
| bevel: segs=10 clamped to 8 ... fell back to 1-segment chamfer | bevel limits on a box | do not use bevel(all) for a rounded cube; use a sphere or loft |
| cut invariant violation near ... | grazing or coplanar cut | extend the cutter and overlap the seam |
| strict failure with WT=bad | open or self-intersecting solid | fix the primitive or the boolean; never pass --no-strict |
| only the last part exported | missing --scene | add --scene / scene: true |

## 11. Worked example

~~~
python3 assets/crying_emoji.py /tmp/crying.forma
forma eval --scene --strict --out /tmp/crying.glb --render /tmp/crying-front.png --view front --size 1024 /tmp/crying.forma
forma render --scene --view iso --size 1024 --out /tmp/crying-iso.png /tmp/crying.forma
/home/suwkie/.raea/tools/blender/blender -b -P scripts/render_glb.py -- /tmp/crying.glb /tmp/crying-beauty.png /tmp/crying-beauty.blend 1024 64
~~~

The generator embeds the measured proportions from references/art-direction.md: low features, shallow rounded-rectangle mouth cavity, thick loft tears, symmetric brow cards, asymmetric half-moon eyes. The Blender pass adds the Apple-like gloss; the Forma PNG is the geometry check.

## Clean face in Blender (the final track)

The Forma cards are a blockout. The final clean face is a quad sphere with the brows/eyes painted into a spherical texture. The full script is scripts/build_emoji_blender.py; the core is below.

~~~python
def quad_sphere(levels=5):
    bpy.ops.mesh.primitive_cube_add(size=2)
    o = bpy.context.active_object
    s = o.modifiers.new("s", 'SUBSURF'); s.levels = levels
    bpy.ops.object.modifier_apply(modifier=s.name)
    c = o.modifiers.new("c", 'CAST'); c.cast_type = 'SPHERE'; c.factor = 1.0
    bpy.ops.object.modifier_apply(modifier=c.name)
    o.scale = (1.0, 0.95, 1.0)
    bpy.ops.object.transform_apply(scale=True)
    bpy.ops.object.shade_smooth()
    return o
~~~

Spherical UV (front at -Y):

~~~python
import math
def spherical_uv(face):
    me = face.data
    uv = me.uv_layers.get("UVMap") or me.uv_layers.new(name="UVMap")
    for poly in me.polygons:
        for li in poly.loop_indices:
            vi = me.loops[li].vertex_index
            x, y, z = me.vertices[vi].co
            u = 0.5 if abs(z) > 0.999 else math.atan2(x, -y) / (2.0 * math.pi) + 0.5
            v = math.asin(max(-1.0, min(1.0, z))) / math.pi + 0.5
            uv.data[li].uv = (u, v)
~~~

The texture: make_face_texture.py draws the front-planar shapes; make_spherical_texture.py remaps them to equirectangular and fills the back/sides yellow. A planar UV alone is a decal and smears in iso.

Mouth:

~~~python
bpy.ops.mesh.primitive_cube_add(size=1)
cutter = bpy.context.active_object
cutter.scale = (0.56, 0.50, 0.48)
bpy.ops.object.transform_apply(scale=True)
b = cutter.modifiers.new("bev", 'BEVEL'); b.width = 0.09; b.segments = 6
bpy.ops.object.modifier_apply(modifier=b.name)
cutter.location = (0, -0.98, -0.46)
bpy.ops.object.transform_apply(location=True)
cutter.data.materials.append(mouth_mat)
mod = face.modifiers.new("mouth", 'BOOLEAN')
mod.operation = 'DIFFERENCE'; mod.solver = 'EXACT'; mod.object = cutter
mod.material_mode = 'TRANSFER'
bpy.ops.object.modifier_apply(modifier=mod.name)
~~~

Tear capsule:

~~~python
zs = []
for i in range(12):
    z = 0.06 - 0.86 * i / 11
    zs.append((z, 1.0))
for i in range(5):
    z = -0.80 - 0.01 * i
    f = 0.05 + 0.95 * math.cos(math.pi/2 * (z + 0.80) / 0.04)
    zs.append((z, f))
# ring center: off = -0.02 + 0.07 * clamp((z + 0.02) / 0.06)
# cy = surface + off  (positive off = inside the face)
# rx = (0.065 + 0.025 * (1 - (z + 0.80) / 0.86)) * f; ry = 0.040 * f
~~~

The flat top cap at z=0.06 is fully inside; the tear emerges from the face; the bottom cap is a hemisphere. Do not taper the top to a point; that gives a bright spike.

Audit:

~~~python
bm = bmesh.new(); bm.from_mesh(face.data)
print(len(bm.verts), len(bm.faces),
      sum(1 for e in bm.edges if not e.is_manifold),
      sum(1 for e in bm.edges if e.is_boundary))
~~~

Expected for the tested emoji: 6,206 verts, 6,168 faces, 0 non-manifold, 0 boundary.
