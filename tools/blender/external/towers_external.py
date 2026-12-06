"""Build the 12 tower models (mg, mortar, atGun, howitzer x levels 0-2) from
the imported realistic parts in build/: gun_<kind>.glb, sandbags.glb and
crew_soldier.glb.

Each model gets a thick ring of linked duplicates of the imported sandbag row
(open at the back for atGun/howitzer) around an oversized gun, a crew of linked
soldier duplicates under the turret, and procedural props (crates, jerrycans,
flag) that appear as the tower levels up. The whole tower root content is scaled
up per level (1.0 / 1.15 / 1.3) so higher ranks read as bigger.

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

from common import (  # noqa: E402
    box, cylinder, empty, mat, parent, reset_scene, triangle_count)

BUILD = os.path.join(HERE, 'build')
REPO = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
OUT_DIR = os.path.join(REPO, 'public', 'models')

# JPEG quality for the glTF exporter, same as import_external.py.
JPEG_QUALITY = 85
# Longest texture side kept in the tower files. The imported guns come in at
# 1024; capping to 512 keeps the detailed atGun gun (two ~1 MB maps) inside the
# 3 MB per-file budget. Crew (512) and sandbags (untextured) are unaffected.
MAX_TEXTURE = 512

# Per-kind geometry. radius is the base sandbag-ring radius at level 0; the
# sandbag rows are scaled 2.5x in their local Y (thickness) and Z (height).
# gun_scale multiplies the imported gun so it towers over the old size.
# gap_back leaves the rear of the ring open (for the crew and a big recoil).
KINDS = {
    'mg': {'radius': 0.75, 'gap_back': False, 'gun_scale': 4.0},
    'mortar': {'radius': 0.75, 'gap_back': False, 'gun_scale': 4.0},
    'atGun': {'radius': 0.80, 'gap_back': True, 'gun_scale': 2.6},
    'howitzer': {'radius': 0.85, 'gap_back': True, 'gun_scale': 2.2},
}
# Uniform scale applied to the whole tower root content per level (0, 1, 2).
GROWTH = (1.0, 1.15, 1.3)
# Level 2 adds one extra outer ring this far outside the inner ring.
OUTER_RING_OFFSET = 0.25
# Sandbag rows are stretched this much in local Y (thickness) and Z (height).
SAND_SCALE = 2.5
# Crew positions in turret space (x forward, y left), feet on the ground.
CREW_POS = {
    'mg': [(-0.55, 0.35), (-0.55, -0.35)],
    'mortar': [(-0.35, 0.45), (-0.35, -0.45), (-0.70, 0.0)],
    'atGun': [(-0.20, 0.55), (-0.20, -0.55), (-0.75, 0.15)],
    'howitzer': [(-0.20, 0.55), (-0.20, -0.55), (-0.75, 0.15)],
}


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
    The row is stretched to fill the chord along the tangent and scaled
    SAND_SCALE x in thickness (local Y) and height (local Z). Returns a list of
    (segment, radius) pairs for verification.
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
    # Layers stack directly on one another at the scaled row height (~0.16).
    step = height * SAND_SCALE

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
            # tangent to the circle, then stretch along the tangent (X) and
            # fatten the row in thickness (Y) and height (Z).
            seg.matrix_world = (
                Matrix.Translation((radius * math.cos(a),
                                    radius * math.sin(a), layer * step))
                @ Matrix.Rotation(a + math.pi / 2, 4, 'Z')
                @ Matrix.Diagonal((scale_x, SAND_SCALE, SAND_SCALE, 1.0)))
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
    """Import the oversized gun under a `turret` empty, with a `barrel` empty
    at the muzzle. Returns the turret so the crew can be parented to it."""
    imported = _import_glb(os.path.join(BUILD, f'gun_{kind}.glb'))
    meshes = [obj for obj in imported if obj.type == 'MESH']
    if not meshes:
        raise RuntimeError(f'gun_{kind}.glb contains no mesh object')
    body = meshes[0]
    turret = empty('turret')
    parent(turret, root)
    parent(body, turret)  # keep its transform
    body.name = 'gun'
    g = KINDS[kind]['gun_scale']
    body.scale = (g, g, g)  # make the gun much bigger than before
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
    return turret


def add_crew(turret, kind):
    """Place linked duplicates of the crew soldier under the turret so they turn
    with the gun. Each faces +X (no extra rotation), feet on the ground."""
    imported = _import_glb(os.path.join(BUILD, 'crew_soldier.glb'))
    meshes = [obj for obj in imported if obj.type == 'MESH']
    if not meshes:
        raise RuntimeError('crew_soldier.glb contains no mesh object')
    template = meshes[0]
    for i, (x, y) in enumerate(CREW_POS[kind]):
        crew = template if i == 0 else template.copy()
        if i != 0:
            bpy.context.collection.objects.link(crew)
        crew.name = f'crew_{i}'
        crew.parent = turret
        crew.matrix_parent_inverse = Matrix.Identity(4)
        crew.location = (x, y, 0.0)
        crew.rotation_euler = (0.0, 0.0, 0.0)
        crew.scale = (1.0, 1.0, 1.0)
    for obj in imported:  # drop the imported root empty, keep the soldier mesh
        if obj.type != 'MESH':
            bpy.data.objects.remove(obj, do_unlink=True)


def _crate_stack(root, wood, lid, x, y, z_rot):
    """Two ammo crates stacked, the top one slightly rotated; each has a lid.
    Every box is parented to the root so it grows and moves with the tower."""
    parts = [
        box('crate_lo', (0.35, 0.22, 0.20), (x, y, 0.10), wood, rotation=(0, 0, z_rot)),
        box('crate_lo_lid', (0.30, 0.18, 0.03), (x, y, 0.215), lid, rotation=(0, 0, z_rot)),
    ]
    top = z_rot + 0.30
    parts.append(box('crate_hi', (0.35, 0.22, 0.20), (x, y, 0.33), wood,
                     rotation=(0, 0, top)))
    parts.append(box('crate_hi_lid', (0.30, 0.18, 0.03), (x, y, 0.445), lid,
                     rotation=(0, 0, top)))
    for obj in parts:
        parent(obj, root)


def add_props(root, kind, level, radius):
    """Procedural parts that appear with upgrades, parented to the root (they do
    not turn with the gun): crates from level 1, more crates + jerrycans + a
    flag from level 2."""
    if level < 1:
        return
    wood = mat('crate_wood', (0.33, 0.22, 0.10))
    lid = mat('crate_lid', (0.19, 0.12, 0.05))
    olive = mat('crate_olive', (0.22, 0.24, 0.12))
    pole = mat('flag_pole', (0.20, 0.20, 0.22), metallic=0.4)

    # Back-left crate stack just inside the ring (level 1 and 2).
    d = radius * 0.60
    bl_x = d * math.cos(math.radians(140))
    bl_y = d * math.sin(math.radians(140))
    _crate_stack(root, wood, lid, bl_x, bl_y, 0.0)

    if level == 2:
        # A second crate stack at the back-right.
        br_x = d * math.cos(math.radians(-140))
        br_y = d * math.sin(math.radians(-140))
        _crate_stack(root, wood, lid, br_x, br_y, 0.0)
        # Three olive jerrycans clustered on the left, just inside the ring.
        for i, deg in enumerate((80, 100, 120)):
            a = math.radians(deg)
            jx = radius * 0.62 * math.cos(a)
            jy = radius * 0.62 * math.sin(a)
            jerry = box(f'jerrycan_{i}', (0.12, 0.06, 0.18), (jx, jy, 0.09),
                        olive, rotation=(0, 0, a))
            parent(jerry, root)
        # A short flag pole at the back with a small olive flag.
        fx = -(radius * 0.55)
        fy = radius * 0.25
        flag_pole = cylinder('flag_pole', 0.02, 1.6, (fx, fy, 0.8), pole,
                             axis='Z', segments=8)
        parent(flag_pole, root)
        flag = box('flag', (0.30, 0.02, 0.18), (fx + 0.16, fy, 1.45), olive)
        parent(flag, root)


def _scene_extent():
    """World-space size (X, Y, Z) of every mesh in the scene."""
    mins = Vector((math.inf, math.inf, math.inf))
    maxs = Vector((-math.inf, -math.inf, -math.inf))
    found = False
    for obj in bpy.context.scene.objects:
        if obj.type != 'MESH':
            continue
        for corner in obj.bound_box:
            point = obj.matrix_world @ Vector(corner)
            mins = Vector(map(min, mins, point))
            maxs = Vector(map(max, maxs, point))
        found = True
    return (maxs - mins) if found else Vector((0.0, 0.0, 0.0))


def _shrink_textures(max_side):
    """Downscale any image whose longest side is over max_side, keeping aspect.

    Images imported from a .glb carry their packed original pixels, so the
    scaled copy must be re-packed or the exporter would still write the big one.
    Same approach as import_external._shrink_images.
    """
    for image in bpy.data.images:
        width, height = image.size
        longest = max(width, height)
        if longest <= max_side:
            continue
        factor = max_side / longest
        try:
            image.scale(max(1, round(width * factor)),
                        max(1, round(height * factor)))
        except RuntimeError:
            continue  # generated or locked image, nothing we can resample
        try:
            image.pack()
        except RuntimeError:
            pass  # e.g. generated image; the exporter still uses the pixels


def export_glb(name):
    """Export the scene like import_external.py; print one summary line."""
    os.makedirs(OUT_DIR, exist_ok=True)
    path = os.path.join(OUT_DIR, f'{name}.glb')
    _shrink_textures(MAX_TEXTURE)
    extent = _scene_extent()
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
    print(f'{name}: {triangle_count()} triangles, '
          f'bounds {extent.x:.3f} x {extent.y:.3f} x {extent.z:.3f}, '
          f'size {size} bytes ({size / 1024 / 1024:.2f} MB) -> {path}')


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
            turret = add_gun(root, kind, level)
            add_crew(turret, kind)
            add_props(root, kind, level, radius)
            # Grow the whole tower (ring, crew, gun, props) for higher ranks.
            g = GROWTH[level]
            root.scale = (g, g, g)
            bpy.context.view_layer.update()
            export_glb(f'{kind}_{level}')


if __name__ == '__main__':
    main()