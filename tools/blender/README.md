# Blender model generation

3D models are generated with headless Blender Python scripts and exported as
`.glb` files to `public/models/`.

## Commands

- Build one model: `"C:\Program Files\Blender Foundation\Blender 5.2\blender.exe" --background --python tools\blender\<script>.py`
- Build all models: `npm run models` (set `BLENDER` env var to override the Blender path)

`npm run models` runs, in order: `wire.py` (the only procedural model still
built from scratch), then the external model scripts
(`external/import_external.py --all`, `external/towers_external.py`,
`external/infantry_anim.py`). The external scripts need the downloaded source
models in `tools/blender/external/downloads/` (not in git); if that folder is
missing they are skipped with a notice instead of failing.

The old procedural scripts (`infantry.py`, `tanks.py`, `halftrack.py`,
`motorcycle.py`, `artillery.py`, `towers.py`) are kept only as fallbacks and
are **no longer run** by `npm run models`; the external models replaced them.
They can still be run by hand with the one-model command above, e.g.
`blender --background --python tools\blender\tanks.py`.

## Conventions

- Blender +X is the model front, +Z is up; the origin sits on the ground at the model center.
- Scale: real meters * 0.19. A model must fit 1.9 (X) x 1.5 (Y) x 1.4 (Z).
- Export with `bpy.ops.export_scene.gltf(..., export_format='GLB', export_yup=True, export_apply=True, use_selection=False)` via `common.export_glb(name)`.
- The root object is named exactly as the kind (e.g. `infantry`).
- A part that rotates to aim is an object named `turret` (origin on its rotation axis) parented to the root, with the gun tube as child object `barrel`.
- Materials: Principled BSDF, base color as linear RGB, no textures. Create them with `common.mat(name, rgb)`.
- Only `bpy`, `bmesh` and `mathutils` may be used. Shared helpers live in `common.py`.

## External models

Downloaded models (for example from Sketchfab) are imported and normalised by
`tools/blender/external/import_external.py`, which follows the same conventions
as the generated models.

1. Put the downloaded file in `tools/blender/external/downloads/` (kept out of git).
2. Add an entry to `tools/blender/external/models.json`, keyed by the game model
   key. Required: `file` (path relative to that json) and exactly one of
   `length` (wanted size along X in game units) or `height` (wanted size along Z);
   if both are given, `height` wins. Also `yaw` (degrees around Z so the front
   points to +X), `maxTris` (triangle budget), `credit` (author, license, URL).

   Optional fields:
   - `turret` / `barrel`: case-insensitive substrings of the object names for the
     parts that aim. If one is set but no mesh matches it, a warning is printed and
     the model is built without that part.
   - `exclude`: list of case-insensitive substrings; mesh objects whose name
     contains any of them are deleted right after import.
   - `rotate`: `[x, y, z]` Euler degrees applied to the whole model about the world
     origin before `yaw`, for models delivered tilted.
   - `pose`: map of bone-name substring (case-sensitive) to `[x, y, z]` degrees,
     added to the matching pose bones of every armature before the armature
     modifiers are baked into the mesh. Rigged models always get their armature
     modifiers applied, posed or not.
   - `outDir`: output directory relative to the repo root (default `public/models`);
     the folder is created if missing.
   - `maxTexture`: longest image side in pixels kept in the output; bigger
     textures are downscaled to fit (default 1024). Small on-screen props like
     infantry can go lower, e.g. 512.
   - `imageFormat`: texture format written by the glTF exporter: `JPEG`
     (default, smallest files, no alpha channel), `WEBP` (keeps alpha, smaller
     than PNG) or `AUTO` (exporter decides, e.g. PNG when alpha is present).
     JPEG quality is fixed at 85.

   Mesh objects with 2 or fewer triangles (stray ground planes) are always deleted.
3. Run `"C:\Program Files\Blender Foundation\Blender 5.2\blender.exe" --background --python tools\blender\external\import_external.py -- <key>`
   (or `-- --all` for every entry; `--all` skips the `selftest` entry). It
   writes `<outDir>/<key>.glb` (default `public/models/<key>.glb`) and
   regenerates `public/models/CREDITS.md`.
4. Check the result in the game: right size, right way up, front to +X, turret
   turning around the right point.

Keep the credit line. A CC-BY license requires attribution, and `CREDITS.md` is
where it lives.