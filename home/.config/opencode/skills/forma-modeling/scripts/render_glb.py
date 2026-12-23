#!/usr/bin/env python3
"""Blender beauty render for a Forma GLB.

Run with Blender, not plain Python:
    /home/suwkie/.raea/tools/blender/blender -b -P render_glb.py -- model.glb out.png out.blend 1024 64

The model is expected to be a stylized face/emoji with material names
face, ink, tear, mouth, tooth (and optionally glint). Forma's front is -Y;
the camera looks from -Y. The .blend is saved next to the PNG.
"""
import bpy
import sys
import math
from mathutils import Vector

def look_at(obj, target):
    d = Vector(target) - obj.location
    obj.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()

def clear():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    for block in (bpy.data.meshes, bpy.data.materials, bpy.data.lights, bpy.data.cameras):
        for b in list(block):
            if b.users == 0:
                block.remove(b)

def setup_materials():
    for mat in bpy.data.materials:
        name = mat.name.lower()
        if not mat.use_nodes:
            mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        if not bsdf:
            continue
        bsdf.inputs["Metallic"].default_value = 0.0
        if "face" in name:
            bsdf.inputs["Base Color"].default_value = (1.0, 0.62, 0.015, 1.0)
            bsdf.inputs["Roughness"].default_value = 0.26
            if "Subsurface Weight" in bsdf.inputs:
                bsdf.inputs["Subsurface Weight"].default_value = 0.05
                bsdf.inputs["Subsurface Radius"].default_value = (0.12, 0.06, 0.02)
            if "Coat Weight" in bsdf.inputs:
                bsdf.inputs["Coat Weight"].default_value = 0.30
                bsdf.inputs["Coat Roughness"].default_value = 0.06
        elif "ink" in name:
            bsdf.inputs["Base Color"].default_value = (0.10, 0.035, 0.010, 1.0)
            bsdf.inputs["Roughness"].default_value = 0.60
        elif "tear" in name:
            bsdf.inputs["Base Color"].default_value = (0.16, 0.55, 1.0, 1.0)
            bsdf.inputs["Roughness"].default_value = 0.08
            if "Transmission Weight" in bsdf.inputs:
                bsdf.inputs["Transmission Weight"].default_value = 0.10
            if "IOR" in bsdf.inputs:
                bsdf.inputs["IOR"].default_value = 1.33
            if "Coat Weight" in bsdf.inputs:
                bsdf.inputs["Coat Weight"].default_value = 0.30
                bsdf.inputs["Coat Roughness"].default_value = 0.03
        elif "mouth" in name:
            bsdf.inputs["Base Color"].default_value = (0.34, 0.14, 0.05, 1.0)
            bsdf.inputs["Roughness"].default_value = 0.55
            if "Emission Color" in bsdf.inputs:
                bsdf.inputs["Emission Color"].default_value = (0.34, 0.14, 0.05, 1.0)
                bsdf.inputs["Emission Strength"].default_value = 0.35
        elif "tooth" in name:
            bsdf.inputs["Base Color"].default_value = (1.0, 0.82, 0.55, 1.0)
            bsdf.inputs["Roughness"].default_value = 0.35
            if "Coat Weight" in bsdf.inputs:
                bsdf.inputs["Coat Weight"].default_value = 0.25
                bsdf.inputs["Coat Roughness"].default_value = 0.08
        elif "glint" in name:
            bsdf.inputs["Base Color"].default_value = (0.75, 0.92, 1.0, 1.0)
            bsdf.inputs["Roughness"].default_value = 0.06
            if "Emission Color" in bsdf.inputs:
                bsdf.inputs["Emission Color"].default_value = (0.75, 0.92, 1.0, 1.0)
                bsdf.inputs["Emission Strength"].default_value = 1.0

def add_light(name, loc, energy, size, color, target=(0, 0, 0)):
    data = bpy.data.lights.new(name, 'AREA')
    data.energy = energy
    data.shape = 'DISK'
    data.size = size
    data.color = color
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    look_at(obj, target)
    return obj

def main():
    argv = sys.argv[sys.argv.index("--") + 1:]
    glb, out_png, out_blend = argv[0], argv[1], argv[2]
    res = int(argv[3]) if len(argv) > 3 else 1024
    samples = int(argv[4]) if len(argv) > 4 else 64
    clear()
    bpy.ops.import_scene.gltf(filepath=glb)
    for obj in bpy.context.scene.objects:
        if obj.type != 'MESH':
            continue
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.shade_smooth()
        name = obj.name.lower()
        if "brow" in name or "eye" in name:
            bevel = obj.modifiers.new("soft_edges", 'BEVEL')
            bevel.width = 0.003
            bevel.segments = 2
            bevel.limit_method = 'ANGLE'
            bevel.angle_limit = math.radians(30)
        else:
            sub = obj.modifiers.new("smooth", 'SUBSURF')
            sub.levels = 2 if name.startswith("head") else 1
            sub.render_levels = sub.levels
        obj.select_set(False)
    setup_materials()

    cam_data = bpy.data.cameras.new("Camera")
    cam_data.type = 'ORTHO'
    cam_data.ortho_scale = 2.18
    cam = bpy.data.objects.new("Camera", cam_data)
    bpy.context.collection.objects.link(cam)
    cam.location = (0, -6, 0)
    cam.rotation_euler = (math.radians(90), 0, 0)
    bpy.context.scene.camera = cam

    add_light("key", (-3.0, -4.0, 4.0), 900, 4.0, (1.0, 0.96, 0.88))
    add_light("fill", (4.0, -2.0, 0.5), 240, 5.0, (1.0, 0.95, 0.90))
    add_light("rim", (2.5, 3.0, 3.5), 650, 3.0, (1.0, 1.0, 1.0))

    world = bpy.data.worlds.new("World")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs[0].default_value = (0.95, 0.93, 0.88, 1)
    bg.inputs[1].default_value = 0.20
    bpy.context.scene.world = world

    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.render.resolution_x = res
    scene.render.resolution_y = res
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.render.filepath = out_png
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.look = 'None'
    scene.view_settings.exposure = 0.0
    bpy.ops.render.render(write_still=True)
    bpy.ops.wm.save_as_mainfile(filepath=out_blend)
    print("RENDERED", out_png)

if __name__ == "__main__":
    main()
