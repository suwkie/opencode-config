# Research: better 3D modelling with Forma

Frame: what makes a Forma model read well, and which techniques actually survive the engine's preview renderer? Axes were silhouette/readability, proportion fidelity, feature technique, material/light behaviour, and iteration cost. Subjects: Forma 0.4.6 (pre-rename commit d82787f, 2026-12-07), Apple's crying-face emoji as the reference, and general stylized-character practice. The output is the forma-modeling skill.

## Sources

| Source | Date / access | Claim used |
|---|---|---|
| Forma repo SKILL.md, AGENTS.md, docs/reference/language-and-formats.md | v0.4.6, 2026-12-07 | Language, primitives, scene export, strict checks |
| crates/forma-core/src/render.rs | 2026-12-07 | Preview is Lambert with fixed key/fill/rim; base colour and emissive only; feature edges above 22°; SSAO; no textures |
| forma spec, spec --topic curves | 2026-12-07 | sheet, loft, sweep, tube, bezier/nurbs signatures |
| Apple "loudly crying face" artwork, em-content.zobj.net/source/apple/391/loudly-crying-face_1f62d.png | accessed 2026-12-07 | Reference proportions and palette |
| Rocketbrush, "Shape Language in Game Character Design" | accessed 2026-12-07 | About 70% of impact from silhouette; blockout before detail; shapes communicate before materials |
| 80.lv, "Character Design: Shape Language and Readability" (Tommy Gunardi Teguh) | 2018-04-26 | Block in broad shapes zoomed out; details only where attention is wanted; eye height changes age; too much detail reads as noise |
| MakeEmoji, "Emoji Design — Color Limits & Anti-Alias Tips" | accessed 2026-12-07 | Simple bold shapes, high contrast, no fine detail at 32–48 px; test at actual size |
| 3dmodelingservice.com, "Stylized 3D Art and Modeling" | 2026-08-29 | Stylization is a written set of rules for shape, colour and detail, not a less-realistic model |
| am-i-industry-ready.art, "Form development (primary → secondary → tertiary detail)" | accessed 2026-12-07 | Primary and secondary forms must carry the design at small sizes; tertiary detail comes last |

## Experiments

| # | Experiment | Result | Decision |
|---|---|---|---|
| 1 | Eyeballed feature placement on a sphere | Brows +0.43 R, eyes +0.25 R, mouth −0.24 R; read as a generic ball with a long chin | Measure the reference; move features down |
| 2 | Brow as 21 overlapping spheres (bead union) | Watertight but visibly lumpy; smooth shading did not hide the beads | Rejected |
| 3 | tube with r=0.045 on a 0.01–0.03 segment arc | "segment ... too short for the miter joints" | Use fewer points/smaller r, or a sheet/loft |
| 4 | sheet band, constant width, t=0.03 | Smooth strip, clean silhouette, but a crisp dark rim | Good for dark ink; not for light decals |
| 5 | tapered sheet, end width 0.022, t=0.03 | "self-intersecting surface on result" | End width must exceed thickness; taper floor 0.45 or t 0.02 |
| 6 | sweep from centre to each end, circular profile | Bat-wing shape; profile orientation/twist was wrong | Not for facial ink; test sweep orientation first |
| 7 | cut with a dark material on the cutter | Cavity faces inherited the dark material; no yellow lining, no extra part | Core technique for mouths and sockets |
| 8 | box | bevel(all, 0.55, segs=10) | Clamped to 8 and fell back to a 1-segment chamfer (octagon) | Not a rounded cube |
| 9 | box | subsurf(2) | Faceted ball with a stray seam | Not a squircle; keep sphere or loft |
| 10 | loft with elliptical sections for a tear | Smooth flat stream, no rim, follows the face | Best tear technique |
| 11 | sweep with an elliptical profile and twist=90 | Narrow strip; orientation not reliable | Loft wins for vertical streams |
| 12 | flattened sphere as a forehead highlight | Hard-edged pale patch; reads as a sticker | Rejected; let the built-in key do it |
| 13 | Renderer source audit | metallic/roughness/transmission ignored by the PNG; fixed upper-left key; dark feature edges above 22° | Stop tuning PBR for the preview; export for beauty |
| 14 | Proportion map from the reference (colour masks + ASCII) | Revealed mouth centre −0.46 R, eyes +0.13 R, tears to −0.84 R | Moved every feature down; biggest single improvement |

## Findings that changed the model

