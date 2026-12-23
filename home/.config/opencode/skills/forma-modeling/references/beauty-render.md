# Blender beauty pass

Forma's PNG is a readability render: Lambert, fixed camera-relative key, no specular, no soft shadows, no textures. The Apple look needs a real PBR renderer. This is the second track of the skill.

## Install

Blender 5.2.5 LTS was installed by raea:

~~~
raea setup blender --download
~~~

Paths:

- Blender: ~/.raea/tools/blender/blender
- raea add-on: ~/.config/blender/5.2/scripts/addons/raea_blender
- Headless wrapper: raea blender run SCRIPT.py (optional; direct blender -b -P also works)

The script is scripts/render_glb.py. Run it with the GLB, the output PNG, the output .blend, resolution and samples:

~~~
/home/suwkie/.raea/tools/blender/blender -b -P scripts/render_glb.py -- model.glb out.png out.blend 1024 64
~~~

## What the script does

1. Clears the default scene and imports the GLB (bpy.ops.import_scene.gltf).
2. For every mesh: shade smooth. Ink cards (names containing brow/eye) get a small Bevel (0.002–0.004, 2–3 segments). The head gets Subdivision Surface level 2; tears and teeth get level 1.
3. Assigns Principled materials by name (see the table below).
4. Adds an orthographic camera at (0, −6, 0), rotation X 90°, ortho scale 2.18. Forma's internal front is −Y; the glTF importer restores the Z-up orientation, so this camera looks straight at the face. If the model faces the other way, use +Y and rotation X −90°.
5. Adds three area lights: key upper-left (size 4, ~900 W, warm), fill lower-right (size 5, ~240 W, neutral), rim behind (size 3, ~650 W). World is warm grey at ~0.2.
6. Renders Cycles on CPU, 64 samples, denoise, transparent film, 1024×1024, Standard view transform.
7. Saves the .blend next to the PNG so the person can relight or re-render.

## Materials

| Name | Base colour (linear) | Roughness | Extra |
|---|---|---|---|
| face | (1.0, 0.62, 0.015) | 0.26 | Subsurface 0.05, coat 0.30 / 0.06 |
| ink | (0.10, 0.035, 0.010) | 0.60 | no coat; matte dark brown |
| tear | (0.16, 0.55, 1.0) | 0.08 | transmission 0.10, IOR 1.33, coat 0.30 / 0.03 |
| mouth | (0.34, 0.14, 0.05) | 0.55 | emission same colour, strength 0.35 |
| tooth | (1.0, 0.82, 0.55) | 0.35 | coat 0.25 |
| glint | (0.75, 0.92, 1.0) | 0.06 | use sparingly; emission 1.0 covers the tear |

The colours are linear Principled values, not sRGB. The GLB importer has already converted Forma's sRGB colours; overriding them is a style choice. For a different model, skip the override and keep the imported materials.

## Why Standard, not AgX

The first Blender test used the default AgX view transform; the yellow face turned beige and the blue tears desaturated. Standard keeps the saturated Apple palette. If the render clips, lower the key energy or exposure rather than switching back to AgX. For a photographic look, AgX is fine; for a flat glossy emoji, Standard is the closer match.

## Geometry preparation

- **Face**: a UV sphere is enough for a stylized emoji. Subdivision Surface level 2 hides the poles and gives a clean highlight. Do not add a bevel to the sphere; it does nothing useful.
- **Ink cards (brows/eyes)**: keep them thin (0.015–0.03), bevel only 0.002–0.004. A 0.009 bevel plus a glossy coat makes them look like chocolate bars. The bevel is there to catch a thin highlight, not to turn the card into a slab.
- **Half-moon eyes**: a symmetric band reads as a second brow. Build the eye with a flatter bottom edge and a higher arched top edge; taper both ends. The v55 asset is the reference.
- **Tears**: a loft with an elliptical cross-section. Make it thick enough (0.045–0.05 in Y) that the key light produces a specular stripe. A separate emissive glint sheet covers the tear and turns it white; avoid it.
- **Mouth**: a shallow cavity cut with a dark-material cutter. In Forma, use a rounded-rectangle superellipse (exponent ~0.65) rather than a sphere; in Blender, add a little emission so the cavity is brown, not black. A cream tooth at the top completes the read.
- **Highlight**: do not model it. A large key area light and a coat layer give the soft, broad Apple highlight. A hard pale patch reads as a sticker.

## Common failures and fixes

| Symptom | Cause | Fix |
|---|---|---|
| Face is beige, not yellow | AgX/Filmic view transform | Standard view transform, exposure 0 |
| Brows look like chocolate bars | bevel 0.009 + coat + glossy ink | bevel 0.002–0.004, roughness 0.6, no coat |
| Tears are white | emissive glint sheet in front | remove the glint; rely on the tear's specular |
| Tears look like paper | flat cross-section, no subsurf | thicker elliptical section, Subdivision Surface 1 |
| Mouth is a black hole | deep cavity, no emission | shallower cut, emission 0.3–0.4 on the mouth material |
| Eyes read as a second pair of brows | symmetric arched band | asymmetric half-moon with a flat bottom and tapered ends |
| Render is slow | CPU, high samples | 512/32 for look-dev, 1024/64 for the final; GPU OptiX if available |
| GLB looks rotated | camera on the wrong side | Forma front is −Y; camera at (0,−6,0), X 90° |

