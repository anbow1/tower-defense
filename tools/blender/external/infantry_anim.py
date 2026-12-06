"""Build the animated enemy infantry model: `public/models/infantry.glb`.

Source files (in `downloads/`):
- `infantry.glb`: rigged German soldier (Mixamo skeleton, bones suffixed with
  `_<digits>`), plus junk meshes (Cube, Icosphere), a camera and a light.
- `Shoot Rifle.fbx`: walk-while-aiming cycle with forward root motion.
- `Death From The Front.fbx`: death fall.

The two FBX animations live on a Mixamo armature whose rest pose is a T-pose
and whose armature space is Y-up (cm); the soldier's armature is Z-up in the
model's own units and its rest pose is an A-pose. Assigning the FBX actions
directly therefore produces wrong poses, so each action is retargeted bone by
bone: for every frame the FBX pose matrix is mapped into the soldier's armature
space (rotation Y-up -> Z-up, scaled by the hips-height ratio) and the local
channel that reproduces it is solved top-down. Only the hips keep location
keys (root motion / bob / fall); every other bone keeps rotation only, like
Mixamo intends.

Run it with:
    blender --background --python tools/blender/external/infantry_anim.py
"""

import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import import_external as ext  # noqa: E402  (_select, _shrink_images, _world_bounds)
from common import triangle_count  # noqa: E402

DOWNLOADS = os.path.join(HERE, 'downloads')
REPO = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
OUT_PATH = os.path.join(REPO, 'public', 'models', 'infantry.glb')

HIPS = 'mixamorig:Hips'
TARGET_HEIGHT = 0.34     # world height the game expects
YAW_DEG = 90.0           # soldier faces -Y after import; spin to face +X
MAX_TRIS = 5000
MAX_TEXTURE = 512
DEATH_DRIFT_LIMIT = 0.30  # fraction of height; more horizontal drift is cut


def log(*args):
    print(*args, flush=True)


def fail(message):
    log(f'error: {message}')
    raise SystemExit(1)


def bone_of(fcurve):
    path = fcurve.data_path
    return path.split('"')[1] if '"' in path else ''


def channel_bags(action):
    for layer in action.layers:
        for strip in layer.strips:
            for bag in strip.channelbags:
                yield bag


def action_frames(action):
    first, last = action.frame_range
    return [int(round(f)) for f in range(int(first), int(last) + 1)]


def topo_order(arm_data):
    """Bone list with every parent before its children."""
    order, seen = [], set()

    def visit(bone):
        if bone.name in seen:
            return
        seen.add(bone.name)
        if bone.parent:
            visit(bone.parent)
        order.append(bone)

    for bone in arm_data.bones:
        visit(bone)
    return order


def import_soldier():
    """Import the rigged soldier and drop junk objects; return the armature."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=os.path.join(DOWNLOADS, 'infantry.glb'))
    arm = next((o for o in bpy.data.objects if o.type == 'ARMATURE'), None)
    if arm is None:
        fail('infantry.glb contains no armature')
    for obj in list(bpy.data.objects):
        low = obj.name.lower()
        if obj.type in ('CAMERA', 'LIGHT') or low == 'cube' or 'icosphere' in low:
            log(f'deleting junk object {obj.name!r}')
            bpy.data.objects.remove(obj, do_unlink=True)
    return arm


def rename_bones(arm):
    """Strip the trailing `_<digits>` off bone names; fix vertex groups."""
    for bone in arm.data.bones:
        if bone.name[-1].isdigit() and '_' in bone.name:
            base = bone.name.rsplit('_', 1)[0]
            if base not in arm.data.bones:
                bone.name = base
    bone_names = {b.name for b in arm.data.bones}
    fixed = 0
    for mesh in (o for o in bpy.data.objects if o.type == 'MESH'):
        for group in mesh.vertex_groups:
            if group.name in bone_names:
                continue
            base = group.name.rsplit('_', 1)[0]
            if base in bone_names:
                try:
                    group.name = base
                    fixed += 1
                except (AttributeError, RuntimeError):
                    log(f'warning: could not rename vertex group {group.name!r}')
    log(f'renamed bones; vertex groups needing a manual fix: {fixed}')


def import_fbx_action(path, name):
    """Import an animation-only FBX; return (armature, action)."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    arm = next((o for o in new if o.type == 'ARMATURE'), None)
    if arm is None or arm.animation_data is None or arm.animation_data.action is None:
        fail(f'{path}: no animation found')
    arm.animation_data.action.name = name
    return arm, arm.animation_data.action


def mapping_matrix(fbx_arm, soldier_rest):
    """FBX armature space -> soldier armature space (rotation + scale)."""
    world = fbx_arm.matrix_world
    obj_scale = world.col[0].to_3d().length
    rot = (world.to_3x3() * (1.0 / obj_scale)).to_4x4()
    ratio = (soldier_rest[HIPS].to_translation().z
             / fbx_arm.data.bones[HIPS].head_local.y)
    log(f'fbx->soldier mapping: rotation rows '
        f'{[round(v, 3) for v in rot[1]] + [round(v, 3) for v in rot[2]]}, scale {ratio:.4f}')
    return Matrix.Scale(ratio, 4) @ rot


