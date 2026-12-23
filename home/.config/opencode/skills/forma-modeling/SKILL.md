---
name: forma-modeling
description: Build readable, good-looking 3D models in Forma and finish them in Blender/Cycles — stylized characters, emoji, props, scenes, and renders. Covers proportion maps from a reference, primary/secondary/tertiary form, sheet/loft/tube/sweep/cut selection, the fixed studio light, strict watertight checks, GLB export, a clean quad-sphere Blender mesh with a spherical face texture, and a PBR beauty pass. Use whenever the user asks for a 3D model, emoji, character, prop, 3D scene, 3D render, or asks to improve a Forma model — even if they do not name Forma. Triggers include "сделай 3д модель", "3D-модель", "эмодзи", "отрендери", "смоделируй".
---

# Forma Modeling

Forma is a headless geometry engine with a deliberately simple preview renderer. That is the central constraint: it builds and checks a model in milliseconds, but it is not a beauty renderer. The preview is Lambert shading with a fixed camera-relative key, fill and rim; "metallic", "roughness", "transmission" and textures do not change it. Model for the read, verify in the preview, then export the GLB when a final PBR render is needed.

## Two tracks

1. **Forma track — geometry and readability.** Fast blockout, proportion checks, watertight validation, front/iso previews. Use this for every iteration. It answers: is the silhouette right, are the features in the right place?
2. **Blender track — clean mesh and beauty.** Rebuild the final asset in Blender: a quad sphere face, a spherical equirectangular face texture for the brows/eyes, a rounded-cube boolean mouth, capsule tears, a beveled tooth; then a Cycles light/material pass. It answers: is the mesh clean, and does the iso hold?

The Blender track is not optional when the brief says "clean mesh", "3D asset", "like Apple", "glossy" or "product render". It is optional for a CAD/blockout deliverable. The Forma preview cannot produce gloss, and a planar decal cannot survive an iso view.

## The loop

1. **Pin the deliverable.** Still or GLB, front or iso, target size. A 1024 front still is the default for an emoji or character; an iso view proves it is 3D.
2. **Measure the reference.** Run scripts/proportion_map.py and write the normalised landmarks down. Do not eyeball feature lines: a 0.2 R error is the difference between a generic face and the reference.
3. **Block out first.** One eval with the primary mass and feature placement. Render front at 512. If the expression does not read at 256 px, detail will not save it.
4. **Add secondary forms.** Brows, eyes, mouth, teeth, tears. Pick the technique from the table below; render again.
5. **Colour for value contrast.** Base colours, not material knobs. The preview ignores gloss, so a highlight has to come from the light or from exported PBR, not from roughness 0.1.
6. **Verify.** Front and iso, strict invariants, 256 px squint, no floaters, landmarks against the map.
7. **Export.** Pass --scene (CLI) or scene: true (MCP); otherwise only the last part exports.

## Technique selection

| Need | Use | Why and trap |
|---|---|---|
| Big rounded mass (face, head, body) | sphere(r), or loft of circles | A sphere is the cleanest. box / bevel(all) clamps and falls back to a chamfer; subsurf on a cube produces a faceted ball, not a squircle. For the clean Blender face, use cube → Subdivision Surface 5 → Cast to Sphere. |
| Raised dark ink (brow) | symmetric sheet([edgeA, edgeB], t=…) band | Forma blockout only. Smooth and cheap; good for the front read. For the final mesh, paint the brow into the spherical face texture (see Clean mesh), so there are no floating cards. |
| Closed eye | asymmetric half-moon sheet: flat-ish bottom edge, arched top edge | Forma blockout only. A symmetric band reads as a second eyebrow; the half-moon reads as a closed eye. For the final, paint the half-moon into the spherical texture. |
| Smooth flat stream (tear, stripe) | loft with elliptical sections | No rim, smooth silhouette, follows the face. Best result for tears; sections must be ordered by Z. In Blender, a 16-sided capsule loft with the top ring fully inside the face is cleaner and hides the cap. |
| Round rail (handle, pipe) | tube(points, r=…) | Miter joints fail when the radius approaches the shortest segment. Use fewer points, a smaller radius, or sphere caps. |
| Tapered stroke | sweep(profile2d, path3d, scale_end=…) | Profile orientation is easy to get wrong (twist). Test one view before committing; a two-sided taper needs two sweeps meeting at the centre. |
| Cavity (mouth, socket) | cut with mat on the cutter; rounded-rectangle cutter via extrude2d(superellipse) + rot(90,0,0) | Cut faces inherit the cutter's material — no yellow rim. A superellipse (exponent ~0.65) gives an Apple-like rounded rectangle; a sphere gives an oval. Keep the cavity shallow (0.2–0.3 R) and lift it with a little emission in Blender so it is not black. In Blender, use a rounded-cube Boolean DIFFERENCE with material transfer and a 0.003 rim bevel. |
| Tooth / rounded slab | sphere scaled, or loft | A flattened sphere reads as a tooth. Avoid a thin bevel; it clamps. In Blender, a beveled cube 0.28 × 0.07 × 0.055 at the top of the mouth is the clean version. |
| Highlight | Cycles area lights, not geometry | The Forma key is a useful guide, but a hard pale patch reads as a sticker. In Blender a large key area light plus a coat layer gives the soft Apple highlight. |
| Hard surface | bevel before shell, overlap joins | bevel segs are only supported 1..8 and only on prism/rim edges; all may fall back to 1 segment. Overlap mating parts by 0.02 rather than kissing. |

