"""Shared helpers for the Allied defensive tower models."""

import math

# Only ever imported by towers.py / wire.py, which set up sys.path themselves.
from common import *  # noqa: F401,F403
from mathutils import Matrix


def sandbag_ring(radius, layers, gap_back=False):
    """Ring of sandbags around the origin; returns a list of objects."""
    sand = mat('sandbag', (0.55, 0.48, 0.32), 1.0)
    parts = []
    n = int(2 * math.pi * radius / 0.13)
    for layer in range(layers):
        for i in range(n):
            a = 2 * math.pi * (i + (0.5 if layer % 2 else 0)) / n
            if gap_back and abs(a - math.pi) < 0.6:  # opening at the back
                continue
            parts.append(box('sandbag', (0.12, 0.07, 0.05),
                             (radius * math.cos(a), radius * math.sin(a),
                              0.025 + 0.05 * layer),
                             sand, bevel=0.015, rotation=(0, 0, a + math.pi / 2)))
    return parts


def soldier(x, y):
    """A standing US soldier ~0.34 tall; returns one joined object."""
    uniform = mat('us_uniform', (0.30, 0.31, 0.20))
    skin = mat('skin', (0.78, 0.63, 0.48))
    hmat = mat('m1_helmet', (0.25, 0.27, 0.17), 0.7)
    parts = [box('legs', (0.04, 0.07, 0.12), (x, y, 0.06), uniform),
             box('torso', (0.07, 0.10, 0.11), (x, y, 0.175), uniform),
             sphere('head', 0.026, (x, y, 0.255), skin)]
    helmet = sphere('helmet', 0.034, (x, y, 0.265), hmat)
    helmet.scale = (1, 1, 0.6)
    return join_world(parts + [helmet], 'soldier')


def emplacement(level, radius, gap_back=False):
    """Sandbags, soldiers and (at level 2) wall plus camo net around the gun."""
    parts = sandbag_ring(radius, 1 if level == 0 else 2, gap_back=gap_back)
    if level >= 1:
        parts.append(soldier(-radius * 0.5, radius * 0.4))
    if level == 2:
        parts.append(box('back_wall', (0.08, radius * 1.6, 0.18),
                         (-radius - 0.05, 0, 0.09),
                         mat('concrete', (0.50, 0.50, 0.47), 0.95)))
        # Net covers only the rear half so the gun stays visible from above.
        for px in (-radius * 0.9, -radius * 0.2):
            for py in (-radius * 0.7, radius * 0.7):
                parts.append(cylinder('net_post', 0.01, 0.45, (px, py, 0.225),
                                      mat('wood', (0.42, 0.29, 0.17))))
        parts.append(box('camo_net', (radius * 0.8, radius * 1.6, 0.01),
                         (-radius * 0.55, 0, 0.45),
                         mat('camo_net', (0.20, 0.26, 0.12), 1.0)))
    parts.append(soldier(-radius * 0.35, -radius * 0.35))
    return parts


def join_world(objects, name):
    """Join into one mesh named `name`; bpy.ops.object.join distorts rotated ones."""
    bpy.context.view_layer.update()
    bm = bmesh.new()
    materials, index_of = [], {}
    for obj in objects:
        slots = []
        for m in obj.data.materials:
            if m.name not in index_of:
                index_of[m.name] = len(materials)
                materials.append(m)
            slots.append(index_of[m.name])
        tmp = bmesh.new()
        tmp.from_mesh(obj.data)
        bmesh.ops.transform(tmp, matrix=obj.matrix_world, verts=tmp.verts)
        for face in tmp.faces:
            face.material_index = slots[face.material_index]
        tmp.to_mesh(obj.data)
        tmp.free()
        bm.from_mesh(obj.data)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for m in materials:
        mesh.materials.append(m)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    for old in objects:  # superseded by the joined mesh
        bpy.data.objects.remove(old)
    return obj


def elevate(obj, angle, pivot):
    """Rotate obj by `angle` around the world Y axis through `pivot`."""
    move = Matrix.Translation(pivot)
    obj.matrix_world = (move @ Matrix.Rotation(angle, 4, 'Y')
                        @ move.inverted() @ obj.matrix_world)


def finish(root, static_parts, turret, barrel, z0):
    """Join statics into 'base', put the turret origin at (0,0,z0), check bounds."""
    base = join_world(static_parts, 'base')
    parent(base, root)
    bpy.context.scene.cursor.location = (0, 0, z0)
    bpy.ops.object.select_all(action='DESELECT')
    turret.select_set(True)
    bpy.context.view_layer.objects.active = turret
    bpy.ops.object.origin_set(type='ORIGIN_CURSOR')
    parent(turret, root)
    parent(barrel, turret)
    check_bounds(max_x=1.9, max_y=1.9, max_z=1.4)