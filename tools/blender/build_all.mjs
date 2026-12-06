// Build every game model with headless Blender. Usage: npm run models
// (or BLENDER=/path/to/blender).
//
// What runs, in order:
// - wire.py: the only procedural model still built from scratch.
// - external/import_external.py --all, external/towers_external.py and
//   external/infantry_anim.py: the models made from the downloaded source
//   models in tools/blender/external/downloads/ (not in git). When that
//   folder is missing they are skipped with a notice instead of failing,
//   so a fresh clone still builds wire.glb.
//
// The other procedural scripts (infantry.py, tanks.py, ...) are kept only as
// fallbacks and are no longer run here; they can still be run by hand.
// See tools/blender/README.md.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const blender =
  process.env.BLENDER ||
  'C:/Program Files/Blender Foundation/Blender 5.2/blender.exe';

const failed = [];
const ran = [];

// Run one Blender script. Extra args go after `--` the way Blender expects:
// blender --background --python <script> -- <script args>
function run(label, script, args = []) {
  console.log(`[models] building ${label}`);
  const result = spawnSync(
    blender,
    ['--background', '--python', path.join(here, script), '--', ...args],
    { stdio: 'inherit' },
  );
  ran.push(label);
  if (result.status !== 0) {
    failed.push(label);
    console.error(`[models] FAILED ${label} (exit ${result.status})`);
  }
}

run('wire.py', 'wire.py');

const external = path.join(here, 'external');
if (existsSync(path.join(external, 'downloads'))) {
  run('external/import_external.py', 'external/import_external.py', ['--all']);
  run('external/towers_external.py', 'external/towers_external.py');
  run('external/infantry_anim.py', 'external/infantry_anim.py');
} else {
  console.warn(
    '[models] tools/blender/external/downloads/ is missing: the downloaded ' +
    'source models are not in git. Skipping the external model scripts; ' +
    'see tools/blender/README.md for how to set them up.');
}

if (failed.length > 0) {
  console.error(
    `[models] ${failed.length} of ${ran.length} scripts failed: ${failed.join(', ')}`);
  process.exit(1);
}
console.log(`[models] built ${ran.length} model script(s) OK`);