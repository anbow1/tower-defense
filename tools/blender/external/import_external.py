"""Turn a downloaded 3D model into a game-ready .glb.

`models.json` next to this script lists every external model by game key. For
each key the script imports the source file (.glb, .gltf, .fbx or .obj), bakes
the project conventions into it and exports `public/models/<key>.glb`:

- front points to +X, up is +Z, the origin sits on the ground at the center,
- the model is scaled so its X extent equals the configured `length`,
- an optional `scale` [sx, sy, sz] then multiplies the size per axis (for
  models whose proportions have to change, e.g. a wall that is 2 units long
  but only 0.55 high),
- the root object is named exactly like the key,
- an object named `turret` (origin on its rotation axis) with a `barrel` child.

It also regenerates `public/models/CREDITS.md` from the `credit` fields.

Run it with:
    blender --background --python tools/blender/external/import_external.py -- <key> [<key> ...]
    blender --background --python tools/blender/external/import_external.py -- --all
"""

import json
import math
import os
import sys
import traceback
from array import array

import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

from common import (  # noqa: E402
    empty, join, parent, reset_scene, triangle_count)

# Longest image side kept in the exported .glb unless a models.json entry
# overrides it with "maxTexture"; bigger images are downscaled.
DEFAULT_MAX_TEXTURE = 1024
# JPEG quality passed to the glTF exporter when textures go out as JPEG.
JPEG_QUALITY = 85
# Formats accepted for the per-entry "imageFormat" field.
IMAGE_FORMATS = ('AUTO', 'JPEG', 'WEBP')


def _fail(message):
    """Report message on stderr and leave Blender with exit code 1."""
    print(f'error: {message}', file=sys.stderr)
    raise SystemExit(1)


def _load_config():
    """Read models.json next to this script."""
    path = os.path.join(HERE, 'models.json')
    with open(path, encoding='utf-8') as handle:
        return json.load(handle)


def _select(objects):
    """Make objects the only selection, the first one active."""
    bpy.ops.object.select_all(action='DESELECT')
    for obj in objects:
        obj.select_set(True)
    if objects:
        bpy.context.view_layer.objects.active = objects[0]


def _apply_transforms(objects):
    """Bake location, rotation and scale into the mesh data of every object."""
    _select(objects)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def _import(path):
    """Import path with the operator that matches its extension."""
    extension = os.path.splitext(path)[1].lower()
    if extension in ('.glb', '.gltf'):
        bpy.ops.import_scene.gltf(filepath=path)
    elif extension == '.fbx':
        bpy.ops.import_scene.fbx(filepath=path)
    elif extension == '.obj':
        bpy.ops.wm.obj_import(filepath=path)
    else:
        _fail(f'unsupported file type {extension!r}: {path}')


def _exclude(needles):
    """Delete mesh objects whose name contains any needle (case-insensitive)."""
    needles = [n.lower() for n in needles if n]
    if not needles:
        return
    for obj in list(bpy.data.objects):
        if obj.type != 'MESH':
            continue
        low = obj.name.lower()
        if any(n in low for n in needles):
            print(f'excluding {obj.name}')
            bpy.data.objects.remove(obj, do_unlink=True)


def _drop_tiny_meshes():
    """Delete mesh objects with 2 or fewer triangles, e.g. stray ground planes."""
    for obj in list(bpy.data.objects):
        if obj.type != 'MESH':
            continue
        mesh = obj.data
        mesh.calc_loop_triangles()
        tris = len(mesh.loop_triangles)
        if tris <= 2:
            print(f'dropping tiny mesh {obj.name} ({tris} triangles)')
            bpy.data.objects.remove(obj, do_unlink=True)


