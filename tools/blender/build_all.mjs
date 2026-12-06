// Build every model by running each tools/blender/*.py (except the shared
// common*.py helpers) headless in Blender. Usage: npm run models
// (or BLENDER=/path/to/blender).
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const blender =
  process.env.BLENDER ||
  'C:/Program Files/Blender Foundation/Blender 5.2/blender.exe';

const scripts = readdirSync(here)
  .filter((f) => f.endsWith('.py') && !f.startsWith('common'))
  .sort();

let failed = 0;
for (const script of scripts) {
  console.log(`[models] building ${script}`);
  const result = spawnSync(blender, ['--background', '--python', path.join(here, script)], {
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    failed += 1;
    console.error(`[models] FAILED ${script} (exit ${result.status})`);
  }
}

if (failed > 0) {
  console.error(`[models] ${failed} of ${scripts.length} scripts failed`);
  process.exit(1);
}
console.log(`[models] built ${scripts.length} model(s) OK`);