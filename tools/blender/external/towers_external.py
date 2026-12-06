"""Build the 18 tower models (mg, mortar, atGun, howitzer, rocket, squad x
levels 0-2) from the imported realistic parts in build/: gun_<kind>.glb,
sandbags.glb and crew_soldier.glb.

Each model gets a front shield of four big sandbag pieces parented to the
`turret` empty (the node the renderer rotates), so the shield turns together
with the gun: two pieces on each side of the barrel on a circle of radius
SHIELD_RADIUS, tangent to it, one layer. At level 2 two more pieces stack on
top of the inner two so the front gets taller at the top rank.

A crew of two linked soldier duplicates (six for the squad) sits under the
turret, and procedural props (crates, jerrycans, flag) appear as the tower
levels up. Only the gun grows with the level (GUN_GROWTH on the gun mesh);
the root is never scaled, so crew, shield and props keep their size at every
level and the whole tower stays within one tile (everything but the gun and
the props inside a 1.9 x 1.9 square around the centre).

The squad is the exception: no gun. It gets an empty `turret` with an empty
`barrel` anchor (the names the renderer aims and fires from), six riflemen in
a loose skirmish line under the turret and the same four shield pieces in
front of them.

Exports public/models/<kind>_<level>.glb with JPEG textures like
import_external.py.

Run with:
    blender --background --python tools/blender/external/towers_external.py
"""

import math
import os
import random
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
# per-file budget. Crew textures are exempt and capped at CREW_MAX_TEXTURE
# (1024) so the soldier detail survives; sandbags are untextured.
MAX_TEXTURE = 512
CREW_MAX_TEXTURE = 1024

# Per-kind geometry. gun_scale multiplies the imported gun; props_radius is
# the circle the upgrade props (crates, jerrycans, flag) are placed on, which
# must keep them within 0.95 of the tower centre.
KINDS = {
    # Gun sizes rise MG < mortar < AT gun < howitzer, all below a light tank
    # (0.95 x ENEMY_SCALE 3 = 2.85 long in the game).
    'mg': {'props_radius': 0.85, 'gun_scale': 2.0},
    'mortar': {'props_radius': 0.85, 'gun_scale': 3.4},
    # gun_atGun.glb is 0.81 long, so 2.9 puts it at ~2.35.
    'atGun': {'props_radius': 0.85, 'gun_scale': 2.9},
    'howitzer': {'props_radius': 0.85, 'gun_scale': 2.25},
    # Type 63 rocket launcher: imported 0.598 long, 3.9x puts it at ~2.33,
    # between the AT gun (~2.35) and the howitzer (~2.59).
    'rocket': {'props_radius': 0.85, 'gun_scale': 3.9},
}
# Extra factor on the gun mesh scale per level (0, 1, 2): only the gun grows.
GUN_GROWTH = (1.0, 1.1, 1.2)
# Uniform scale applied to every sandbag shield piece (the imported piece is
# 0.60 long x 0.18 thick x 0.24 tall; scaled uniformly, no squashing).
SHIELD_SCALE = 1.2
# Degrees around +X (forward) where the four shield pieces sit, two per side.
SHIELD_ANGLES = (32.0, 75.0, -32.0, -75.0)
# Shield circle radius per kind. One tile is 2.0 units and everything but the
# gun and the props must stay within 0.95 of the tower centre, which caps the
# radius: a scaled piece is 0.72 long, so its tangent corners reach
# radius + 0.36 across the 75 deg angle, i.e. about 0.778 at the 0.95 limit.
# 0.75 keeps a small margin for every kind.
SHIELD_RADIUS = {
    'mg': 0.75,
    'mortar': 0.75,
    'atGun': 0.75,
    'howitzer': 0.75,
    'rocket': 0.75,
    'squad': 0.75,
}
# Crew positions in turret space (x forward, y left), feet on the ground.
# Exactly two soldiers per kind, no growth. The soldier is about 0.59 wide and
# 0.44 deep, so every position must stay within 0.95 of the centre like the
# shield does: the rear loader sits at x -0.62 (not further back, which would
# push him past the tile edge) and the rocket's second soldier at y 0.72.
CREW_POS = {
    'mg': [(-0.50, 0.30), (-0.50, -0.30)],
    'mortar': [(-0.35, 0.40), (-0.35, -0.40)],
    'atGun': [(-0.35, 0.55), (-0.35, -0.55)],
    'howitzer': [(-0.35, 0.65), (-0.35, -0.65)],
    'rocket': [(-0.62, 0.0), (0.05, 0.72)],
}