def _apply_armatures(meshes, pose):
    """Set pose-bone rotations, then bake every armature modifier into its mesh.

    Runs before non-mesh objects (armatures) are deleted so the pose sticks.
    The modifier is applied even when no `pose` is given, otherwise the mesh
    would snap back to its bind pose once the armature is removed.
    """
    if pose:
        for obj in bpy.data.objects:
            if obj.type != 'ARMATURE':
                continue
            for needle, deltas in pose.items():
                for pbone in obj.pose.bones:
                    if needle in pbone.name:  # case-sensitive substring match
                        pbone.rotation_mode = 'XYZ'
                        pbone.rotation_euler = (
                            pbone.rotation_euler[0] + math.radians(deltas[0]),
                            pbone.rotation_euler[1] + math.radians(deltas[1]),
                            pbone.rotation_euler[2] + math.radians(deltas[2]),
                        )
    for obj in meshes:
        for mod in list(obj.modifiers):
            if mod.type == 'ARMATURE':
                _select([obj])
                bpy.ops.object.modifier_apply(modifier=mod.name)


def _bake_animation_pose():
    """Advance the scene to the first frame of any armature action.

    Baking an armature modifier captures the pose at the current frame, so a
    rigged model whose pose lives in its action must have the action evaluated
    first, or the mesh would be baked in its bind pose.
    """
    for obj in bpy.data.objects:
        if obj.type != 'ARMATURE' or not obj.animation_data:
            continue
        action = obj.animation_data.action
        if action is None:
            continue
        bpy.context.scene.frame_set(int(action.frame_range[0]) + 1)
        return


def _prepare(cfg):
    """Unparent, bake transforms, drop non-mesh objects; return the meshes."""
    meshes = [obj for obj in bpy.data.objects if obj.type == 'MESH']
    if not meshes:
        _fail('the imported file contains no mesh objects')
    for obj in meshes:
        obj.hide_viewport = False
        obj.hide_render = False
        try:
            obj.hide_set(False)
        except RuntimeError:
            pass  # not in the current view layer, nothing to unhide
    _bake_animation_pose()
    _apply_armatures(meshes, cfg.get('pose') or {})
    _select(meshes)
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    _apply_transforms(meshes)
    for obj in list(bpy.data.objects):
        if obj.type != 'MESH':
            bpy.data.objects.remove(obj, do_unlink=True)
    return [obj for obj in bpy.data.objects if obj.type == 'MESH']


def _needles(value):
    """Normalise a models.json turret/barrel field to a list of needles.

    The field is one string or a list of strings. A needle that starts with
    '=' has to equal the whole object name, which keeps a short name such as
    'Object_4' from also picking up 'Object_40'.
    """
    if not value:
        return []
    if isinstance(value, str):
        value = [value]
    return [str(needle).lower() for needle in value if needle]


def _matches(name, needles):
    """True when the already lowercased object `name` matches any needle."""
    for needle in needles:
        if needle.startswith('='):
            if name == needle[1:]:
                return True
        elif needle in name:
            return True
    return False


def _group(meshes, cfg):
    """Split meshes by name into (turret, barrel, body) object lists."""
    turret_needles = _needles(cfg.get('turret'))
    barrel_needles = _needles(cfg.get('barrel'))
    groups = ([], [], [])
    for obj in meshes:
        name = obj.name.lower()
        # The barrel needle comes first: a part called e.g. "Turret_Barrel" is
        # the gun tube, not the turret it sits on.
        if _matches(name, barrel_needles):
            groups[1].append(obj)
        elif _matches(name, turret_needles):
            groups[0].append(obj)
        else:
            groups[2].append(obj)
    return groups


def _join(objects, name):
    """Join a group into one object called name; None when it is empty."""
    if not objects:
        return None
    if len(objects) == 1:
        objects[0].name = name
        return objects[0]
    return join(objects, name)


def _rotate(objects, degrees):
    """Spin every object around the world Z axis by degrees."""
    spin = Matrix.Rotation(math.radians(degrees), 4, 'Z')
    for obj in objects:
        obj.matrix_world = spin @ obj.matrix_world