def retarget(fbx_arm, action, mapping, soldier_rest, order):
    """Solve the soldier's local channels that reproduce the FBX pose.

    Returns ({bone: {frame: quaternion}}, {HIPS: {frame: location}},
    {frame: hips world translation}).
    """
    rec_rot, rec_loc = {}, {}
    hips_world = {}
    # Bones the action does not animate keep their rest pose; seed the chain
    # with the rest matrices so children of unanimated bones solve correctly.
    pose_rec = {name: mat.copy() for name, mat in soldier_rest.items()}
    scene = bpy.context.scene
    for frame in action_frames(action):
        scene.frame_set(frame)
        depsgraph = bpy.context.evaluated_depsgraph_get()
        fbx_pose = fbx_arm.evaluated_get(depsgraph).pose.bones
        for bone in order:
            name = bone.name
            if name not in fbx_pose:
                continue
            target = mapping @ fbx_pose[name].matrix
            if bone.parent is None:
                rest_rel = soldier_rest[name]
                parent_pose = Matrix.Identity(4)
            else:
                parent_name = bone.parent.name
                rest_rel = (soldier_rest[parent_name].inverted()
                            @ soldier_rest[name])
                parent_pose = pose_rec[parent_name]
            local = (rest_rel.inverted() @ parent_pose.inverted() @ target)
            quat = local.to_quaternion()
            if name == HIPS:
                loc = local.to_translation()
            else:
                loc = Vector((0.0, 0.0, 0.0))  # Mixamo only rotates limbs
            pose_rec[name] = (parent_pose @ rest_rel
                              @ Matrix.LocRotScale(loc, quat, local.to_scale()))
            rec_rot.setdefault(name, {})[frame] = quat
            rec_loc.setdefault(name, {})[frame] = loc
            if name == HIPS:
                hips_world[frame] = pose_rec[name].to_translation().copy()
    return rec_rot, rec_loc, hips_world


def vertical_loc_axes(arm):
    """Index of the hips location component that points world-up.

    The hips location lives in the hips bone frame; the parent chain cancels
    out, so the world direction of component i is the hips rest rotation
    applied to the unit axis.
    """
    rot = arm.data.bones[HIPS].matrix_local.to_quaternion()
    dirs = [rot @ Vector(c) for c in
            ((1, 0, 0), (0, 1, 0), (0, 0, 1))]
    vertical = max(range(3), key=lambda i: abs(dirs[i].z))
    return vertical, dirs


def rewrite_action(action, rec_rot, rec_loc, soldier_names, keep_loc_axes):
    """Push solved values into the action; drop foreign bones and unused hips
    location curves."""
    dropped = 0
    for bag in channel_bags(action):
        for fcurve in list(bag.fcurves):
            name = bone_of(fcurve)
            if name not in soldier_names:
                bag.fcurves.remove(fcurve)
                dropped += 1
                continue
            if fcurve.data_path.endswith('rotation_quaternion'):
                if name not in rec_rot:
                    bag.fcurves.remove(fcurve)
                    dropped += 1
                    continue
                for point in fcurve.keyframe_points:
                    frame = int(round(point.co[0]))
                    point.co[1] = rec_rot[name][frame][fcurve.array_index]
            elif name == HIPS and fcurve.data_path.endswith('location'):
                if fcurve.array_index not in keep_loc_axes:
                    bag.fcurves.remove(fcurve)
                    dropped += 1
                else:
                    for point in fcurve.keyframe_points:
                        frame = int(round(point.co[0]))
                        point.co[1] = rec_loc[HIPS][frame][fcurve.array_index]
    log(f'{action.name}: dropped {dropped} fcurves (foreign bones / hips axes)')


def join_body():
    """Join the soldier's meshes into one object named `body`."""
    meshes = [o for o in bpy.data.objects if o.type == 'MESH']
    if not meshes:
        fail('no meshes left on the soldier')
    ext._select(meshes)
    bpy.ops.object.join()
    body = bpy.context.view_layer.objects.active
    body.name = 'body'
    return body


def decimate(body, max_tris):
    """Collapse the base mesh (above the armature modifier) to ~max_tris."""
    before = triangle_count()
    if before <= max_tris:
        return before, before
    modifier = body.modifiers.new('Decimate', 'DECIMATE')
    modifier.decimate_type = 'COLLAPSE'
    modifier.ratio = max_tris / before
    body.modifiers.move(len(body.modifiers) - 1, 0)  # above the armature mod
    ext._select([body])
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    return before, triangle_count()