## Clean mesh (Blender)

> **2026-12-10:** the painted-feature version below was rejected by the user as
> "flat". It is still the correct base mesh and UV pipeline, but treat the painted
> brows/eyes as a fallback: model volume (convex brow and lid, separate lashes,
> open mouth cavity with tongue, teardrop lobes) wherever the quad budget allows.
> The user's bar is 3D form, not decals on a sphere.

A clean final asset is not a pile of cards on a sphere. This is the tested pipeline for a stylized emoji; adapt the shapes for characters and props.

1. **Face.** Cube → Subdivision Surface level 5 → Cast to Sphere → scale (1, 0.95, 1). This is 6,141 quads; it is watertight and has no poles.
2. **Brows and eyes: paint, do not model.** Generate a front-planar 2048 texture with scripts/make_face_texture.py, remap it to an equirectangular spherical texture with scripts/make_spherical_texture.py, and UV the face with u = atan2(x, −y)/(2π) + 0.5, v = asin(z)/π + 0.5. The ink sits on the surface and survives the iso. A planar UV is a decal and smears at the sides.
3. **Mouth.** Rounded-cube cutter (0.56 × 0.50 × 0.48, bevel 0.09, 6 segments) at (0, −0.98, −0.46); Boolean DIFFERENCE with material transfer; 0.003 rim bevel. The cutter carries the dark mouth material.
4. **Tears.** A 16-sided capsule loft. The top ring is fully inside the face (Y offset +0.05), so the cap is hidden and the tear emerges from the eye; the bottom is a hemisphere. Mild taper: 0.065 wide at the top, 0.09 at the bottom. Glossy blue, coat 0.30, roughness 0.08.
5. **Tooth.** Beveled cube 0.28 × 0.07 × 0.055 at (0, −0.905, −0.255), cream.
6. **Materials and lights.** Face texture roughness 0.30, coat 0.25; key area 650 W size 6 upper-left, fill 300 W, rim 500 W; Standard view transform. The build script sets all of this.
7. **Prove the mesh.** Render front, iso and wireframe; audit 0 non-manifold and 0 boundary. The tested face is 6,206 verts / 6,168 faces / 6,141 quads / 21 n-gons / 6 tris.

Scripts:

~~~
python3 scripts/make_face_texture.py /tmp/face-paint.png
python3 scripts/make_spherical_texture.py /tmp/face-paint.png /tmp/face-paint-spherical.png
/home/suwkie/.raea/tools/blender/blender -b -P scripts/build_emoji_blender.py -- /tmp/face-paint-spherical.png /tmp/crying-front.png /tmp/crying.blend /tmp/crying.glb /tmp/crying-iso.png /tmp/crying-mesh.png
~~~

The GLB embeds the 2048 spherical texture and the mouth/tear/tooth materials. The wireframe is the proof that the topology is a quad grid, not a triangle soup.

## Art direction that survives the preview

- **Silhouette before detail.** Around 70% of the read comes from the silhouette; detail is the remaining 30%. In a 256 px render the primary forms must already carry the expression.
- **Primary → secondary → tertiary.** Face mass first, then eye/brow/mouth volumes, then glints and small marks. Tertiary detail cannot fix a wrong secondary form.
- **Emoji proportions are not human proportions.** Apple's crying face has a large forehead and low features: brows around z = +0.27 R, eyes +0.13 R, mouth centre −0.46 R, tears from +0.10 R to −0.84 R. Moving the first version down by 0.2–0.3 R was the single biggest improvement.
- **Eye height changes age.** Higher eyes read older; bigger eyes read younger and more exaggerated. Pick one and commit.
- **Exaggerate and simplify.** Big mouth, thick tears, strong brows; remove pores, wrinkles and tiny marks. Test at 32–48 px, the size an emoji is actually seen.
- **Palette.** Warm yellow face (1.0, 0.78, 0.08), dark-brown ink (0.32, 0.17, 0.09), saturated cyan tears (0.30, 0.68, 1.0), brown mouth (0.30, 0.14, 0.06), cream tooth (0.95, 0.92, 0.82). Avoid pure black and pure white; they kill the soft look.
- **Respect the fixed light.** The preview key comes from the upper-left. Put the important volumes there and let the lower-right fall off. Do not fight it with a second fake light.
- **Multi-view honesty.** A planar texture is a decal: it looks right only from the front and stretches at the sides. For an asset that will be seen in 3D, use a spherical equirectangular map or surface-conforming geometry. The iso is the test.
- **The mesh is part of the look.** A sphere with eight floating cards is a blockout, not a final asset. One quad-sphere face with painted features and clean separate tears/teeth reads better and exports better.
- **Do not chase gloss in the preview.** "metallic" and "roughness" are exported to glTF but ignored by the PNG renderer. If the brief needs Apple-grade specular, soft shadows or textures, use the Blender track.
- **Ink is not chocolate.** Dark features should be dark brown and fairly matte. A strong bevel plus a glossy coat makes brows look like chocolate bars; use a small bevel (0.002–0.004) and roughness 0.5–0.6.
- **A glint sheet is a trap.** A separate emissive strip on a tear covers the tear and turns it white. Prefer a glossy tear material and a large key light; add a very thin non-emissive stripe only if it reads at 256 px.