def _rotate_euler(objects, degrees):
    """Rotate every object about the world origin by an XYZ Euler angle."""
    rx, ry, rz = (math.radians(d) for d in degrees)
    rot = (Matrix.Rotation(rz, 4, 'Z') @ Matrix.Rotation(ry, 4, 'Y')
           @ Matrix.Rotation(rx, 4, 'X'))
    for obj in objects:
        obj.matrix_world = rot @ obj.matrix_world


def _world_bounds(objects):
    """World-space (min, max) corner over the bounding boxes of objects."""
    mins, maxs = Vector((math.inf, math.inf, math.inf)), Vector((-math.inf, -math.inf, -math.inf))
    for obj in objects:
        for corner in obj.bound_box:
            point = obj.matrix_world @ Vector(corner)
            mins = Vector(map(min, mins, point))
            maxs = Vector(map(max, maxs, point))
    return mins, maxs


def _fit(objects, axis, target):
    """Scale so the `axis` extent is `target`, then center on X/Y and ground on Z."""
    mins, maxs = _world_bounds(objects)
    extent = maxs - mins
    span = getattr(extent, axis)
    if span <= 0.0:
        _fail(f'the model has no extent along {axis.upper()}, cannot scale it')
    scale = target / span
    for obj in objects:
        obj.matrix_world = Matrix.Scale(scale, 4) @ obj.matrix_world
    mins, maxs = _world_bounds(objects)
    offset = Vector((-(mins.x + maxs.x) / 2, -(mins.y + maxs.y) / 2, -mins.z))
    for obj in objects:
        obj.matrix_world = Matrix.Translation(offset) @ obj.matrix_world


def _scale_parts(objects, scale):
    """Multiply the world transform by a per-axis (sx, sy, sz) scale.

    Runs after `_fit`, so the axis the model was fitted to keeps its target
    size when its factor is 1.0 and the other axes can be stretched or
    squashed to reach a height or thickness the source model does not have.
    The scale is about the world origin, which `_fit` has already put at the
    centre of the model in X/Y with its bottom on Z=0, so the model stays
    centred and grounded.
    """
    if not isinstance(scale, (list, tuple)) or len(scale) != 3:
        _fail(f'"scale" must be [sx, sy, sz], got {scale!r}')
    try:
        factors = tuple(float(value) for value in scale)
    except (TypeError, ValueError):
        _fail(f'"scale" must be three numbers, got {scale!r}')
    if any(factor <= 0.0 for factor in factors):
        _fail(f'"scale" factors must be positive, got {scale!r}')
    scaling = Matrix.Diagonal((factors[0], factors[1], factors[2], 1.0))
    for obj in objects:
        obj.matrix_world = scaling @ obj.matrix_world


def _decimate(objects, max_tris):
    """Collapse the meshes until they fit max_tris; return the counts."""
    before = triangle_count()
    if max_tris <= 0 or before <= max_tris:
        return before, before
    ratio = max_tris / before
    for obj in objects:
        modifier = obj.modifiers.new('Decimate', 'DECIMATE')
        modifier.decimate_type = 'COLLAPSE'
        modifier.ratio = ratio
        _select([obj])
        bpy.ops.object.modifier_apply(modifier=modifier.name)
    return before, triangle_count()


def _shrink_images(max_side):
    """Downscale every image whose longest side is over max_side, keeping aspect.

    After scaling, image.pack() re-packs the scaled pixels. Images imported
    from a .glb carry their original packed data, which the exporter would
    otherwise write out instead of the scaled copy.
    """
    for image in bpy.data.images:
        width, height = image.size
        longest = max(width, height)
        if longest <= max_side:
            continue
        factor = max_side / longest
        try:
            image.scale(max(1, round(width * factor)), max(1, round(height * factor)))
        except RuntimeError:
            continue  # generated or locked image, nothing to rescale
        try:
            image.pack()
        except RuntimeError:
            pass  # e.g. generated image; the exporter still uses the pixels


