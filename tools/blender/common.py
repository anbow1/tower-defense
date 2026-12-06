"""Shared helpers for headless Blender model generation (WW2 tower defense).

Conventions: Blender +X = model front, +Z up, origin on the ground at model
center. Scale = real meters * 0.19. Only bpy, bmesh, mathutils are used.
"""

import os

import bpy
import bmesh
from mathutils import Vector

_MAT_CACHE = {}


def reset_scene():
    """Delete every object, then purge all meshes and materials."""
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()
    for blocks in (bpy.data.meshes, bpy.data.materials):
        for block in list(blocks):
            blocks.remove(block)
    _MAT_CACHE.clear()


def mat(name, rgb, roughness=0.8, metallic=0.0):
    """Create or reuse a Principled BSDF material with a linear base color."""
    if name in _MAT_CACHE:
        return _MAT_CACHE[name]
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    bsdf = material.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = (*rgb, 1.0)
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    _MAT_CACHE[name] = material
    return material


def _link(obj):
    bpy.context.collection.objects.link(obj)
    return obj


def box(name, size, location, material, bevel=0.0, rotation=(0, 0, 0)):
    """Axis-aligned box with full sizes (not half), optional bevel modifier."""
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=location, rotation=rotation)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel > 0.0:
        mod = obj.modifiers.new('Bevel', 'BEVEL')
        mod.width = bevel
        mod.segments = 2
    obj.data.materials.append(material)
    return obj


def cylinder(name, radius, depth, location, material, axis='Z', segments=16):
    """Cylinder with its axis along X, Y or Z."""
    bpy.ops.mesh.primitive_cylinder_add(
        radius=radius, depth=depth, vertices=segments, location=location)
    obj = bpy.context.active_object
    obj.name = name
    if axis == 'X':
        obj.rotation_euler = (0.0, 1.5707963, 0.0)
    elif axis == 'Y':
        obj.rotation_euler = (1.5707963, 0.0, 0.0)
    obj.data.materials.append(material)
    return obj


def sphere(name, radius, location, material, segments=12):
    bpy.ops.mesh.primitive_uv_sphere_add(
        radius=radius, segments=segments, ring_count=max(6, segments // 2),
        location=location)
    obj = bpy.context.active_object
    obj.name = name
    obj.data.materials.append(material)
    return obj


def sloped_box(name, length, width, height, front_inset, rear_inset,
               location, material):
    """Box whose top face is shorter: sloped front and rear armor plates."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    lx, ly, lz = length / 2, width / 2, height / 2
    top_front = lx - front_inset
    top_rear = -lx + rear_inset
    verts = [bm.verts.new(c) for c in (
        (-lx, -ly, -lz), (lx, -ly, -lz), (lx, ly, -lz), (-lx, ly, -lz),
        (top_rear, -ly, lz), (top_front, -ly, lz),
        (top_front, ly, lz), (top_rear, ly, lz),
    )]
    for quad in ((0, 1, 2, 3), (4, 5, 6, 7), (1, 2, 6, 5),
                 (0, 3, 7, 4), (0, 1, 5, 4), (2, 3, 7, 6)):
        bm.faces.new([verts[i] for i in quad])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(material)
    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    return _link(obj)


def join(objects, name):
    """Join objects into a single mesh object called name. Returns it."""
    bpy.ops.object.select_all(action='DESELECT')
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = name
    return obj


def parent(child, parent_obj):
    """Parent child to parent_obj keeping its world transform."""
    child.parent = parent_obj
    child.matrix_parent_inverse = parent_obj.matrix_world.inverted()


def empty(name, location=(0, 0, 0)):
    obj = bpy.data.objects.new(name, None)
    obj.location = location
    return _link(obj)


def _world_bounds():
    """(min, max) corner of the evaluated world bounding box of all meshes."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    mins, maxs = Vector((1e9, 1e9, 1e9)), Vector((-1e9, -1e9, -1e9))
    found = False
    for obj in bpy.context.scene.objects:
        if obj.type != 'MESH':
            continue
        found = True
        eval_obj = obj.evaluated_get(depsgraph)
        for corner in eval_obj.bound_box:
            world = obj.matrix_world @ Vector(corner)
            mins = Vector(map(min, mins, world))
            maxs = Vector(map(max, maxs, world))
    if not found:
        raise ValueError('check_bounds/triangle_count: no mesh objects in scene')
    return mins, maxs


def triangle_count():
    """Total triangles of all mesh objects, evaluated so modifiers count."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    total = 0
    for obj in bpy.context.scene.objects:
        if obj.type != 'MESH':
            continue
        eval_obj = obj.evaluated_get(depsgraph)
        mesh = eval_obj.to_mesh()
        mesh.calc_loop_triangles()
        total += len(mesh.loop_triangles)
        eval_obj.to_mesh_clear()
    return total


def check_bounds(max_x=1.9, max_y=1.5, max_z=1.4):
    """Raise ValueError if the model's world extents exceed the limits."""
    mins, maxs = _world_bounds()
    extent = maxs - mins
    if extent.x > max_x or extent.y > max_y or extent.z > max_z:
        raise ValueError(
            f'model too big: {extent.x:.3f} x {extent.y:.3f} x {extent.z:.3f} '
            f'exceeds {max_x} x {max_y} x {max_z}')
    return extent


def export_glb(name):
    """Export the scene to <repo>/public/models/<name>.glb and print stats."""
    here = os.path.dirname(os.path.abspath(__file__))
    repo = os.path.dirname(os.path.dirname(here))
    out_dir = os.path.join(repo, 'public', 'models')
    os.makedirs(out_dir, exist_ok=True)
    path = os.path.join(out_dir, f'{name}.glb')
    mins, maxs = _world_bounds()
    extent = maxs - mins
    print(f'exporting {name}: {triangle_count()} triangles, '
          f'bounds {extent.x:.3f} x {extent.y:.3f} x {extent.z:.3f}')
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format='GLB',
        export_yup=True,
        export_apply=True,
        use_selection=False,
    )
    return path