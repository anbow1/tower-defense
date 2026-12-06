"""Build the 12 tower models (mg, mortar, atGun, howitzer x levels 0-2) from
the imported realistic parts in build/: gun_<kind>.glb and sandbags.glb.

Each model gets a closed ring of linked duplicates of the imported sandbag row
(open at the back for atGun/howitzer) around the gun, and the imported gun under
a `turret` empty with a `barrel` empty at the muzzle. Levels differ only by the
number of sandbag layers and the gun scale; level 2 also gets an outer ring.
Exports public/models/<kind>_<level>.glb with JPEG textures like
import_external.py.

Run with:
    blender --background --python tools/blender/external/towers_external.py
"""

import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

from common import empty, parent, reset_scene, triangle_count  # noqa: E402

BUILD = os.path.join(HERE, 'build')
REPO = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
OUT_DIR = os.path.join(REPO, 'public', 'models')

# JPEG quality for the glTF exporter, same as import_external.py.
JPEG_QUALITY = 85

# Ring radius per kind; atGun and howitzer leave the back open for the crew.
KINDS = {
    'mg': {'radius': 0.35, 'gap_back': False},
    'mortar': {'radius': 0.35, 'gap_back': False},
    'atGun': {'radius': 0.55, 'gap_back': True},
    'howitzer': {'radius': 0.65, 'gap_back': True},
}
# Turret scale per level.
LEVEL_SCALE = (1.0, 1.06, 1.12)
# Level 2 adds one extra outer ring this far outside the inner ring.
OUTER_RING_OFFSET = 0.09