def _images_reachable(socket):
    """Every image texture whose output reaches `socket`, followed backwards
    through any number of intermediate nodes. De-duplicated, encounter order."""
    images = []
    seen = set()
    stack = [socket]
    visited = set()
    while stack:
        current = stack.pop()
        if id(current) in visited:
            continue
        visited.add(id(current))
        for link in current.links:
            src = link.from_node
            if src.type == 'TEX_IMAGE' and src.image is not None:
                if src.image.name not in seen:
                    seen.add(src.image.name)
                    images.append(src.image)
            for inp in src.inputs:
                stack.append(inp)
    return images


def _brighten_image(image, factor):
    """Multiply the RGB of every pixel by `factor`, clamp to 1, leave alpha
    alone. Uses foreach_get/foreach_set on a flat array (no numpy, no slow
    list() copy), then re-packs so the exporter writes the brightened pixels."""
    count = len(image.pixels)
    if count <= 0:
        return
    width, height = image.size
    stride = count // (width * height) if width and height else 4
    channels = min(3, stride)
    buf = array('f', [0.0]) * count
    image.pixels.foreach_get(buf)
    for i in range(0, count, stride):
        for c in range(channels):
            value = buf[i + c] * factor
            buf[i + c] = value if value < 1.0 else 1.0
    image.pixels.foreach_set(buf)
    image.update()
    try:
        image.pack()
    except RuntimeError:
        pass  # generated image; the exporter still uses the in-memory pixels


def _brighten_base_colors(meshes, factor):
    """Brighten every base-color texture used by `meshes` by `factor`.

    For each Principled BSDF node the images feeding its Base Color input
    (followed through intermediate nodes) get their pixels multiplied; when the
    input has no image its default_value RGB is multiplied instead. Shared
    images are brightened once. Prints one line per brightened image."""
    done = set()
    defaults = 0
    for obj in meshes:
        for slot in obj.material_slots:
            material = slot.material
            node_tree = material.node_tree if material is not None else None
            if node_tree is None:
                continue
            for node in node_tree.nodes:
                if node.type != 'BSDF_PRINCIPLED':
                    continue
                base = node.inputs.get('Base Color')
                if base is None:
                    continue
                images = _images_reachable(base)
                for image in images:
                    if image.name in done:
                        continue
                    done.add(image.name)
                    _brighten_image(image, factor)
                    print(f'brightened {image.name} x{factor:g}')
                if not images and not base.links:
                    color = base.default_value
                    base.default_value = (
                        min(color[0] * factor, 1.0),
                        min(color[1] * factor, 1.0),
                        min(color[2] * factor, 1.0),
                        color[3],
                    )
                    defaults += 1
    if defaults:
        print(f'brightened {defaults} base color default value(s) x{factor:g}')


def _srgb_to_linear(channel):
    """Convert one sRGB channel in [0,1] to linear light."""
    if channel <= 0.04045:
        return channel / 12.92
    return ((channel + 0.055) / 1.055) ** 2.4


def _hex_to_linear(hex_color):
    """'#rrggbb' (sRGB) to a linear (r, g, b) tuple for Principled BSDF."""
    text = hex_color.lstrip('#')
    channels = (int(text[0:2], 16) / 255.0, int(text[2:4], 16) / 255.0,
                int(text[4:6], 16) / 255.0)
    return tuple(_srgb_to_linear(c) for c in channels)