# Infantry squad: no gun. Six riflemen in a loose skirmish line behind the
# four shield pieces. `crew` positions are in turret space (x forward, y
# left), two staggered rows; the jitter (fixed seed) keeps the line from
# looking stamped out. The `barrel` anchor sits at the front soldier's rifle
# height, 0.5 ahead of the turret origin. The rows stay within y +-0.6: a
# soldier is 0.44 deep and turns up to 12 degrees, so anything further out
# would leave the tile.
SQUAD = {
    'crew': [(0.25, -0.6), (0.25, 0.0), (0.25, 0.6),
             (-0.35, -0.3), (-0.35, 0.3), (-0.35, 0.6)],
    'yaw_jitter': 12.0,  # degrees around Z
    'pos_jitter': 0.05,  # x and y
    'seed': 7,
    'barrel': (0.5, 0.0, 0.45),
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


def add_shield(turret, radius, level):
    """Front shield: big sandbag pieces parented to the turret so they turn
    with the gun. Four pieces on a circle of `radius` around the turret origin
    at SHIELD_ANGLES degrees from +X, each tangent to the circle (its X axis
    perpendicular to the radius), bottom on the ground, one layer, scaled
    uniformly by SHIELD_SCALE. Pieces are linked duplicates, so the mesh is
    stored once. At level 2 two more pieces stack on top of the two inner
    (+32, -32) pieces. Returns the normalised piece height."""
    imported = _import_glb(os.path.join(BUILD, 'sandbags.glb'))
    meshes = [obj for obj in imported if obj.type == 'MESH']
    if not meshes:
        raise RuntimeError('sandbags.glb contains no mesh object')
    template = meshes[0]
    row_len, height = _normalize_sandbag_template(template)

    angles = list(SHIELD_ANGLES)
    if level == 2:  # fortified top rank: stack two more on the inner pieces
        angles += [SHIELD_ANGLES[0], SHIELD_ANGLES[2]]
    for i, deg in enumerate(angles):
        a = math.radians(deg)
        piece = template if i == 0 else template.copy()  # linked duplicate
        if i != 0:
            bpy.context.collection.objects.link(piece)
        piece.name = f'shield_{i}'
        piece.parent = turret
        piece.matrix_parent_inverse = Matrix.Identity(4)
        # On the circle, rotated so the piece's X axis is tangent to it, then
        # scaled uniformly (no squashing). The second layer sits on top of the
        # first at the scaled piece height. The imported object carries a
        # quaternion rotation mode, so the transform is set as one matrix
        # (translation @ rotation @ uniform scale) rather than via the
        # location/rotation_euler/scale channels.
        z = height * SHIELD_SCALE if i >= len(SHIELD_ANGLES) else 0.0
        piece.matrix_world = (
            Matrix.Translation((radius * math.cos(a),
                                radius * math.sin(a), z))
            @ Matrix.Rotation(a + math.pi / 2, 4, 'Z')
            @ Matrix.Diagonal((SHIELD_SCALE, SHIELD_SCALE, SHIELD_SCALE, 1.0)))
    for obj in imported:  # template and its empty are no longer needed
        bpy.data.objects.remove(obj, do_unlink=True)
    return height


def add_gun(root, kind, level):
    """Import the oversized gun under a `turret` empty, with a `barrel` empty
    at the muzzle. Returns the turret so the crew and the shield can be
    parented to it. Only the gun grows with the level: an extra GUN_GROWTH
    factor on the gun mesh scale; the root is never scaled."""
    imported = _import_glb(os.path.join(BUILD, f'gun_{kind}.glb'))
    meshes = [obj for obj in imported if obj.type == 'MESH']
    if not meshes:
        raise RuntimeError(f'gun_{kind}.glb contains no mesh object')
    body = meshes[0]
    turret = empty('turret')
    parent(turret, root)
    parent(body, turret)  # keep its transform
    body.name = 'gun'
    g = KINDS[kind]['gun_scale'] * GUN_GROWTH[level]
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
    with the gun. Each faces +X (no extra rotation), feet on the ground, at the
    hand-placed CREW_POS; no growth."""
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
    Every box is parented to the root."""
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
    flag from level 2. `radius` is the props circle; positions on it must keep
    every prop within 0.95 of the tower centre."""
    if level < 1:
        return
    wood = mat('crate_wood', (0.33, 0.22, 0.10))
    lid = mat('crate_lid', (0.19, 0.12, 0.05))
    olive = mat('crate_olive', (0.22, 0.24, 0.12))
    pole = mat('flag_pole', (0.20, 0.20, 0.22), metallic=0.4)

    # Back-left crate stack (level 1 and 2).
    d = radius * 0.60
    bl_x = d * math.cos(math.radians(140))
    bl_y = d * math.sin(math.radians(140))
    _crate_stack(root, wood, lid, bl_x, bl_y, 0.0)

    if level == 2:
        # A second crate stack at the back-right.
        br_x = d * math.cos(math.radians(-140))
        br_y = d * math.sin(math.radians(-140))
        _crate_stack(root, wood, lid, br_x, br_y, 0.0)
        # Three olive jerrycans clustered on the left.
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


def add_squad_turret(root):
    """The squad has no gun: an empty `turret` at the root origin with an empty
    `barrel` under it at the front soldier's rifle height. These are the exact
    names the renderer aims and fires from (the ones add_gun creates)."""
    turret = empty('turret')
    parent(turret, root)
    barrel = empty('barrel', SQUAD['barrel'])
    parent(barrel, turret)
    return turret


def add_squad_crew(turret):
    """Six linked duplicates of the crew soldier (the template add_crew uses)
    under the turret: two staggered rows in a loose skirmish line, each facing
    +X with a small yaw and position jitter from a fixed seed."""
    imported = _import_glb(os.path.join(BUILD, 'crew_soldier.glb'))
    meshes = [obj for obj in imported if obj.type == 'MESH']
    if not meshes:
        raise RuntimeError('crew_soldier.glb contains no mesh object')
    template = meshes[0]
    rng = random.Random(SQUAD['seed'])
    for i, (x, y) in enumerate(SQUAD['crew']):
        crew = template if i == 0 else template.copy()
        if i != 0:
            bpy.context.collection.objects.link(crew)
        crew.name = f'crew_{i}'
        crew.parent = turret
        crew.matrix_parent_inverse = Matrix.Identity(4)
        jx = rng.uniform(-SQUAD['pos_jitter'], SQUAD['pos_jitter'])
        jy = rng.uniform(-SQUAD['pos_jitter'], SQUAD['pos_jitter'])
        yaw = math.radians(
            rng.uniform(-SQUAD['yaw_jitter'], SQUAD['yaw_jitter']))
        crew.location = (x + jx, y + jy, 0.0)
        crew.rotation_euler = (0.0, 0.0, yaw)
        crew.scale = (1.0, 1.0, 1.0)
    for obj in imported:  # drop the imported root empty, keep the soldier mesh
        if obj.type != 'MESH':
            bpy.data.objects.remove(obj, do_unlink=True)


def add_squad_props(root, level):
    """Upgrade props for the squad: an ammo crate stack behind the left flank
    from level 1, a second stack and the flag from level 2 (no jerrycans: the
    skirmish line fills the middle). The stacks sit behind the back row, clear
    of the riflemen, all within 0.95 of the centre like the other kinds."""
    if level < 1:
        return
    wood = mat('crate_wood', (0.33, 0.22, 0.10))
    lid = mat('crate_lid', (0.19, 0.12, 0.05))
    olive = mat('crate_olive', (0.22, 0.24, 0.12))
    pole = mat('flag_pole', (0.20, 0.20, 0.22), metallic=0.4)

    _crate_stack(root, wood, lid, -0.72, 0.45, 0.0)
    if level == 2:
        _crate_stack(root, wood, lid, -0.72, -0.45, 0.0)
        # A short flag pole behind the stacks with a small olive flag.
        fx, fy = -0.78, 0.05
        flag_pole = cylinder('flag_pole', 0.02, 1.6, (fx, fy, 0.8), pole,
                             axis='Z', segments=8)
        parent(flag_pole, root)
        flag = box('flag', (0.30, 0.02, 0.18), (fx + 0.16, fy, 1.45), olive)
        parent(flag, root)


def build_squad(level):
    """One squad model: the empty turret with its barrel anchor, the four
    shield pieces in front of the riflemen, the six-man skirmish line and the
    level props. No growth: the root is never scaled."""
    reset_scene()
    root = empty(f'squad_{level}')
    turret = add_squad_turret(root)
    add_shield(turret, SHIELD_RADIUS['squad'], level)
    add_squad_crew(turret)
    add_squad_props(root, level)
    bpy.context.view_layer.update()
    export_glb(f'squad_{level}')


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


def _check_tile_fit(name):
    """Check that the crew and the shield fit inside a 1.9 x 1.9 square centred
    on the origin (XY). The gun mesh ('gun') and the props (crates, jerrycans,
    flag) are excluded: the gun may overhang the tile and the props are placed
    on their own circle. The real mesh vertices are used, not the bounding
    boxes: a rotated piece's bbox is larger than the piece itself. Raises when
    the crew or a shield piece sticks out."""
    bpy.context.view_layer.update()
    min_x = min_y = math.inf
    max_x = max_y = -math.inf
    found = False
    for obj in bpy.context.scene.objects:
        if obj.type != 'MESH':
            continue
        if obj.name == 'gun' or obj.name.startswith(('crate', 'jerrycan', 'flag')):
            continue
        for vert in obj.data.vertices:
            point = obj.matrix_world @ vert.co
            min_x = min(min_x, point.x)
            max_x = max(max_x, point.x)
            min_y = min(min_y, point.y)
            max_y = max(max_y, point.y)
        found = True
    if not found:
        return
    worst = max(abs(min_x), abs(max_x), abs(min_y), abs(max_y))
    print(f'  tile fit {name}: crew+shield XY [{min_x:.3f}, {max_x:.3f}] x '
          f'[{min_y:.3f}, {max_y:.3f}], max |coord| {worst:.3f} (<= 0.95)')
    if worst > 0.95 + 1e-6:
        raise RuntimeError(
            f'{name}: crew+shield extends {worst:.3f} from the centre, '
            f'more than the 0.95 tile limit')


def _crew_image_names():
    """Names of the images used by materials on objects whose name contains
    'crew_' (the crew soldiers). Their textures are kept sharper than the rest."""
    names = set()
    for obj in bpy.data.objects:
        if 'crew_' not in obj.name:
            continue
        for slot in obj.material_slots:
            material = slot.material
            node_tree = material.node_tree if material is not None else None
            if node_tree is None:
                continue
            for node in node_tree.nodes:
                if node.type == 'TEX_IMAGE' and node.image is not None:
                    names.add(node.image.name)
    return names


def _shrink_textures(max_side):
    """Downscale any image whose longest side is over its cap, keeping aspect.

    Crew textures (images whose name contains a crew image name, detected from
    the crew_* objects) are capped at CREW_MAX_TEXTURE (1024) instead of
    max_side so the soldier detail survives; every other image is capped at
    max_side. Images imported from a .glb carry their packed original pixels, so
    the scaled copy must be re-packed or the exporter would still write the big
    one. Same approach as import_external._shrink_images.
    """
    crew_names = _crew_image_names()
    for image in bpy.data.images:
        is_crew = any(cn in image.name for cn in crew_names)
        cap = CREW_MAX_TEXTURE if is_crew else max_side
        width, height = image.size
        longest = max(width, height)
        if longest <= cap:
            continue
        factor = cap / longest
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
    _check_tile_fit(name)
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
        for level in (0, 1, 2):
            reset_scene()
            root = empty(f'{kind}_{level}')
            turret = add_gun(root, kind, level)
            add_shield(turret, SHIELD_RADIUS[kind], level)
            add_crew(turret, kind)
            add_props(root, kind, level, cfg['props_radius'])
            # The root is not scaled: only the gun grew in add_gun.
            bpy.context.view_layer.update()
            export_glb(f'{kind}_{level}')
    for level in (0, 1, 2):
        build_squad(level)


if __name__ == '__main__':
    main()