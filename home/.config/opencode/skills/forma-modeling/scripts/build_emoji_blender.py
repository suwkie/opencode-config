"""Build the clean crying-emoji mesh in Blender.

Run:
    python3 make_face_texture.py /tmp/face-paint.png
    python3 make_spherical_texture.py /tmp/face-paint.png /tmp/face-paint-spherical.png
    /home/suwkie/.raea/tools/blender/blender -b -P build_emoji_blender.py --         /tmp/face-paint-spherical.png /tmp/crying-front.png /tmp/crying.blend /tmp/crying.glb         /tmp/crying-iso.png /tmp/crying-mesh.png

The face is a quad sphere (level 5, 6.1k quads). Brows and eyes are painted into a
spherical equirectangular texture, so the iso holds. The mouth is a rounded-cube
boolean; the tears are capsule lofts whose tops are fully inside the face; the tooth
is a beveled cube. The mesh audit prints to stdout: expect 0 non-manifold and
0 boundary on the face, ~6.1k quads. Outputs: front, iso and wire PNG, .blend, .glb.
"""
import bpy, bmesh, math, sys
from mathutils import Vector

HALF = 2.18 / 2.0

def clear():
    bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete(use_global=False)

def principled(name, color, rough=0.5, coat=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = (*color, 1.0)
    b.inputs["Roughness"].default_value = rough
    if coat and "Coat Weight" in b.inputs:
        b.inputs["Coat Weight"].default_value = coat
        b.inputs["Coat Roughness"].default_value = 0.08
    return m

def textured(name, image_path, rough=0.30, coat=0.25):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; b = nt.nodes.get("Principled BSDF")
    img = bpy.data.images.load(image_path); img.pack()
    tex = nt.nodes.new("ShaderNodeTexImage"); tex.image = img; tex.interpolation = 'Linear'
    uvnode = nt.nodes.new("ShaderNodeUVMap"); uvnode.uv_map = "UVMap"
    nt.links.new(uvnode.outputs["UV"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = rough
    if coat and "Coat Weight" in b.inputs:
        b.inputs["Coat Weight"].default_value = coat
        b.inputs["Coat Roughness"].default_value = 0.08
    return m

def quad_sphere(levels=6):
    bpy.ops.mesh.primitive_cube_add(size=2); o = bpy.context.active_object
    s = o.modifiers.new("s", 'SUBSURF'); s.levels = levels; bpy.ops.object.modifier_apply(modifier=s.name)
    c = o.modifiers.new("c", 'CAST'); c.cast_type = 'SPHERE'; c.factor = 1.0; bpy.ops.object.modifier_apply(modifier=c.name)
    o.scale = (1.0, 0.95, 1.0); bpy.ops.object.transform_apply(scale=True)
    bpy.ops.object.shade_smooth(); return o

def spherical_uv(face):
    me = face.data
    uv = me.uv_layers.get("UVMap") or me.uv_layers.new(name="UVMap")
    for poly in me.polygons:
        for li in poly.loop_indices:
            vi = me.loops[li].vertex_index
            x, y, z = me.vertices[vi].co
            if abs(z) > 0.999:
                u = 0.5
            else:
                u = math.atan2(x, -y) / (2.0 * math.pi) + 0.5
            v = math.asin(max(-1.0, min(1.0, z))) / math.pi + 0.5
            uv.data[li].uv = (u, v)

def make_tear(side):
    zs = []
    for i in range(12):
        z = 0.06 - 0.86 * i / 11
        zs.append((z, 1.0))
    for i in range(5):
        z = -0.80 - 0.01 * i
        f = 0.05 + 0.95 * math.cos(math.pi/2 * (z + 0.80) / 0.04)
        zs.append((z, f))
    verts = []; faces = []; rings = []
    for z, f in zs:
        rx = (0.065 + 0.025 * (1.0 - (z + 0.80) / 0.86)) * f
        ry = 0.040 * f
        cx = side * 0.45
        off = -0.02 + 0.07 * max(0.0, min(1.0, (z + 0.02) / 0.06))
        cy = -math.sqrt(max(0.0, 1 - cx*cx - z*z)) + off
        ring = []
        for i in range(16):
            th = 2 * math.pi * i / 16
            ring.append(len(verts)); verts.append((cx + rx*math.cos(th), cy + ry*math.sin(th), z))
        rings.append(ring)
    for k in range(len(rings) - 1):
        a, b = rings[k], rings[k+1]
        for i in range(16):
            j = (i + 1) % 16
            faces.append((a[i], a[j], b[j], b[i]))
    faces.append(tuple(reversed(rings[0])))
    faces.append(tuple(rings[-1]))
    me = bpy.data.meshes.new("tear"); me.from_pydata(verts, [], faces); me.update()
    ob = bpy.data.objects.new("tear_l" if side < 0 else "tear_r", me)
    bpy.context.collection.objects.link(ob)
    ob.data.materials.append(principled("tear", (0.16, 0.55, 1.0), 0.08, 0.30))
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.select_all(action='DESELECT'); ob.select_set(True)
    bpy.ops.object.shade_smooth()
    return ob

def make_tooth():
    bpy.ops.mesh.primitive_cube_add(size=1); o = bpy.context.active_object
    o.scale = (0.28, 0.07, 0.055); bpy.ops.object.transform_apply(scale=True)
    b = o.modifiers.new("bev", 'BEVEL'); b.width = 0.025; b.segments = 3
    bpy.ops.object.modifier_apply(modifier=b.name)
    o.location = (0, -0.905, -0.255); bpy.ops.object.transform_apply(location=True)
    o.data.materials.append(principled("tooth", (1.0, 0.82, 0.55), 0.35, 0.20))
    bpy.ops.object.shade_smooth(); return o

def look_at(o, t):
    d = Vector(t) - o.location; o.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()

def add_lights():
    for name, loc, en, size, col in [("key", (-3,-4,4), 650, 6, (1,0.96,0.88)), ("fill", (4,-2,0.5), 300, 6, (1,0.95,0.9)), ("rim", (2.5,3,3.5), 500, 3, (1,1,1))]:
        ld = bpy.data.lights.new(name, 'AREA'); ld.energy = en; ld.shape = 'DISK'; ld.size = size; ld.color = col
        lo = bpy.data.objects.new(name, ld); bpy.context.collection.objects.link(lo); lo.location = loc; look_at(lo, (0,0,0))

def make_camera():
    cam_d = bpy.data.cameras.new("cam"); cam_d.type = 'ORTHO'; cam_d.ortho_scale = 2.25
    cam = bpy.data.objects.new("cam", cam_d); bpy.context.collection.objects.link(cam)
    bpy.context.scene.camera = cam; return cam

def render(path, res, samples):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = samples; sc.cycles.use_denoising = True
    sc.render.resolution_x = res; sc.render.resolution_y = res; sc.render.resolution_percentage = 100
    sc.render.film_transparent = True; sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_mode = 'RGBA'
    sc.render.filepath = path; sc.view_settings.view_transform = 'Standard'; sc.view_settings.look = 'None'; sc.view_settings.exposure = 0.0
    bpy.ops.render.render(write_still=True)

def audit(face):
    bm = bmesh.new(); bm.from_mesh(face.data)
    print("MESH_AUDIT face_verts", len(bm.verts), "face_faces", len(bm.faces),
          "quads", sum(1 for f in bm.faces if len(f.verts) == 4),
          "tris", sum(1 for f in bm.faces if len(f.verts) == 3),
          "ngons", sum(1 for f in bm.faces if len(f.verts) > 4),
          "nonmanifold", sum(1 for e in bm.edges if not e.is_manifold),
          "boundary", sum(1 for e in bm.edges if e.is_boundary))
    bm.free()

def main():
    argv = sys.argv[sys.argv.index("--")+1:]
    texture, out_front, out_blend, out_glb = argv[0], argv[1], argv[2], argv[3]
    out_iso = argv[4] if len(argv) > 4 else None
    out_wire = argv[5] if len(argv) > 5 else None
    clear()
    face = quad_sphere(5)
    face.data.materials.append(textured("face", texture))
    mouth_mat = principled("mouth", (0.22, 0.08, 0.025), 0.55)
    face.data.materials.append(mouth_mat)
    bpy.ops.mesh.primitive_cube_add(size=1); cutter = bpy.context.active_object
    cutter.scale = (0.56, 0.50, 0.48); bpy.ops.object.transform_apply(scale=True)
    b = cutter.modifiers.new("bev", 'BEVEL'); b.width = 0.09; b.segments = 6
    bpy.ops.object.modifier_apply(modifier=b.name)
    cutter.location = (0, -0.98, -0.46); bpy.ops.object.transform_apply(location=True)
    cutter.data.materials.append(mouth_mat)
    mod = face.modifiers.new("mouth", 'BOOLEAN'); mod.operation = 'DIFFERENCE'; mod.solver = 'EXACT'; mod.object = cutter
    try:
        mod.material_mode = 'TRANSFER'
    except Exception:
        pass
    bpy.context.view_layer.objects.active = face
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.data.objects.remove(cutter, do_unlink=True)
    bev = face.modifiers.new("edge", 'BEVEL'); bev.width = 0.003; bev.segments = 2
    bev.limit_method = 'ANGLE'; bev.angle_limit = 0.7
    bpy.ops.object.modifier_apply(modifier=bev.name)
    spherical_uv(face)
    make_tear(-1); make_tear(1); make_tooth()
    add_lights()
    world = bpy.data.worlds.new("w"); world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs[0].default_value = (0.95,0.93,0.88,1); bg.inputs[1].default_value = 0.25
    bpy.context.scene.world = world
    cam = make_camera(); cam.location = (0, -6, 0); cam.rotation_euler = (math.radians(90), 0, 0)
    render(out_front, 1024, 64)
    if out_iso:
        cam.data.ortho_scale = 2.40
        cam.location = (2.8, -4.8, 2.0); look_at(cam, (0,0,0))
        render(out_iso, 1024, 64)
        cam.data.ortho_scale = 2.25
        cam.location = (0, -6, 0); cam.rotation_euler = (math.radians(90), 0, 0)
    if out_wire:
        bpy.ops.object.select_all(action='DESELECT')
        face.select_set(True); bpy.context.view_layer.objects.active = face
        bpy.ops.object.duplicate()
        wire = bpy.context.active_object
        wm = wire.modifiers.new("wire", 'WIREFRAME'); wm.thickness = 0.0018; wm.use_replace = True
        bpy.ops.object.modifier_apply(modifier=wm.name)
        wire.location.y -= 0.003
        dark = principled("wire", (0.05, 0.05, 0.05), 0.6)
        wire.data.materials.clear(); wire.data.materials.append(dark)
        render(out_wire, 1024, 32)
        bpy.data.objects.remove(wire, do_unlink=True)
    audit(face)
    bpy.ops.wm.save_as_mainfile(filepath=out_blend)
    bpy.ops.object.select_all(action='DESELECT')
    for o in bpy.context.scene.objects:
        if o.type == 'MESH': o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=out_glb, export_format='GLB', use_selection=True)
    print("DONE", out_glb)

if __name__ == "__main__":
    main()