def _recolor(meshes, entries):
    """Recolor materials matching `match` (substring of material or object name,
    case-insensitive) to a flat base color.

    Each entry is {"match": str, "color": "#rrggbb", "metallic"?: float,
    "roughness"?: float}. The sRGB hex is converted to linear light because
    Principled BSDF default values are linear. Any image linked to the Base
    Color input is unlinked first so the flat color shows. Metallic/roughness
    are set when present in the entry."""
    for entry in entries:
        match = (entry.get('match') or '').lower()
        if not match:
            continue
        color = _hex_to_linear(entry.get('color') or '#ffffff')
        metallic = entry.get('metallic')
        roughness = entry.get('roughness')
        for obj in meshes:
            obj_low = obj.name.lower()
            for slot in obj.material_slots:
                material = slot.material
                if material is None:
                    continue
                if match not in material.name.lower() and match not in obj_low:
                    continue
                node_tree = material.node_tree
                if node_tree is None:
                    continue
                for node in node_tree.nodes:
                    if node.type != 'BSDF_PRINCIPLED':
                        continue
                    base = node.inputs.get('Base Color')
                    if base is not None:
                        for link in list(base.links):
                            node_tree.links.remove(link)
                        base.default_value = (color[0], color[1], color[2], 1.0)
                    if metallic is not None and 'Metallic' in node.inputs:
                        node.inputs['Metallic'].default_value = float(metallic)
                    if roughness is not None and 'Roughness' in node.inputs:
                        node.inputs['Roughness'].default_value = float(roughness)
                print(f'recolored {material.name} -> {entry.get("color")}')


def _set_origin_at_muzzle(barrel):
    """Move the barrel object's origin to the muzzle: the centre of the
    vertices at the front (+X) tip of the gun tube. The game reads the barrel
    node's world position as the point where muzzle flash and tracers start."""
    mesh = barrel.data
    points = [barrel.matrix_world @ Vector(v.co) for v in mesh.vertices]
    if not points:
        return
    min_x = min(p.x for p in points)
    max_x = max(p.x for p in points)
    tip = [p for p in points if p.x >= max_x - (max_x - min_x) * 1e-3]
    if not tip:
        return
    centre = sum(tip, Vector()) / len(tip)
    bpy.context.scene.cursor.location = centre
    _select([barrel])
    bpy.ops.object.origin_set(type='ORIGIN_CURSOR')


def _assemble(body, turret, barrel, out_name):
    """Create the root empty and parent the parts to it; return the root."""
    root = empty(out_name)
    if body is not None:
        parent(body, root)
    if turret is not None:
        # Origin on the turret ring so the game can spin it around Z.
        mins, maxs = _world_bounds([turret])
        bpy.context.scene.cursor.location = (
            (mins.x + maxs.x) / 2, (mins.y + maxs.y) / 2, mins.z)
        _select([turret])
        bpy.ops.object.origin_set(type='ORIGIN_CURSOR')
        parent(turret, root)
    if barrel is not None:
        _set_origin_at_muzzle(barrel)
        parent(barrel, turret if turret is not None else root)
    return root


def _warn_missing(key, part, needles, group):
    """Warn when a turret/barrel needle matches no mesh; carry on without it."""
    needles = _needles(needles)
    if needles and not group:
        print(f'warning: {key}: no mesh matches {part} {needles!r}, '
              f'continuing without it', file=sys.stderr)


def _export_glb(name, out_dir, parts, image_format='JPEG'):
    """Export the parts to <repo>/<out_dir>/<name>.glb, like common.export_glb."""
    repo = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
    out_dir = os.path.normpath(os.path.join(repo, out_dir))
    os.makedirs(out_dir, exist_ok=True)
    path = os.path.join(out_dir, f'{name}.glb')
    mins, maxs = _world_bounds(parts)
    extent = maxs - mins
    print(f'exporting {name}: {triangle_count()} triangles, '
          f'bounds {extent.x:.3f} x {extent.y:.3f} x {extent.z:.3f}')
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format='GLB',
        export_yup=True,
        export_apply=True,
        use_selection=False,
        export_image_format=image_format,
        export_jpeg_quality=JPEG_QUALITY,
    )
    return path