## Beauty pass (Blender/Cycles)

Blender 5.2.5 LTS is installed by raea at ~/.raea/tools/blender/blender. There are two scripts: scripts/build_emoji_blender.py for the clean build above (it includes the camera, lights and materials), and scripts/render_glb.py for an imported GLB that still needs a surface pass. A minimal run for the GLB path:

~~~
/home/suwkie/.raea/tools/blender/blender -b -P scripts/render_glb.py -- model.glb out.png out.blend 1024 64
~~~

What the script does, and why:

- Imports the GLB and shades every mesh smooth; adds Subdivision Surface level 2 to the head and level 1 to tears and teeth; adds a small Bevel (0.002–0.004, 2–3 segments) to ink cards.
- Sets Principled materials by name: face is saturated yellow with roughness ~0.26, a little subsurface and coat; ink is dark brown and matte; tears are blue with low roughness, transmission ~0.1 and coat; mouth is warm brown with emission ~0.3 so the cavity is readable; tooth is cream.
- Camera: orthographic, at (0, −6, 0), rotation X 90°, ortho scale ~2.2. Forma's front is −Y; this camera looks straight at it.
- Lights: key area at upper-left (size 4, ~900 W), neutral fill lower-right (~240 W), rim behind (~650 W). World warm grey, strength ~0.2.
- Cycles CPU, 64 samples, denoise, transparent film, Standard view transform. Standard keeps the saturated Apple yellow; AgX/Filmic washes it toward beige.
- Saves the .blend next to the PNG so the person can relight or re-render.

Forma and Blender are a deliberate split: Forma is the fast, exact blockout and the watertight source of truth; Blender is the clean mesh and the surface/lighting stage. Do not try to make Forma emit a beauty render it was not built for. The clean build does not need another Subdivision Surface on the 6.1k face; the imported-GLB script may add one, so keep it away from the already-dense clean mesh.

## Verification

~~~
forma eval --scene --strict --out model.glb --render front.png --view front --size 1024 model.forma
forma render --scene --view iso --size 1024 --out iso.png model.forma
forma inspect --json model.glb
~~~

- Every part must report WT=ok NM=0 B=0.
- Look at front and iso. A model that only works from the front is a bas-relief, not a 3D model.
- Squint or downscale to 256 px: the expression must survive.
- Compare landmark positions with the map, not with memory.
- Check for floaters and interpenetration in the iso view; clearance(a, b) gives the exact gap.
- --scene or scene: true is mandatory for multi-part renders and exports.

## Quality gate

Before calling a model finished, check all of these. If any fails, the missing level is geometry, not another material tweak.

- 256 px read: the expression is obvious without the caption.
- Landmarks within about 0.05 R of the reference map; the whole face re-checked after any move.
- Front and iso both intentional; no floaters, no accidental spikes, no coplanar shading artifacts.
- Features do not look pasted on. If they do, use the clean Blender build (quad sphere + spherical texture), not a bigger bevel.
- Material read: face glossy with a soft highlight, ink dark and matte, tears glossy blue, mouth brown and readable, tooth cream.
- Mesh audit: 0 non-manifold, 0 boundary; the face is one shell; quads dominate; the wireframe is readable.
- The GLB round-trips: import it and check the texture, UVs and materials; the spherical texture is embedded.
- The iso holds: the features are on the surface, not a planar decal.
- Every part WT=ok NM=0 B=0; the GLB opens and matches the preview.

## Worked example

assets/crying_emoji.py generates the Forma blockout (v55: symmetric brow cards, half-moon eyes, superellipse mouth, thick loft tears). The final clean asset is built by scripts/build_emoji_blender.py from the spherical texture: 6,206 verts / 6,168 faces / 6,141 quads / 0 non-manifold / 0 boundary. references/art-direction.md has the proportion map and the style rules; references/forma-cookbook.md has copy-paste code for the clean face, spherical UV, capsules, bands, lofts, cavities and error fixes; references/beauty-render.md covers both Blender passes; references/research.md records the sources and all experiments, including the clean-mesh round.