def build_root(arm, body, height, z_min):
    """Root empty `infantry`: scale to TARGET_HEIGHT, feet on z=0, face +X."""
    scale = TARGET_HEIGHT / height
    # detach the armature from the importer's wrapper empties, then drop them
    ext._select([arm])
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    for obj in list(bpy.data.objects):
        if obj.type == 'EMPTY':
            bpy.data.objects.remove(obj, do_unlink=True)
    root = bpy.data.objects.new('infantry', None)
    bpy.context.scene.collection.objects.link(root)
    root.rotation_euler = (0.0, 0.0, math.radians(YAW_DEG))
    root.scale = (scale, scale, scale)
    root.location = (0.0, 0.0, -scale * z_min)
    arm.parent = root
    arm.matrix_parent_inverse = Matrix.Identity(4)
    return root, scale


def add_nla(arm, actions):
    """One muted NLA track per action so the exporter sees both."""
    arm.animation_data_create()
    for name, action in actions:
        track = arm.animation_data.nla_tracks.new()
        track.name = name
        strip = track.strips.new(name, int(action.frame_range[0]), action)
        if action.slots:
            strip.action_slot = action.slots[0]
        track.mute = True
    walk = dict(actions)['walk']
    arm.animation_data.action = walk
    if walk.slots:
        arm.animation_data.action_slot = walk.slots[0]


def export(action_names):
    props = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
    for required in ('export_animations', 'export_animation_mode', 'export_skins'):
        if required not in props:
            fail(f'glTF exporter has no {required!r} property')
    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT_PATH,
        export_format='GLB',
        export_yup=True,
        export_apply=False,  # keep the skin live; decimate is already baked
        export_animations=True,
        export_animation_mode='ACTIONS',
        export_skins=True,
        export_image_format='JPEG',
        export_jpeg_quality=85,
        use_selection=False,
    )
    log(f'exported {OUT_PATH} with animations {action_names}')


def main():
    arm = import_soldier()
    rename_bones(arm)
    soldier_names = {b.name for b in arm.data.bones}
    soldier_rest = {b.name: b.matrix_local.copy() for b in arm.data.bones}
    order = topo_order(arm.data)
    log(f'soldier bones: {len(soldier_names)}')

    walk_arm, walk = import_fbx_action(
        os.path.join(DOWNLOADS, 'Shoot Rifle.fbx'), 'walk')
    death_arm, death = import_fbx_action(
        os.path.join(DOWNLOADS, 'Death From The Front.fbx'), 'death')
    mapping = mapping_matrix(walk_arm, soldier_rest)

    vertical, dirs = vertical_loc_axes(arm)
    log(f'hips location: vertical component {vertical}, '
        f'world dirs {[tuple(round(v, 2) for v in d) for d in dirs]}')

    walk_rot, walk_loc, _ = retarget(
        walk_arm, walk, mapping, soldier_rest, order)
    death_rot, death_loc, death_world = retarget(
        death_arm, death, mapping, soldier_rest, order)

    # walk: keep only the vertical hips component (walk in place, keep bob)
    rewrite_action(walk, walk_rot, walk_loc, soldier_names, {vertical})

    # death: keep hips motion but cut horizontal drift over 30% of height
    body_meshes = [o for o in bpy.data.objects if o.type == 'MESH']
    mins, maxs = ext._world_bounds(body_meshes)
    height = maxs.z - mins.z
    drift = max(
        max(p.x for p in death_world.values()) - min(p.x for p in death_world.values()),
        max(p.y for p in death_world.values()) - min(p.y for p in death_world.values()),
    )
    log(f'death horizontal drift {drift:.2f} vs {DEATH_DRIFT_LIMIT * height:.2f} '
        f'(30% of height {height:.2f})')
    death_keep = {vertical} if drift > DEATH_DRIFT_LIMIT * height else {0, 1, 2}
    rewrite_action(death, death_rot, death_loc, soldier_names, death_keep)

    for fbx in (walk_arm, death_arm):
        bpy.data.objects.remove(fbx, do_unlink=True)

    body = join_body()
    tris_before, tris_after = decimate(body, MAX_TRIS)
    ext._shrink_images(MAX_TEXTURE)

    root, scale = build_root(arm, body, height, mins.z)
    bpy.context.view_layer.update()
    # measure in the rest pose, before any action is assigned; the evaluated
    # copy carries the fresh parent transform
    depsgraph = bpy.context.evaluated_depsgraph_get()
    mins2, maxs2 = ext._world_bounds([body.evaluated_get(depsgraph)])
    add_nla(arm, (('walk', walk), ('death', death)))
    export(('walk', 'death'))
    log(f'bones: {len(arm.data.bones)}')
    for action in (walk, death):
        first, last = action.frame_range
        log(f'action {action.name!r}: frames {int(first)}..{int(last)}')
    log(f'triangles: {tris_before} -> {tris_after}')
    log(f'final height: {maxs2.z - mins2.z:.4f} (feet z {mins2.z:.4f})')
    log(f'file size: {os.path.getsize(OUT_PATH) / 1024 / 1024:.2f} MB')


if __name__ == '__main__':
    main()