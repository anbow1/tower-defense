# Blender model generation

3D models are generated with headless Blender Python scripts and exported as
`.glb` files to `public/models/`.

## Commands

- Build one model: `"C:\Program Files\Blender Foundation\Blender 5.2\blender.exe" --background --python tools\blender\infantry.py`
- Build all models: `npm run models` (set `BLENDER` env var to override the Blender path)

## Conventions

- Blender +X is the model front, +Z is up; the origin sits on the ground at the model center.
- Scale: real meters * 0.19. A model must fit 1.9 (X) x 1.5 (Y) x 1.4 (Z).
- Export with `bpy.ops.export_scene.gltf(..., export_format='GLB', export_yup=True, export_apply=True, use_selection=False)` via `common.export_glb(name)`.
- The root object is named exactly as the kind (e.g. `infantry`).
- A part that rotates to aim is an object named `turret` (origin on its rotation axis) parented to the root, with the gun tube as child object `barrel`.
- Materials: Principled BSDF, base color as linear RGB, no textures. Create them with `common.mat(name, rgb)`.
- Only `bpy`, `bmesh` and `mathutils` may be used. Shared helpers live in `common.py`.