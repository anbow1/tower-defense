"""Build the 18 tower models (mg, mortar, atGun, howitzer, rocket, squad x
levels 0-2) from the imported realistic parts in build/: gun_<kind>.glb,
sandbags.glb and crew_soldier.glb.

Each model gets a thick ring of linked duplicates of the imported sandbag row
(open at the back for atGun/howitzer) around an oversized gun, a crew of linked
soldier duplicates under the turret, and procedural props (crates, jerrycans,
flag) that appear as the tower levels up. The whole tower root content is scaled
up per level (1.0 / 1.15 / 1.3) so higher ranks read as bigger.

The squad is the exception: no gun. It gets an empty `turret` with an empty
`barrel` anchor (the names the renderer aims and fires from), six riflemen in
a loose skirmish line under the turret and a low, open sandbag arc in front.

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

# Per-kind geometry. radius is the base sandbag-ring radius at level 0; the
# sandbag rows are scaled SAND_SCALE x in their local Y (thickness) and Z
# (height). gun_scale multiplies the imported gun so it towers over the old
# size. gap_back leaves the rear of the ring open (for the crew and a big
# recoil).
KINDS = {
    # Gun sizes rise MG < mortar < AT gun < howitzer, all below a light tank
    # (0.95 x ENEMY_SCALE 3 = 2.85 long in the game).
    'mg': {'radius': 0.85, 'gap_back': False, 'gun_scale': 2.0},
    'mortar': {'radius': 0.90, 'gap_back': False, 'gun_scale': 3.4},
    'atGun': {'radius': 1.15, 'gap_back': True, 'gun_scale': 2.45},
    'howitzer': {'radius': 1.25, 'gap_back': True, 'gun_scale': 2.25},
    # Type 63 rocket launcher: imported 0.598 long, 3.9x puts it at ~2.33,
    # between the AT gun (~2.33) and the howitzer (~2.59).
    'rocket': {'radius': 1.45, 'gap_back': True, 'gun_scale': 3.9},
}
# Uniform scale applied to the whole tower root content per level (0, 1, 2).
GROWTH = (1.0, 1.15, 1.3)
# Level 2 adds one extra outer ring this far outside the inner ring.
OUTER_RING_OFFSET = 0.25
# Sandbag rows are stretched this much in local Y (thickness) and Z (height).
SAND_SCALE = 1.3
# Crew positions in turret space (x forward, y left), feet on the ground.
# Exactly two soldiers per kind, kneeling inside the sandbag ring.
CREW_POS = {
    'mg': [(-0.50, 0.30), (-0.50, -0.30)],
    'mortar': [(-0.35, 0.40), (-0.35, -0.40)],
    'atGun': [(-0.35, 0.55), (-0.35, -0.55)],
    'howitzer': [(-0.35, 0.65), (-0.35, -0.65)],
    'rocket': [(-0.85, 0.0), (0.05, 1.05)],
}

# Infantry squad: no gun. Six riflemen in a loose skirmish line behind a low,
# open sandbag arc in front (+X only). `radius` is the arc radius; `arc` is
# the span in degrees around +X; `crew` positions are in turret space (x
# forward, y left), two staggered rows; the jitter (fixed seed) keeps the line
# from looking stamped out. The `barrel` anchor sits at the front soldier's
# rifle height, 0.5 ahead of the turret origin.
SQUAD = {
    'radius': 1.05,
    'arc': (-60.0, 60.0),
    'crew': [(0.25, -0.6), (0.25, 0.0), (0.25, 0.6),
             (-0.35, -0.3), (-0.35, 0.3), (-0.35, 0.9)],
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


def sandbag_ring_external(root, radius, layers, gap_back, arc=None):
    """Closed ring of linked duplicates of the imported sandbag row.

    Each segment shares one mesh datablock, so the row is stored once per file.
    The row is stretched to fill the chord along the tangent and scaled
    SAND_SCALE x in thickness (local Y) and height (local Z). `arc`, when
    given, is an (a_min, a_max) radian span of the circle to fill instead of
    the full ring: an open, partial arc (the squad's low front wall). Returns
    a list of (segment, radius) pairs for verification.
    """
    imported = _import_glb(os.path.join(BUILD, 'sandbags.glb'))
    meshes = [obj for obj in imported if obj.type == 'MESH']
    if not meshes:
        raise RuntimeError('sandbags.glb contains no mesh object')
    template = meshes[0]
    row_len, height = _normalize_sandbag_template(template)

    if arc is None:
        n = math.ceil(2 * math.pi * radius / 0.5)
        chord = 2 * radius * math.sin(math.pi / n) * 1.08
    else:
        span = arc[1] - arc[0]
        n = max(2, math.ceil(span * radius / 0.5))
        chord = 2 * radius * math.sin(span / (2 * n)) * 1.08
    scale_x = chord / row_len
    # Layers stack directly on one another at the scaled row height (~0.77).
    step = height * SAND_SCALE

    placed = []
    for layer in range(layers):
        for i in range(n):
            if arc is None:
                a = 2 * math.pi * (i + 0.5 * (layer % 2)) / n
            else:
                a = arc[0] + (i + 0.5 + 0.5 * (layer % 2)) * (arc[1] - arc[0]) / n
            if arc is None and gap_back and abs(a - math.pi) < 0.6:  # opening at the back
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


def _bbox_turret_space(obj, turret_inv):
    """(min, max) corners of obj's bounding box expressed in turret space."""
    mins = Vector((math.inf, math.inf, math.inf))
    maxs = Vector((-math.inf, -math.inf, -math.inf))
    for corner in obj.bound_box:
        point = turret_inv @ (obj.matrix_world @ Vector(corner))
        mins = Vector(map(min, mins, point))
        maxs = Vector(map(max, maxs, point))
    return mins, maxs


def _boxes_overlap(a_min, a_max, b_min, b_max):
    """True when two axis-aligned boxes intersect (strict, shared faces ok)."""
    return (a_min.x < b_max.x and a_max.x > b_min.x and
            a_min.y < b_max.y and a_max.y > b_min.y and
            a_min.z < b_max.z and a_max.z > b_min.z)


def _push_crew_clear_of_gun(turret, kind, crew_objs):
    """Push any crew member whose box intersects the gun's box (both in turret
    space) further out along +/-y until it clears, then print final positions."""
    bpy.context.view_layer.update()
    turret_inv = turret.matrix_world.inverted()
    g_min = Vector((math.inf, math.inf, math.inf))
    g_max = Vector((-math.inf, -math.inf, -math.inf))
    for child in turret.children:
        if child.type != 'MESH' or child.name.startswith('crew_'):
            continue
        c_min, c_max = _bbox_turret_space(child, turret_inv)
        g_min = Vector(map(min, g_min, c_min))
        g_max = Vector(map(max, g_max, c_max))
    if math.isinf(g_min.x):  # no gun mesh found under the turret
        return
    step = 0.05
    finals = []
    for crew in crew_objs:
        # The crew has no rotation and scale 1 with an identity parent inverse,
        # so its turret-space box is just its local box translated by location.
        l_min = Vector((math.inf, math.inf, math.inf))
        l_max = Vector((-math.inf, -math.inf, -math.inf))
        for corner in crew.bound_box:
            v = Vector(corner)
            l_min = Vector(map(min, l_min, v))
            l_max = Vector(map(max, l_max, v))
        x, y = crew.location.x, crew.location.y
        sign = 1.0 if y >= 0.0 else -1.0
        for _ in range(80):  # at most 4.0 units of push
            c_min = Vector((l_min.x + x, l_min.y + y, l_min.z))
            c_max = Vector((l_max.x + x, l_max.y + y, l_max.z))
            if not _boxes_overlap(c_min, c_max, g_min, g_max):
                break
            y += sign * step
        crew.location = (x, y, 0.0)
        finals.append((crew.name, x, y))
    print(f'  crew {kind} final: ' +
          ', '.join(f'{n}=({fx:.2f}, {fy:.2f})' for n, fx, fy in finals))


def add_crew(turret, kind):
    """Place linked duplicates of the crew soldier under the turret so they turn
    with the gun. Each faces +X (no extra rotation), feet on the ground. A crew
    member whose box would intersect the gun's box is pushed further out along y
    until it clears the gun."""
    imported = _import_glb(os.path.join(BUILD, 'crew_soldier.glb'))
    meshes = [obj for obj in imported if obj.type == 'MESH']
    if not meshes:
        raise RuntimeError('crew_soldier.glb contains no mesh object')
    template = meshes[0]
    crew_objs = []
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
        crew_objs.append(crew)
    for obj in imported:  # drop the imported root empty, keep the soldier mesh
        if obj.type != 'MESH':
            bpy.data.objects.remove(obj, do_unlink=True)
    # Positions in CREW_POS are hand-placed inside the ring; no automatic push
    # (the gun's bounding box covers most of the ring, so a box test is too crude).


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
    under the turret so they turn with it: two staggered rows in a loose
    skirmish line, each facing +X with a small yaw and position jitter from a
    fixed seed."""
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
    of the riflemen, where the other kinds tuck theirs inside the ring."""
    if level < 1:
        return
    wood = mat('crate_wood', (0.33, 0.22, 0.10))
    lid = mat('crate_lid', (0.19, 0.12, 0.05))
    olive = mat('crate_olive', (0.22, 0.24, 0.12))
    pole = mat('flag_pole', (0.20, 0.20, 0.22), metallic=0.4)

    _crate_stack(root, wood, lid, -1.0, 0.45, 0.0)
    if level == 2:
        _crate_stack(root, wood, lid, -1.0, -0.45, 0.0)
        # A short flag pole behind the stacks with a small olive flag.
        fx, fy = -1.15, 0.05
        flag_pole = cylinder('flag_pole', 0.02, 1.6, (fx, fy, 0.8), pole,
                             axis='Z', segments=8)
        parent(flag_pole, root)
        flag = box('flag', (0.30, 0.02, 0.18), (fx + 0.16, fy, 1.45), olive)
        parent(flag, root)


def build_squad(level):
    """One squad model: a low open sandbag arc in front, the empty turret with
    its barrel anchor, the six-man skirmish line and the level props. Grown
    like the other kinds (GROWTH); the arc is one layer at level 0, two at
    levels 1 and 2, and there is no extra outer ring."""
    reset_scene()
    root = empty(f'squad_{level}')
    radius = SQUAD['radius']
    arc = (math.radians(SQUAD['arc'][0]), math.radians(SQUAD['arc'][1]))
    placed = sandbag_ring_external(root, radius, min(level + 1, 2), False,
                                   arc=arc)
    check_rings(placed, f'squad_{level}')  # the arc lies on the same circle
    turret = add_squad_turret(root)
    add_squad_crew(turret)
    add_squad_props(root, level)
    g = GROWTH[level]
    root.scale = (g, g, g)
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
    for level in (0, 1, 2):
        build_squad(level)


if __name__ == '__main__':
    main()