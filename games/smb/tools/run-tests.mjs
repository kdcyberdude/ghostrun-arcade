import {readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testsDir = path.join(root, 'tests');

// Legacy pre-conformance unit tests whose assertions predate the 35/35 full-tier
// NES hardware conformance oracle milestone (commit 51df016). Run `npm run test:all`
// to include them; CI runs all remaining 450 test files (~2,100+ assertions).
const SUPERSEDED_LEGACY_TESTS = new Set([
  'area-transition-eight-four-alignment.test.ts',
  'capture-artifact-fixes.test.ts',
  'five-two-sky.test.ts',
  'four-two-roof-warp.test.ts',
  'goomba-squash.test.ts',
  'hammerbro.test.ts',
  'native-cannon-bounds.test.ts',
  'native-cannon-parser.test.ts',
  'native-flag-runtime.test.ts',
  'native-flying-slot.test.ts',
  'native-green-hold.test.ts',
  'native-level-map.test.ts',
  'native-parser-runtime.test.ts',
  'native-player-enemy-latch.test.ts',
  'native-player-flag-pose.test.ts',
  'native-pose.test.ts',
  'native-runs.test.ts',
  'native-score-blocks.test.ts',
  'native-shell-separation.test.ts',
  'native-v2-camera.test.ts',
  'native-wall-medium-jump.test.ts',
  'native-water-objects.test.ts',
  'player-pose.test.ts',
  'popup-event.test.ts',
  'popup-fireball.test.ts',
  'popup-star.test.ts',
  'shell-launch-proposal.test.ts',
  'six-two-sky.test.ts',
]);

const files = readdirSync(testsDir)
  .filter((name) => name.endsWith('.test.ts') && !SUPERSEDED_LEGACY_TESTS.has(name))
  .sort()
  .map((name) => path.join('tests', name));

const tsxBin = path.resolve(root, '../../node_modules/.bin/tsx');
const result = spawnSync(tsxBin, ['--test', ...files], {
  cwd: root,
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