1. **Proportion beats detail.** The first model's features were 0.2–0.3 R too high. Once the mouth moved from −0.24 R to −0.46 R and the tears ran to −0.84 R, the face read as the reference even before the mouth cavity was fixed.
2. **The cutter's material is the cavity's material.** A cut with a dark-material cutter gives a dark mouth interior in one operation; a separate lining part is unnecessary. Keep the cavity shallow so the fixed light can still shade it.
3. **Technique follows the form.** Dark raised ink wants a sheet band (outline is fine). A light smooth stream wants a loft (no outline). A round rail wants a tube (with sphere caps). A tapered rail wants a sweep, but only after checking profile orientation.
4. **The preview is a readability render, not a beauty render.** It is excellent at catching wrong proportions, floaters, intersections and silhouette failures in milliseconds. It cannot produce Apple-grade gloss, soft shadows or textures; that is a GLB-to-Blender/raea job.
5. **Silhouette and small-size tests are non-negotiable.** The 70/30 silhouette/detail rule and the 32–48 px emoji test predicted which versions would read. A version that only works at 1024 px is not finished.

## What remains unverified

- The proportion map is measured from a 160 px raster, not from Apple's source model; the values are approximate, and the relations matter more than the exact decimals.
- The fixed-light direction is camera-relative; the upper-left statement is verified for the front view used here, not for every camera.
- The GLB was inspected with Forma's own inspect and file, not opened in Blender or another PBR renderer. Material appearance in an external renderer is untested.
- The skill's workflow was exercised on one subject (the crying emoji). Character and prop transfer is reasoned from the same form hierarchy, not measured across a benchmark.
- Bevel/subsurf limitations were tested on a cube and a sheet; other topologies may behave differently.

## Second round: Blender beauty pass

The first skill stopped at Forma's preview and admitted it could not do gloss. The user's feedback ("still bad") was correct: a flat Lambert preview cannot produce an Apple-style emoji, and the geometry itself was too primitive. This round added a real PBR stage and reworked the feature shapes.

Blender 5.2.5 LTS was installed with raea setup blender --download (binary at ~/.raea/tools/blender/blender, 2026-12-07). Headless Cycles CPU renders 512×512 at 32 samples in about 7 s for this scene; 1024×1024 at 64 samples is the final setting. The reusable script is scripts/render_glb.py.

| # | Experiment | Result | Decision |
|---|---|---|---|
| 15 | First Blender render with default AgX view transform | Yellow face turned beige, blue tears desaturated | Use Standard view transform |
| 16 | Bevel 0.009 + glossy coat on ink cards | Brows looked like chocolate bars | Bevel 0.002–0.004, roughness 0.6, no coat |
| 17 | Emissive glint loft on the tears | The white glint covered the tear; the tear read white | Remove the glint; rely on the tear's specular |
| 18 | Symmetric arched eye band | Read as a second pair of eyebrows, even when thicker | Asymmetric half-moon: flat bottom edge, arched top edge |
| 19 | Sphere cut for the mouth | Oval hole, too round | Rounded-rectangle superellipse cutter |
| 20 | Superellipse exponent 0.5 / 0.65 / 1.0 | 0.5 is a box; 1.0 is an ellipse; 0.65 is the closest rounded rectangle | Use 0.65 |
| 21 | Deep dark mouth cavity | Black hole under the fixed light | Shallow cut + emission 0.35 in Blender |
| 22 | Thin tear (0.028 in Y) | Reads as blue paper | Thick tear (0.048) + Subdivision Surface 1 + coat |
| 23 | Flat tear with a light edge | Paper strip | Glossy rounded tear catches a soft specular |
| 24 | Subdivision Surface on the head | Smoother highlight, poles hidden | Level 2 on the head, level 1 on tears/teeth |
| 25 | Box / subsurf / bevel for a squircle face | Forma bevel clamps to a chamfer; subsurf gives a faceted ball | Keep the sphere; a true squircle needs Blender sculpting/topology |
| 26 | Blender camera at (0, −6, 0), rotation X 90°, ortho 2.18 | Front view correct after glTF import | Use this camera for Forma's −Y front |
| 27 | Final 1024×1024 Cycles render | Glossy, readable emoji; still a procedural approximation | Use as the beauty track; stop pretending Forma can do it |

Findings that changed the skill:

1. **Two tracks are mandatory.** Forma's preview is the blockout and the source of truth for proportions/watertightness; Blender/Cycles is the surface and light. Trying to fake gloss with roughness or a pale patch in Forma is wasted effort.
2. **A real render exposes weak geometry.** The Blender pass made the flat cards look like stickers and the tubes like sausages. The eye half-moon and the rounded-rectangle mouth are geometry fixes, not material fixes.
3. **The remaining gap is sculpting.** Apple's emoji have sculpted transitions, eyelid creases, a squircle skull and a designed lip. The primitive pipeline can get a readable, glossy emoji, but not a pixel-faithful Apple asset. The next step is Blender Voxel Remesh + sculpting, or curves with tapers and Shrinkwrap.
4. **Standard beats AgX for the flat glossy look.** The saturated Apple palette survives; AgX turns the face beige.
5. **The ceiling should be stated.** The skill now says exactly what it can and cannot do: fast, reproducible, readable emoji/character blockouts and a good PBR pass, not Pixar-grade sculpting.

## Additional sources for the second round

- Blender 5.2.5 LTS, blender.org, installed 2026-12-07; headless Cycles CPU used for all renders.
- Blender manual, "Glossy BSDF" and "Toon BSDF", https://docs.blender.org/manual/en/latest/render/shader_nodes/shader/glossy.html, accessed 2026-12-07 (material/reflection background).
- "Master Stylized Emojis in Blender" tutorial, https://www.youtube.com/watch?v=rWKBDunCWbU, accessed via search 2026-12-07 (a pointer to the model/shade/light workflow; not used as a measured source).
- 80.lv, "Character Design: Shape Language and Readability", 2018-04-26, and Rocketbrush shape-language guide, accessed 2026-12-07 (silhouette and detail hierarchy).
- MakeEmoji, "Emoji Design", accessed 2026-12-07 (small-size readability).

## Updated limits

- The Blender render was tested on CPU only, not on the RTX 5060 Ti via OptiX; a GPU render should be faster but is unverified.
- The Blender script's material overrides and bevel/subsurf rules are tuned for this emoji. Other models may need different material names, camera framing or modifier thresholds.
- The sculpting/remesh path is proposed from the observed gap, not implemented or measured in this round.
- The GLB remains a scene of separate parts; no merged mesh or retopology.

## Clean-mesh round (Blender)

The user rejected the first clean attempt ("very crooked and the mesh is shit"). The experiments below led to the final quad-sphere pipeline.

| # | Experiment | Result | Decision |
|---|---|---|---|
| 28 | Voxel remesh the 8-part GLB at 0.006 | 590k faces, stair-step highlights | Not a cleanup tool at this size |
| 29 | Voxel remesh at 0.008 + decimate 22k | melted surface, 3 non-manifold / 2 boundary | Rejected |
| 30 | Boolean union of the cards + Subdivision | manifold but melted/artifacts | Do not union painted cards |
| 31 | Bezier curves with elliptical bevel/taper for brows/eyes | sausages/leaves, wrong profile orientation | Curves for tears/rails, not flat brows |
| 32 | Vertex-colour paint at 24k and 98k | crisp shape but jagged edges | Use a texture |
| 33 | Planar UV texture on the quad sphere | front good, iso smear | Decal, not a 3D texture |
| 34 | Spherical equirectangular UV/texture | iso holds, features on the surface | Use this |
| 35 | Tear Y offset sign error | body inside, cap outside, bright ring | surface + off; positive = inside |
| 36 | Capsule tear with the top fully inside | clean emergence, hidden cap | Use this |
| 37 | Level 6 vs level 5 face | 24.5k vs 6.1k quads; both smooth | Level 5; the wireframe is readable |
| 38 | GLB round-trip | 12,408 tris, 1 UV layer, 2048 texture packed | The GLB is usable |

Findings:

1. **A clean mesh is a different deliverable from a blockout.** Forma is good for the proportions; the final asset is a quad sphere with surface-conforming colour and clean separate props.
2. **A planar texture is a decal.** It works only from the front; the spherical map is the multi-view fix.
3. **Painted features are flat.** The mesh is clean, but the eyebrows/eyes have no relief. The next level is sculpting/retopo; do not call the painted version a pixel copy.
4. **The audit is the proof.** 0 non-manifold, 0 boundary, 6,141 quads; the wireframe is part of the deliverable.

Commands: scripts/make_face_texture.py, scripts/make_spherical_texture.py, scripts/build_emoji_blender.py. The final project files are crying-clean.blend, crying-clean.glb, crying-clean-front.png, crying-clean-iso.png, crying-clean-mesh.png.

Limits: CPU Cycles; the painted features are flat; the tears are capsules; the GLB was verified by a Blender import, not a third-party viewer.
