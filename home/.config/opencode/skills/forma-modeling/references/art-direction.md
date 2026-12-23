# Art direction for stylized 3D and emoji

This reference explains why the modelling choices in SKILL.md look the way they do. It is deliberately about the read, not about polygon count: Forma's preview is a fast readability render, and a model that fails the read will not be rescued by detail.

## 1. Form hierarchy

Every stylized model is built in three layers:

1. **Primary forms** — the big masses: head, body, hair silhouette, the overall shape. They carry most of the read.
2. **Secondary forms** — the features that make the character: eye sockets, brows, mouth cavity, cheeks, ears. They sit on the primary forms and must be visible in silhouette or value.
3. **Tertiary detail** — glints, freckles, small seams, surface marks. They add interest but should not change the read.

Add them in that order. The common failure is to start with tertiary detail on a weak primary form: it looks busy and still reads wrong. The Rocketbrush shape-language guide puts roughly 70% of design impact on the silhouette and 30% on details; that is a useful budget.

## 2. Silhouette and readability

- Block out with broad shapes first, zoomed out. The 80.lv interview with Tommy Gunardi Teguh describes exactly this: stay zoomed out, lock the silhouette, then close in on details.
- Detail everywhere is the same as no detail. Put the busiest areas where you want attention and leave visual rest areas.
- Test at the real display size. An emoji is seen at 32–48 px; a character is often seen at 100–300 px in game. If the expression disappears at 256 px, the secondary forms are too weak or too small.
- Edit the whole row at once: if one eye is 10% too small, both eyes and the spacing need to be re-checked. Asymmetry should be a decision, not drift.

## 3. Emoji proportions: the crying face

Measured from Apple's 160 × 160 "loudly crying face" artwork (em-content.zobj.net, accessed 2026-12-07), normalised to a face radius R = 1 with the centre at (0, 0):

| Landmark | Position / size |
|---|---|
| Face | circle of radius 1; front is −Y in Forma |
| Brow band (left) | arc from outer (−0.60, +0.32) to inner (−0.13, +0.22), arch top ≈ +0.33; width ≈ 0.09; mirror for the right |
| Eye band (left) | arc from outer (−0.56, +0.14) to inner (−0.12, +0.12), arch top ≈ +0.20; width ≈ 0.11 |
| Tears | x ≈ ±0.45; width ≈ 0.24; z from +0.10 to −0.84 |
| Mouth | centre z ≈ −0.46; opening ≈ 0.60 wide × 0.52 tall |
| Mouth cavity | shallow cut, depth ≈ 0.2–0.3 R; cutter material is the cavity colour |
| Tooth | centre z ≈ −0.32; ≈ 0.36 wide × 0.12 tall; sits at the top of the mouth |
| Highlight | broad upper-left; let the built-in key produce it, do not add a hard patch |

The v55 build uses brow centre +0.31 and eye centre +0.02: the eye is a half-moon whose top edge reaches +0.19, so the visible eye line sits near +0.10. The map gives the target relations; primitive shapes need a little room to read. Do not move a feature by more than 0.05 R without re-checking the whole face.

The important relations, more than the exact numbers:

- The forehead is large; the features sit in the lower half. My first version put the brows at +0.43 R, the eyes at +0.25 R and the mouth at −0.24 R; the face read as a generic ball with a tiny chin. Moving the features down by 0.2–0.3 R made it read as the reference.
- The mouth is low and wide, not a small central dot.
- The tears run from the eye line to the chin; they are long streams, not short drops.
- The tooth is a small cream shape at the top of the mouth, not a full row of teeth.
- Eye height changes age: higher eyes read older; larger eyes read younger and more exaggerated. Choose the age and commit.

## 4. Stylization rules

- **Exaggerate the signal, simplify the noise.** Big eyes, big mouth, thick tears, strong brows. Remove pores, wrinkles, tiny bolts and texture noise.
- **Rounded shapes read friendly; sharp shapes read dangerous.** An emoji face is mostly circles and soft arcs. Keep the silhouette convex and avoid accidental spikes from Boolean failures.
- **Use value contrast, not many hues.** The crying face is essentially four values: yellow face, dark-brown ink, mid-blue tears, cream tooth. A limited palette is more readable at 32 px.
- **No pure black or pure white.** Dark brown and cream sit better on a warm face and survive the fixed light.
- **No thin outlines.** The Forma preview draws feature edges above 22°; a thin sheet will get a dark border. That is useful for dark ink and harmful for a light decal. Choose a loft or sweep when you need a smooth, borderless form.
- **The eye is not a second brow.** A symmetric arched band reads as an eyebrow no matter how thick it is. Build the eye as a half-moon: a flatter bottom edge, a higher arched top edge, tapered ends. This was the single biggest readability fix in the second round.
- **Light from the upper-left.** Forma's key is camera-relative and upper-left; the fill is lower-right and soft. Put the important form under the key and let the other side fall off. A hard pale highlight patch looks like a sticker because it has no soft falloff; the built-in gradient is usually enough.

## 5. What the preview can and cannot do

Forma's PNG renderer is a software studio preview:

- Lambert shading with a fixed key, hemisphere fill and rim; SSAO and silhouette darkening.
- Base colour and emissive affect the image; metallic, roughness, transmission, IOR and textures are exported to glTF but do not affect the preview.
- Feature edges above 22° are drawn dark; that is why sheet rims look outlined.
- No specular highlight, no soft shadows, no reflections, no textures, no transparency sorting beyond a simple back-to-front pass.

Use the preview to judge geometry, proportion, silhouette, value grouping and floating parts. If the brief needs Apple-grade gloss, soft shadows, subsurface or textures, export the GLB and finish in Blender or raea; do not spend turns tuning roughness that the preview ignores.

The working beauty recipe is in references/beauty-render.md: Blender/Cycles, Standard view transform, a large key area light upper-left, a coat layer on the face, dark matte ink, and a glossy tear. The first Blender test with AgX turned the yellow face beige; Standard is part of the look.

## 6. Checklist

- [ ] Primary mass reads at 256 px.
- [ ] Feature landmarks match the reference map, not memory.
- [ ] Front and iso both look intentional.
- [ ] Palette has 3–5 values and no pure black/white.
- [ ] Dark features are raised; light features are smooth lofts, not outlined sheets.
- [ ] No floating parts, no accidental spikes, no coplanar shading artifacts.
- [ ] Every part is watertight: WT=ok, NM=0, B=0.
- [ ] The final deliverable is exported with --scene and inspected as a GLB.

## Sources

- Apple "loudly crying face" artwork, em-content.zobj.net/source/apple/391/loudly-crying-face_1f62d.png, accessed 2026-12-07.
- Rocketbrush Studio, "Shape Language in Game Character Design", https://rocketbrush.com/blog/shape-language-in-game-character-design-how-to-make-characters-readable-and-consistent, accessed 2026-12-07.
- 80.lv, "Character Design: Shape Language and Readability" (Tommy Gunardi Teguh), 26 April 2018, https://80.lv/articles/character-design-shape-language-and-readability.
- MakeEmoji, "Emoji Design — Color Limits & Anti-Alias Tips", https://makeemoji.com/emoji-design, accessed 2026-12-07.
- Forma repo, SKILL.md and AGENTS.md, v0.4.6, commit d82787f, 2026-12-07; renderer source crates/forma-core/src/render.rs.