def process(key, cfg):
    """Import one models.json entry and export <outDir>/<out>.glb."""
    if 'file' not in cfg:
        _fail(f'{key}: models.json entry has no "file"')
    has_length = 'length' in cfg
    has_height = 'height' in cfg
    if not has_length and not has_height:
        _fail(f'{key}: models.json entry needs "length" or "height"')
    # Exactly one is required; when both are given, height wins.
    if has_height:
        fit_axis, fit_target = 'z', float(cfg['height'])
    else:
        fit_axis, fit_target = 'x', float(cfg['length'])
    source = os.path.normpath(os.path.join(HERE, cfg['file']))
    if not os.path.isfile(source):
        _fail(f'{key}: source file not found: {source}')
    max_texture = int(cfg.get('maxTexture') or DEFAULT_MAX_TEXTURE)
    if max_texture <= 0:
        _fail(f'{key}: maxTexture must be a positive number of pixels')
    image_format = cfg.get('imageFormat') or 'JPEG'
    if image_format not in IMAGE_FORMATS:
        _fail(f'{key}: imageFormat must be one of {", ".join(IMAGE_FORMATS)}, '
              f'got {image_format!r}')
    reset_scene()
    _import(source)
    _exclude(cfg.get('exclude') or [])
    _drop_tiny_meshes()
    meshes = _prepare(cfg)
    if cfg.get('recolor'):
        _recolor(meshes, cfg['recolor'])
    turret_group, barrel_group, body_group = _group(meshes, cfg)
    _warn_missing(key, 'turret', cfg.get('turret'), turret_group)
    _warn_missing(key, 'barrel', cfg.get('barrel'), barrel_group)
    body = _join(body_group, 'body')
    turret = _join(turret_group, 'turret')
    barrel = _join(barrel_group, 'barrel')
    parts = [part for part in (body, turret, barrel) if part is not None]
    if not parts:
        _fail(f'{key}: no mesh objects left after the import')
    if cfg.get('rotate'):
        _rotate_euler(parts, cfg['rotate'])
    _rotate(parts, cfg.get('yaw', 0))
    _fit(parts, fit_axis, fit_target)
    if cfg.get('scale'):
        _scale_parts(parts, cfg['scale'])
    _apply_transforms(parts)
    tris_before, tris_after = _decimate(parts, cfg.get('maxTris') or 0)
    _shrink_images(max_texture)
    brighten = cfg.get('brighten')
    if brighten:
        _brighten_base_colors(parts, float(brighten))
    out_name = cfg.get('out') or key
    _assemble(body, turret, barrel, out_name)
    _export_glb(out_name, cfg.get('outDir') or 'public/models', parts,
                image_format=image_format)
    mins, maxs = _world_bounds(parts)
    extent = maxs - mins
    print(f'{key}: {tris_before} -> {tris_after} triangles, '
          f'size {extent.x:.3f} x {extent.y:.3f} x {extent.z:.3f}')


def _write_credits(config):
    """Regenerate public/models/CREDITS.md from models.json, minus selftest."""
    repo = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
    path = os.path.join(repo, 'public', 'models', 'CREDITS.md')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    lines = [f'- {key}: {cfg.get("credit", "")}'
             for key, cfg in config.items() if key != 'selftest']
    with open(path, 'w', encoding='utf-8') as handle:
        for line in lines:
            handle.write(line + '\n')


def _keys(config):
    """Model keys from the command line, or every key for --all."""
    args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    if not args:
        _fail('usage: ... --python import_external.py -- <key> [<key> ...] | --all')
    if '--all' in args:
        # The selftest entry is a smoke test run by key on demand; --all must
        # not write public/models/selftest.glb as a stray model file.
        return [key for key in config if not key.startswith('selftest')]
    unknown = [key for key in args if key not in config]
    if unknown:
        _fail(f'unknown model key(s): {", ".join(unknown)}; known: {", ".join(config)}')
    return args


def main():
    config = _load_config()
    failed = 0
    for key in _keys(config):
        try:
            process(key, config[key])
        except SystemExit:
            # _fail() already printed the reason; carry on with the next key.
            failed += 1
        except Exception:
            failed += 1
            print(f'error while importing {key}:', file=sys.stderr)
            traceback.print_exc()
    _write_credits(config)
    if failed:
        _fail(f'{failed} model(s) failed')


if __name__ == '__main__':
    main()