## What still does not match Apple

The pipeline can produce a glossy, readable emoji, but Forma's primitives are not a sculpting tool. Apple's emoji have sculpted transitions between the features and the face, soft eyelid creases, a squircle skull and a designed lip. The next step beyond this skill is Blender sculpting/retopology:

- Fuse the Forma blockout with a Voxel Remesh, then smooth the transitions with a Clay/Smooth brush.
- Or build the face as a quad sphere, use curves with a taper for brows/eyes, Shrinkwrap them to the face, and boolean-union the mouth cavity.
- Keep the Forma proportions and the Blender lighting/material recipe; replace only the hard-edged cards.

This skill deliberately stops at the procedural/primitive stage: it gives a fast, reproducible result with a known ceiling, not a fake promise of Pixar quality.

## Clean mesh build (the current final)

The final asset is built from primitives in Blender, not from an imported GLB. The script is scripts/build_emoji_blender.py; the texture scripts are make_face_texture.py and make_spherical_texture.py.

Pipeline:

- **Face:** cube -> Subdivision Surface level 5 -> Cast to Sphere -> scale (1, 0.95, 1). 6,141 quads; no poles; watertight.
- **Brows/eyes:** painted into a spherical equirectangular texture. The planar source is drawn in the XZ plane; the remap samples the front hemisphere and fills the back/sides yellow; the face UVs are u = atan2(x, -y)/(2pi) + 0.5, v = asin(z)/pi + 0.5. A planar UV is a decal and smears at the sides.
- **Mouth:** rounded-cube cutter 0.56 x 0.50 x 0.48, bevel 0.09, 6 segments, at (0, -0.98, -0.46); Boolean DIFFERENCE with material transfer; 0.003 rim bevel. The cutter carries the dark mouth material.
- **Tears:** 16-sided capsule loft; the top ring is fully inside the face (+0.05 Y), so the cap is hidden; the bottom is a hemisphere; mild taper 0.065 at the top, 0.09 at the bottom.
- **Tooth:** beveled cube 0.28 x 0.07 x 0.055 at (0, -0.905, -0.255).
- **Lights:** key area 650 W size 6 upper-left; fill 300 W size 6; rim 500 W size 3; world 0.25; Standard view transform.
- **Audit:** 6,206 verts / 6,168 faces / 6,141 quads / 21 n-gons / 6 tris / 0 non-manifold / 0 boundary. GLB 338 KB, 12,408 tris, 2048 texture embedded.

~~~
python3 scripts/make_face_texture.py /tmp/face-paint.png
python3 scripts/make_spherical_texture.py /tmp/face-paint.png /tmp/face-paint-spherical.png
/home/suwkie/.raea/tools/blender/blender -b -P scripts/build_emoji_blender.py -- /tmp/face-paint-spherical.png /tmp/front.png /tmp/model.blend /tmp/model.glb /tmp/iso.png /tmp/mesh.png
~~~

## Failure modes observed while getting there

| Symptom | Cause | Fix |
|---|---|---|
| Voxel remesh gives stair-step highlights | 0.006-0.008 voxel, 590k faces; decimating to 22k turns it to mush | Do not remesh a clean primitive; rebuild the face as a quad sphere |
| Boolean union + Subdivision Surface melts the features | n-gons and coplanar faces from the union | Do not union painted cards; use one quad-sphere face and paint the ink into the texture |
| Curves with a bevel look like sausages | circular/leaf profile, wrong orientation | Curves are good for tears/rails, not for flat brows; paint brows |
| Vertex-colour features are jagged | one vertex per colour step, 24k or 98k | Use a texture at 2048; vertex colour cannot be crisp enough for an eye |
| Planar texture smears in the iso | the same x/z is sampled on the sides/back | Spherical equirectangular UV + texture |
| The face texture is stretched after adding a UV map | the cube already had a UVMap; the planar layer was UVMap.001 and the material read the old one | Overwrite the first UVMap, and connect a UV Map node to the Image Texture Vector |
| The tear body sits inside the face and only the cap shows | sign of the Y offset: surface minus off with a positive off pushes it in front | Use surface plus off; positive = inside; the top ring must be fully inside |
| A bright ring or spike at the tear top | the top cap/taper is outside the face | Keep the top ring wide and fully inside; no taper to a point; the flat cap is edge-on/hidden |
| 24k-quad face is overkill | level 6 sphere | Level 5 (6.1k quads) is smooth at 1024 and gives a readable wireframe |
| The GLB loses the texture | the image was not packed, or the UV node was not linked | Pack the image; link UV Map -> Image Texture Vector; verify with an import |

## What still does not match Apple

The features are painted flat: there is no eyelid crease, no raised brow, no sculpted transition. The tears are simple capsules. The next level is a Blender sculpt/retopo pass: Voxel Remesh the clean blockout at a fine size, sculpt the transitions, and retopologise; or use curves with a taper and Shrinkwrap for the raised features. Keep this pipeline as the blockout and the clean base; do not pretend the painted version is a pixel copy.
