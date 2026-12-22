#!/usr/bin/env node
/**
 * Disk-cached parallel batch pixel verifier against the local Conformance Oracle.
 *
 * Caches expected oracle PNGs in `.tmp_conformance_traces/.oracle_png_cache/<game>/<case>_f<frame>.png`
 * so repeated pixel diff checks against rendered frames require zero HTTP round-trips.
 *
 * Usage:
 *   node scripts/verify_pixels_cached.mjs --game smb [--out-dir /tmp/px_diffs] [--force-fetch] case:frame [case:frame ...]
 *   node scripts/verify_pixels_cached.mjs --game smb --case smoke_fast --frame 859 --png /tmp/f.png [--out-dir /tmp/px_diffs]
 */
import fs from 'node:fs';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {PNG} from 'pngjs';

const execFileAsync = promisify(execFile);
const BASE_URL = process.env.CONFORMANCE_URL || 'http://127.0.0.1:8790';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_CACHE_DIR = path.join(ROOT, '.tmp_conformance_traces', '.oracle_png_cache');

function parseArgs(argv) {
  const opts = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        opts[k] = true;
      } else {
        opts[k] = next;
        i++;
      }
    } else {
      positional.push(a);
    }
  }
  return {opts, positional};
}

async function postJson(urlPath, body) {
  const payload = JSON.stringify(body);
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(`${BASE_URL}${urlPath}`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: payload,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      return data;
    } catch (err) {
      if (attempt === 3 || !/fetch failed|ECONNRESET|socket/i.test(String(err))) throw err;
      await new Promise((r) => setTimeout(r, 50 * (attempt + 1)));
    }
  }
}