def _import_glb(path):
    """Import path and return the objects that were added to the scene."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [obj for obj in bpy.data.objects if obj not in before]


def _normalize_sandbag_template(template):
    """Make the imported row's mesh data exactly the row, centred at the origin.

    Clears the parent keeping the world transform, applies all transforms into
    the mesh, then shifts the mesh so it is centred in X/Y with its bottom on
    Z=0 (origin on the ground at the centre, length along local X). Returns the
    row length (X extent) and height (Z extent) of the normalised mesh.
    """
    world = template.matrix_world.copy()
    template.parent = None
    template.matrix_world = world
    bpy.ops.object.select_all(action='DESELECT')
    template.select_set(True)
    bpy.context.view_layer.objects.active = template
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    verts = template.data.vertices
    xs = [v.co.x for v in verts]
    ys = [v.co.y for v in verts]
    zs = [v.co.z for v in verts]
    cx = (min(xs) + max(xs)) / 2
    cy = (min(ys) + max(ys)) / 2
    zmin = min(zs)
    template.data.transform(Matrix.Translation(Vector((-cx, -cy, -zmin))))
    template.data.update()

    xs = [v.co.x for v in template.data.vertices]
    zs = [v.co.z for v in template.data.vertices]
    return max(xs) - min(xs), max(zs) - min(zs)


def sandbag_ring_external(root, radius, layers, gap_back):
    """Closed ring of linked duplicates of the imported sandbag row.

    Each segment shares one mesh datablock, so the row is stored once per file.
    Returns a list of (segment, radius) pairs for verification.
    """
    imported = _import_glb(os.path.join(BUILD, 'sandbags.glb'))
    meshes = [obj for obj in imported if obj.type == 'MESH']
    if not meshes:
        raise RuntimeError('sandbags.glb contains no mesh object')
    template = meshes[0]
    row_len, height = _normalize_sandbag_template(template)

    n = math.ceil(2 * math.pi * radius / 0.5)
    chord = 2 * radius * math.sin(math.pi / n) * 1.08
    scale_x = chord / row_len
    step = height * 0.85  # layers nestle slightly into each other

    placed = []
    for layer in range(layers):
        for i in range(n):
            a = 2 * math.pi * (i + 0.5 * (layer % 2)) / n
            if gap_back and abs(a - math.pi) < 0.6:  # opening at the back
                continue
            seg = template.copy()  # linked duplicate: shares the mesh data
            bpy.context.collection.objects.link(seg)
            seg.name = f'sandbag_{layer}_{i}'
            parent(seg, root)
            # Translation to the ring point, then rotate so the row's X axis is
            # tangent to the circle, then stretch along that tangent.
            seg.matrix_world = (
                Matrix.Translation((radius * math.cos(a),
                                    radius * math.sin(a), layer * step))
                @ Matrix.Rotation(a + math.pi / 2, 4, 'Z')
                @ Matrix.Diagonal((scale_x, 1.0, 1.0, 1.0)))
            placed.append((seg, radius))
    for obj in imported:  # template and its empty are no longer needed
        bpy.data.objects.remove(obj, do_unlink=True)
    return placed


def check_rings(placed, label):
    """Verify every segment sits on its ring, tangent to it. Raise on failure."""
    bpy.context.view_layer.update()
    worst_r, worst_a = 0.0, 0.0
    for seg, radius in placed:
        loc = seg.matrix_world.translation
        worst_r = max(worst_r, abs(math.hypot(loc.x, loc.y) - radius))
        radial = Vector((loc.x, loc.y, 0.0))
        if radial.length > 1e-9:
            radial.normalize()
        x_axis = seg.matrix_world.col[0].to_3d()
        if x_axis.length > 1e-9:
            x_axis.normalize()
            # deviation of the X axis from perpendicular to the radius
            worst_a = max(worst_a, math.degrees(math.asin(min(1.0, abs(x_axis.dot(radial))))))
    ok = worst_r <= 0.01 and worst_a <= 2.0
    status = 'OK' if ok else 'FAIL'
    print(f'  ring check {label}: {len(placed)} segments, '
          f'max radius err {worst_r:.4f} (<=0.01), '
          f'max tangent err {worst_a:.2f} deg (<=2) -> {status}')
    if not ok:
        raise RuntimeError(f'ring check failed for {label}')


def add_gun(root, kind, level):
    """Import the gun under a `turret` empty, with a `barrel` empty at the muzzle."""
    imported = _import_glb(os.path.join(BUILD, f'gun_{kind}.glb'))
    meshes = [obj for obj in imported if obj.type == 'MESH']
    if not meshes:
        raise RuntimeError(f'gun_{kind}.glb contains no mesh object')
    body = meshes[0]
    turret = empty('turret')
    parent(turret, root)
    parent(body, turret)  # keep its transform
    body.name = 'gun'
    scale = LEVEL_SCALE[level]
    turret.scale = (scale, scale, scale)
    bpy.context.view_layer.update()
    # Muzzle: +X end of the gun's world bounding box at 60% of its height.
    mins = Vector((math.inf, math.inf, math.inf))
    maxs = Vector((-math.inf, -math.inf, -math.inf))
    for corner in body.bound_box:
        point = body.matrix_world @ Vector(corner)
        mins = Vector(map(min, mins, point))
        maxs = Vector(map(max, maxs, point))
    muzzle = (maxs.x, (mins.y + maxs.y) / 2,
              mins.z + 0.6 * (maxs.z - mins.z))
    barrel = empty('barrel', muzzle)
    parent(barrel, turret)
    for obj in imported:  # drop the imported root empty, keep the gun mesh
        if obj.type != 'MESH':
            bpy.data.objects.remove(obj, do_unlink=True)


def export_glb(name):
    """Export the scene like import_external.py; print one summary line."""
    os.makedirs(OUT_DIR, exist_ok=True)
    path = os.path.join(OUT_DIR, f'{name}.glb')
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format='GLB',
        export_yup=True,
        export_apply=True,
        use_selection=False,
        export_image_format='JPEG',
        export_jpeg_quality=JPEG_QUALITY,
    )
    size = os.path.getsize(path)
    print(f'{name}: {triangle_count()} triangles, size {size} bytes '
          f'({size / 1024 / 1024:.2f} MB) -> {path}')


def main():
    for kind, cfg in KINDS.items():
        radius = cfg['radius']
        gap_back = cfg['gap_back']
        for level in (0, 1, 2):
            reset_scene()
            root = empty(f'{kind}_{level}')
            placed = sandbag_ring_external(root, radius, level + 1, gap_back)
            if level == 2:  # fortified top level: one more ring outside
                placed += sandbag_ring_external(root, radius + OUTER_RING_OFFSET,
                                                1, gap_back)
            check_rings(placed, f'{kind}_{level}')
            add_gun(root, kind, level)
            export_glb(f'{kind}_{level}')


if __name__ == '__main__':
    main()