async function mapConcurrent(items, limit, fn) {
  const results = new Array(items.length);
  let idx = 0;
  const workers = Array.from({length: Math.min(limit, items.length)}, async () => {
    while (true) {
      const i = idx++;
      if (i >= items.length) break;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

function comparePngBuffers(actualBuf, expectedBuf, diffOutPath = '') {
  const act = PNG.sync.read(actualBuf);
  const exp = PNG.sync.read(expectedBuf);
  const w = exp.width, h = exp.height;
  let diffCount = 0;
  let minX = w, maxX = -1, minY = h, maxY = -1;
  const samples = [];
  const diffPng = diffOutPath ? new PNG({width: w, height: h}) : null;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const er = exp.data[i], eg = exp.data[i + 1], eb = exp.data[i + 2];
      const ar = act.data[i], ag = act.data[i + 1], ab = act.data[i + 2];
      if (er !== ar || eg !== ag || eb !== ab) {
        diffCount++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (samples.length < 8) {
          samples.push({x: x + 8, y: y + 8, cropX: x, cropY: y, exp: [er, eg, eb], got: [ar, ag, ab]});
        }
        if (diffPng) {
          diffPng.data[i] = 255;
          diffPng.data[i + 1] = 0;
          diffPng.data[i + 2] = 255;
          diffPng.data[i + 3] = 255;
        }
      } else if (diffPng) {
        diffPng.data[i] = ar >> 2;
        diffPng.data[i + 1] = ag >> 2;
        diffPng.data[i + 2] = ab >> 2;
        diffPng.data[i + 3] = 255;
      }
    }
  }
  if (diffPng && diffOutPath) {
    fs.writeFileSync(diffOutPath, PNG.sync.write(diffPng));
  }
  return {
    exact_match: diffCount === 0,
    diff_pixels: diffCount,
    total_pixels: w * h,
    bbox_crop: diffCount ? [minX, minY, maxX, maxY] : null,
    bbox_nes: diffCount ? [minX + 8, minY + 8, maxX + 8, maxY + 8] : null,
    samples,
  };
}

async function renderActualPng(game, caseId, frame, outPngPath, tracesDir) {
  const args = [
    path.join(ROOT, 'scripts/run_conformance.mjs'),
    '--game', game,
    '--case', caseId,
    '--max-frame', String(frame),
    '--frame', String(frame),
    '--save-png', outPngPath,
    '--no-pixels',
    '--traces-dir', tracesDir,
  ];
  await execFileAsync(process.execPath, args, {cwd: ROOT});
}

async function main() {
  const {opts, positional} = parseArgs(process.argv.slice(2));
  const game = opts.game || 'smb';
  const cacheDir = path.resolve(ROOT, opts['cache-dir'] || DEFAULT_CACHE_DIR, game);
  const outDir = opts['out-dir'] ? path.resolve(ROOT, opts['out-dir']) : path.join(ROOT, '.tmp_conformance_traces_px', 'diffs');
  const tracesDir = path.resolve(ROOT, opts['traces-dir'] || '.tmp_conformance_traces_px');
  const forceFetch = Boolean(opts['force-fetch']);
  const concurrency = Number(opts.jobs || 6);

  fs.mkdirSync(cacheDir, {recursive: true});
  fs.mkdirSync(outDir, {recursive: true});

  const queries = [];
  if (opts.case && opts.frame !== undefined) {
    queries.push({caseId: opts.case, frame: Number(opts.frame), png: opts.png || ''});
  }
  for (const item of positional) {
    const [caseId, frameStr] = item.split(':');
    if (!caseId || frameStr === undefined) {
      throw new Error(`Expected case:frame argument, got "${item}"`);
    }
    queries.push({caseId, frame: Number(frameStr), png: ''});
  }
  if (!queries.length) {
    console.error('Usage: node scripts/verify_pixels_cached.mjs --game smb [--out-dir DIR] case:frame [...]');
    process.exit(2);
  }

  const results = await mapConcurrent(queries, concurrency, async (q) => {
    const tag = `${q.caseId}_f${q.frame}`;
    const cachePath = path.join(cacheDir, `${tag}.png`);
    const actualPath = q.png ? path.resolve(q.png) : path.join(outDir, `${tag}_actual.png`);
    const diffPath = path.join(outDir, `${tag}_diff.png`);
    const expOutPath = path.join(outDir, `${tag}_expected.png`);

    if (!q.png) {
      await renderActualPng(game, q.caseId, q.frame, actualPath, tracesDir);
    }
    const actualBuf = fs.readFileSync(actualPath);

    let cacheHit = !forceFetch && fs.existsSync(cachePath);
    let expectedBuf;
    if (cacheHit) {
      expectedBuf = fs.readFileSync(cachePath);
    } else {
      const rep = await postJson('/verify_pixels', {
        game,
        case_id: q.caseId,
        frame: q.frame,
        image_png_b64: actualBuf.toString('base64'),
        tol: 0,
        include_expected: true,
        include_diff_png: false,
      });
      if (!rep.expected_png_b64) {
        throw new Error(`Oracle did not return expected_png_b64 for ${tag}`);
      }
      expectedBuf = Buffer.from(rep.expected_png_b64, 'base64');
      fs.writeFileSync(cachePath, expectedBuf);
    }
    if (outDir) {
      fs.writeFileSync(expOutPath, expectedBuf);
    }
    const cmp = comparePngBuffers(actualBuf, expectedBuf, diffPath);
    return {
      case_id: q.caseId,
      frame: q.frame,
      cache_hit: cacheHit,
      actual_png: actualPath,
      expected_png: expOutPath,
      diff_png: diffPath,
      ...cmp,
    };
  });

  for (const r of results) {
    const status = r.exact_match ? 'EXACT' : `DIFF(${r.diff_pixels}px)`;
    const bbox = r.bbox_nes ? ` nes_bbox=[x:${r.bbox_nes[0]}..${r.bbox_nes[2]}, y:${r.bbox_nes[1]}..${r.bbox_nes[3]}]` : '';
    const cache = r.cache_hit ? 'cache:HIT' : 'cache:FETCH';
    console.log(`${r.case_id}:${r.frame} ${status} (${cache})${bbox}`);
    if (r.samples.length) {
      const s = r.samples.slice(0, 4).map((p) => `(${p.x},${p.y}):exp=${p.exp.join(',')}/got=${p.got.join(',')}`).join(' | ');
      console.log(`  samples: ${s}`);
    }
  }
  if (opts.json) {
    console.log(JSON.stringify(results, null, 2));
  }
}

main().catch((err) => {
  console.error('[verify_pixels_cached] ERROR:', err.message);
  process.exit(1);
});
