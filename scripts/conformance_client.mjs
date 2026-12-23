#!/usr/bin/env node
/**
 * Generic Zero-Dependency Conformance Test Client & Anti-Regression Gate (Node 20+).
 *
 * Talks to the local Conformance Oracle server (default: http://127.0.0.1:8790).
 * Works identically for ANY game (smb, kage, superc, finalmission, snowbros, ...).
 *
 * Subcommands:
 *   node arcade_client.mjs list --game smb [--tier smoke|full|stress]
 *   node arcade_client.mjs mechanics --game smb [--sections] [--section <name>] [--search <keyword>] [--md]
 *   node arcade_client.mjs pacing --game smb --case search_attacker
 *   node arcade_client.mjs inspect --game smb --case search_attacker --from 242600 --to 242660 [--json]
 *   node arcade_client.mjs fetch --game smb --case smoke_fast --out /tmp/case.json
 *   node arcade_client.mjs verify-trace --game smb --case smoke_fast --trace /tmp/sim.jsonl
 *   node arcade_client.mjs verify-pixels --game smb --case smoke_fast --frame 0 --png /tmp/f0.png [--tol 0]
 *   node arcade_client.mjs probe --game smb --case smoke_fast --frame 120 --plans '[[[4,16]],[[13,16]]]'
 *   node arcade_client.mjs triage --game smb --traces-dir /tmp/sim_traces [--tier smoke|full|stress]
 *   node arcade_client.mjs gate --game smb --traces-dir /tmp/sim_traces --baseline .conformance-baseline.json [--save-baseline] [--require-pixels]
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = process.env.CONFORMANCE_URL || 'http://127.0.0.1:8790';

function parseArgs(argv) {
  const cmd = argv[0] || 'help';
  const opts = {};
  for (let i = 1; i < argv.length; i++) {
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
    }
  }
  return { cmd, opts };
}

async function getJson(urlPath) {
  const res = await fetch(`${BASE_URL}${urlPath}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function getText(urlPath) {
  const res = await fetch(`${BASE_URL}${urlPath}`);
  const txt = await res.text();
  if (!res.ok) {
    try {
      const data = JSON.parse(txt);
      throw new Error(data.error || `HTTP ${res.status}`);
    } catch {
      throw new Error(txt || `HTTP ${res.status}`);
    }
  }
  return txt;
}

function suggestMechanicsSection(causeClass, game) {
  const c = String(causeClass || '').toLowerCase();
  if (c.includes('jump') || c.includes('grav') || c.includes('swim') || c.includes('air') || c.includes('vertical')) {
    return game === 'smb' ? 'jump_gravity' : 'movement';
  }
  if (c.includes('camera') || c.includes('scroll') || c.includes('render') || c.includes('sprite') || c.includes('pixel')) {
    return game === 'smb' ? 'camera_rendering' : 'movement';
  }
  if (c.includes('fire') || c.includes('proj') || c.includes('combat') || c.includes('enemy') || c.includes('stomp') || c.includes('kill')) {
    return game === 'smb' ? 'projectiles_combat' : 'hazards_interactions';
  }
  if (c.includes('hitbox') || c.includes('coll') || c.includes('block') || c.includes('tile') || c.includes('solid')) {
    return game === 'smb' ? 'hitboxes_collision' : 'hazards_interactions';
  }
  if (c.includes('state') || c.includes('timer') || c.includes('power') || c.includes('pipe') || c.includes('level') || c.includes('lives') || c.includes('death') || c.includes('damage')) {
    return game === 'smb' ? 'timers_states' : 'hazards_interactions';
  }
  if (c.includes('move') || c.includes('speed') || c.includes('vel') || c.includes('skid') || c.includes('accel') || c.includes('horiz')) {
    return 'movement';
  }
  return 'overview';
}

async function postJson(urlPath, body) {
  const payload = JSON.stringify(body);
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(`${BASE_URL}${urlPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Connection': 'close' },
        body: payload,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      return data;
    } catch (err) {
      if (attempt === 3 || !/fetch failed|ECONNRESET|socket/i.test(String(err?.message || err))) throw err;
      await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
    }
  }
}

function readTraceFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  if (!raw) return [];
  if (raw.startsWith('[')) return JSON.parse(raw);
  return raw.split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

async function mapConcurrent(items, limit, fn) {
  const results = new Array(items.length);
  let idx = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = idx++;
      if (i >= items.length) break;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

async function runTriage(game, tracesDir, tier) {
  const q = tier ? `&tier=${encodeURIComponent(tier)}` : '';
  const listing = await getJson(`/cases?game=${encodeURIComponent(game)}${q}`);
  const allListing = tier ? await getJson(`/cases?game=${encodeURIComponent(game)}`) : listing;
  // Count how many downstream branched cases depend on each prefix_case
  const downstreamCount = new Map();
  for (const c of allListing.cases) {
    if (c.prefix_case) {
      downstreamCount.set(c.prefix_case, (downstreamCount.get(c.prefix_case) || 0) + 1);
    }
  }

  const verified = await mapConcurrent(listing.cases, 16, async (c) => {
    const pJsonl = path.join(tracesDir, `${c.case_id}.jsonl`);
    const pJson = path.join(tracesDir, `${c.case_id}.json`);
    const fp = fs.existsSync(pJsonl) ? pJsonl : fs.existsSync(pJson) ? pJson : null;
    if (!fp) return null;
    const trace = readTraceFile(fp);
    const rep = await postJson('/verify_trace', { game, case_id: c.case_id, trace });
    return { c, rep };
  });

  const buckets = new Map();
  const prefixBlockers = [];
  let passedCases = 0;
  let totalChecked = 0;
  let firstPxFail = null;

  for (const item of verified) {
    if (!item) continue;
    const { c, rep } = item;
    totalChecked++;
    if (!firstPxFail && rep.first_pixel_mismatch) {
      firstPxFail = { case_id: c.case_id, ...rep.first_pixel_mismatch };
    }
    if (rep.pass) {
      passedCases++;
      continue;
    }
    const fd = rep.first_divergence;
    if (!fd) continue;
    const dsCnt = downstreamCount.get(c.case_id) || 0;
    if (dsCnt > 0) {
      prefixBlockers.push({
        case_id: c.case_id,
        downstream: dsCnt,
        class: fd.cause_class || 'unknown',
        frame: fd.frame,
        level: fd.level,
        field: fd.field,
        expected: fd.expected,
        actual: fd.actual,
        window: (rep.divergence_window || []).slice(0, 12),
      });
    }
    const cls = fd.cause_class || 'unknown';
    const cur = buckets.get(cls) || { class: cls, cases: 0, earliest: null, window: null };
    cur.cases += 1;
    if (!cur.earliest || fd.frame < cur.earliest.frame) {
      cur.earliest = {
        case_id: c.case_id,
        frame: fd.frame,
        level: fd.level,
        field: fd.field,
        expected: fd.expected,
        actual: fd.actual,
      };
      cur.window = (rep.divergence_window || []).slice(0, 12);
    }
    buckets.set(cls, cur);
  }

  console.log(`\n=== SMART TRIAGE (${game} / ${tier || 'all'}) : ${passedCases}/${totalChecked} cases passing ===`);
  prefixBlockers.sort((a, b) => (b.downstream - a.downstream) || (a.frame - b.frame));
  if (prefixBlockers.length) {
    const pb = prefixBlockers[0];
    console.log(`*** PRIORITY #0 UPSTREAM PREFIX BLOCKER (unblocks ${pb.downstream} downstream branched cases!) ***`);
    console.log(`  prefix_case : ${pb.case_id} (blocks ${pb.downstream} downstream cases)`);
    console.log(`  cause_class : ${pb.class}`);
    console.log(`  first_fail  : level=${pb.level} frame=${pb.frame}`);
    console.log(`  mismatch    : ${pb.field} expected=${pb.expected} actual=${pb.actual}`);
    console.log('  window (f | exp -> act):');
    for (const w of pb.window || []) {
      const e = w.expected || {};
      const a = w.actual || {};
      const mark = w.f === pb.frame ? ' <<< FIRST DRIFT' : '';
      console.log(`    f=${String(w.f).padStart(6)} | x=${e.x}->${a.x} y=${e.y}->${a.y} vx=${e.vx}->${a.vx} vy=${e.vy}->${a.vy} cam=${e.camera_x}->${a.camera_x} lvl=${e.level}->${a.level}${mark}`);
    }
    const probeFrom = Math.max(0, pb.frame - 16);
    const specSec = suggestMechanicsSection(pb.class, game);
    console.log(`  spec_hint   : node scripts/conformance_client.mjs mechanics --game ${game} --section ${specSec} --md`);
    console.log(`  inspect_1f  : node scripts/conformance_client.mjs inspect --game ${game} --case ${pb.case_id} --from ${probeFrom} --to ${pb.frame + 16}`);
    console.log(`  fast_probe  : node arcade_client.mjs probe --game ${game} --case ${pb.case_id} --frame ${probeFrom} --plans '[[[0,16]],[[4,16]],[[13,16]]]'`);
    if (prefixBlockers.length > 1) {
      for (const other of prefixBlockers.slice(1, 4)) {
        console.log(`  other_prefix: ${other.case_id} (blocks ${other.downstream} cases, first_fail ${other.level} f=${other.frame} ${other.class})`);
      }
    }
    process.exit(1);
  }

  const ranked = [...buckets.values()].sort((a, b) => (b.cases - a.cases) || (a.earliest.frame - b.earliest.frame));
  if (!ranked.length) {
    if (firstPxFail) {
      console.log('LOGIC PASS: 0 physics/state divergences!');
      const aliasNote = firstPxFail.blink_or_subframe_aliasing ? ' [BLINK/FLICKER SUBFRAME ALIASING!]' : '';
      console.log(`NEXT PIXEL TICKET: case=${firstPxFail.case_id} level=${firstPxFail.level} frame=${firstPxFail.frame} (sub=${firstPxFail.subframe ?? 3}/4${aliasNote}, px_sha exp=${firstPxFail.expected_sha} got=${firstPxFail.actual_sha})`);
      console.log(`Inspect pixels: node arcade_client.mjs verify-pixels --game ${game} --case ${firstPxFail.case_id} --frame ${firstPxFail.frame} --png /tmp/f.png --save-expected /tmp/exp.png --save-diff /tmp/diff.png`);
      process.exit(1);
    }
    console.log('ALL CHECKED CASES PASS (0 logic bugs, 0 pixel hash mismatches)!');
    return;
  }

  const top = ranked[0];
  console.log(`#1 HIGHEST-IMPACT BUG TICKET (blocks ${top.cases}/${totalChecked} cases):`);
  console.log(`  cause_class : ${top.class}`);
  console.log(`  first_fail  : case=${top.earliest.case_id} level=${top.earliest.level} frame=${top.earliest.frame}`);
  console.log(`  mismatch    : ${top.earliest.field} expected=${top.earliest.expected} actual=${top.earliest.actual}`);
  console.log('  window (f | exp -> act):');
  for (const w of top.window || []) {
    const e = w.expected || {};
    const a = w.actual || {};
    const mark = w.f === top.earliest.frame ? ' <<< FIRST DRIFT' : '';
    console.log(`    f=${String(w.f).padStart(6)} | x=${e.x}->${a.x} y=${e.y}->${a.y} vx=${e.vx}->${a.vx} vy=${e.vy}->${a.vy} cam=${e.camera_x}->${a.camera_x} lvl=${e.level}->${a.level}${mark}`);
  }
  const probeFrom = Math.max(0, top.earliest.frame - 16);
  const specSec = suggestMechanicsSection(top.class, game);
  console.log(`  spec_hint   : node scripts/conformance_client.mjs mechanics --game ${game} --section ${specSec} --md`);
  console.log(`  inspect_1f  : node scripts/conformance_client.mjs inspect --game ${game} --case ${top.earliest.case_id} --from ${probeFrom} --to ${top.earliest.frame + 16}`);
  console.log(`  fast_probe  : node arcade_client.mjs probe --game ${game} --case ${top.earliest.case_id} --frame ${probeFrom} --plans '[[[0,16]],[[4,16]],[[13,16]]]'`);
  if (ranked.length > 1) {
    console.log('OTHER ROOT CAUSES (solve after #1):');
    for (const r of ranked.slice(1, 5)) {
      console.log(`  - ${r.class} (${r.cases} cases, earliest ${r.earliest.case_id} f=${r.earliest.frame})`);
    }
  }
  process.exit(1);
}

async function runGate(game, tracesDir, baselinePath, saveBaseline, tier, requirePixels) {
  const q = tier ? `&tier=${encodeURIComponent(tier)}` : '';
  const listing = await getJson(`/cases?game=${encodeURIComponent(game)}${q}`);
  const causeTotals = new Map();
  const caseResults = [];
  let totalEvents = 0;
  let totalLarge = 0;
  let totalFrames = 0;
  let totalPxChecked = 0;
  let totalPxExact = 0;
  let passedCases = 0;

  const verified = await mapConcurrent(listing.cases, 16, async (c) => {
    const pJsonl = path.join(tracesDir, `${c.case_id}.jsonl`);
    const pJson = path.join(tracesDir, `${c.case_id}.json`);
    const fp = fs.existsSync(pJsonl) ? pJsonl : fs.existsSync(pJson) ? pJson : null;
    if (!fp) return { c, rep: null };
    const trace = readTraceFile(fp);
    const rep = await postJson('/verify_trace', { game, case_id: c.case_id, trace });
    return { c, rep };
  });

  for (const { c, rep } of verified) {
    if (!rep) {
      caseResults.push({ case_id: c.case_id, tier: c.tier, status: 'MISSING_TRACE', events: c.decisions, large: c.decisions });
      totalEvents += c.decisions;
      totalLarge += c.decisions;
      continue;
    }
    totalEvents += rep.events;
    totalLarge += rep.large_events;
    totalFrames += rep.frames_compared;
    totalPxChecked += rep.pixel_hashes_checked || 0;
    totalPxExact += rep.pixel_hashes_exact || 0;
    const pxOk = !requirePixels || (rep.pixel_hashes_checked > 0 && rep.pixel_hashes_exact === rep.pixel_hashes_checked);
    if (rep.pass && pxOk) passedCases++;
    for (const cc of rep.cause_classes || []) {
      const prev = causeTotals.get(cc.class) || { count: 0, cases: 0, sample: null };
      prev.count += cc.count;
      prev.cases += 1;
      if (!prev.sample) prev.sample = { case_id: c.case_id, ...cc.first };
      causeTotals.set(cc.class, prev);
    }
    caseResults.push({
      case_id: c.case_id,
      tier: c.tier,
      sha256: c.sha256,
      pass: rep.pass && pxOk,
      frames: rep.frames_compared,
      events: rep.events,
      large: rep.large_events,
      px_exact: rep.pixel_hashes_exact,
      px_checked: rep.pixel_hashes_checked,
      first_px_mismatch: rep.first_pixel_mismatch || null,
      first_div: rep.first_divergence ? { f: rep.first_divergence.frame, cls: rep.first_divergence.cause_class, field: rep.first_divergence.field } : null,
    });
  }

  const rankedCauses = [...causeTotals.entries()]
    .map(([cls, v]) => ({ class: cls, ...v }))
    .sort((a, b) => b.count - a.count);

  const summary = {
    game,
    tier: tier || 'all',
    cases_total: listing.cases.length,
    cases_passed: passedCases,
    frames_compared: totalFrames,
    total_events: totalEvents,
    total_large_events: totalLarge,
    pixel_hashes_exact: totalPxExact,
    pixel_hashes_checked: totalPxChecked,
    ranked_cause_classes: rankedCauses,
    cases: caseResults,
  };

  if (saveBaseline) {
    fs.writeFileSync(baselinePath, JSON.stringify(summary, null, 2) + '\n');
    console.log(`[GATE] Saved baseline -> ${baselinePath}`);
  }

  const allPxOk = !requirePixels || (totalPxChecked > 0 && totalPxExact === totalPxChecked);
  let verdict = totalEvents === 0 && passedCases === listing.cases.length && allPxOk ? 'PERFECT_PASS' : 'NEEDS_FIX';
  const regressions = [];
  if (baselinePath && fs.existsSync(baselinePath) && !saveBaseline) {
    const base = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
    if (totalEvents > base.total_events) regressions.push(`total_events rose ${base.total_events} -> ${totalEvents}`);
    if (totalLarge > base.total_large_events) regressions.push(`total_large_events rose ${base.total_large_events} -> ${totalLarge}`);
    const baseMap = new Map((base.cases || []).map((x) => [x.case_id, x]));
    for (const r of caseResults) {
      const b = baseMap.get(r.case_id);
      if (b && b.pass && !r.pass) regressions.push(`previously passing case regressed: ${r.case_id}`);
      if (b && r.large > b.large) regressions.push(`case ${r.case_id} large_events rose ${b.large} -> ${r.large}`);
    }
    if (regressions.length) verdict = 'REGRESSION';
    else if (verdict !== 'PERFECT_PASS') verdict = 'PASS_NO_REGRESSION';
  }

  console.log(`\n=== CONFORMANCE GATE (${game} / ${tier || 'all'}) : ${verdict} ===`);
  console.log(`Cases passed: ${passedCases}/${listing.cases.length} | Frames: ${totalFrames} | Events: ${totalEvents} (large: ${totalLarge}) | Pixel hashes: ${totalPxExact}/${totalPxChecked}`);
  if (regressions.length) {
    console.log('REGRESSIONS:');
    for (const r of regressions) console.log('  - ' + r);
  }
  if (rankedCauses.length) {
    console.log('TOP ROOT-CAUSE CLASSES (fix #1 first):');
    for (const rc of rankedCauses.slice(0, 8)) {
      console.log(`  - ${rc.class.padEnd(34)} count=${String(rc.count).padStart(5)} across ${rc.cases} cases | first: ${rc.sample.case_id} f=${rc.sample.frame} (${rc.sample.field}: exp=${rc.sample.expected} got=${rc.sample.actual})`);
    }
  }
  if (verdict === 'REGRESSION') process.exit(2);
  if (verdict === 'NEEDS_FIX') process.exit(1);
}

async function main() {
  const { cmd, opts } = parseArgs(process.argv.slice(2));
  const game = opts.game || 'smb';
  if (cmd === 'list') {
    const q = opts.tier ? `&tier=${encodeURIComponent(opts.tier)}` : '';
    console.log(JSON.stringify(await getJson(`/cases?game=${encodeURIComponent(game)}${q}`), null, 2));
  } else if (cmd === 'mechanics') {
    const fmt = opts.md ? 'format=md' : '';
    let urlPath = `/mechanics/${encodeURIComponent(game)}`;
    if (opts.search) {
      urlPath += `/lookup?q=${encodeURIComponent(opts.search)}${fmt ? '&' + fmt : ''}`;
    } else if (opts.sections) {
      urlPath += `/sections${fmt ? '?' + fmt : ''}`;
    } else if (opts.section) {
      urlPath += `/${encodeURIComponent(opts.section)}${fmt ? '?' + fmt : ''}`;
    } else if (fmt) {
      urlPath += `?${fmt}`;
    }
    if (opts.md) {
      process.stdout.write(await getText(urlPath));
    } else {
      console.log(JSON.stringify(await getJson(urlPath), null, 2));
    }
  } else if (cmd === 'pacing') {
    console.log(JSON.stringify(await getJson(`/pacing/${encodeURIComponent(game)}/${encodeURIComponent(opts.case)}`), null, 2));
  } else if (cmd === 'inspect') {
    const f0 = Number(opts.from ?? opts.frame ?? 0);
    const f1 = Number(opts.to ?? (f0 + 32));
    const rep = await getJson(`/inspect/${encodeURIComponent(game)}/${encodeURIComponent(opts.case)}?from=${f0}&to=${f1}`);
    if (opts.json) {
      console.log(JSON.stringify(rep, null, 2));
    } else {
      console.log(`=== 1-FRAME TELEMETRY (${rep.game} / ${rep.case_id} | f=${rep.from_frame}..${rep.to_frame} | ${rep.elapsed_ms}ms) ===`);
      for (const fr of rep.frames || []) {
        const p = fr.player || {};
        const hold = fr.is_pacing_hold ? ' [HOLD]' : '';
        const btns = (fr.buttons || []).join('+') || '-';
        const ents = (fr.enemies || []).map((e) => `s${e.slot}:${e.kind}(st=${e.state},x=${e.x},y=${e.y},vx=${e.vx},vy=${e.vy})`).join(' ');
        const fbs = (fr.fireballs || []).map((b) => `fb${b.slot}(st=${b.state},x=${b.x},y=${b.y},vx=${b.vx},vy=${b.vy})`).join(' ');
        const prj = (fr.projectiles || []).map((b) => `pr${b.slot}(st=${b.state},x=${b.x},y=${b.y})`).join(' ');
        const extra = [ents, fbs, prj].filter(Boolean).join(' | ');
        console.log(
          `f=${String(fr.f).padStart(6)}${hold} [${btns.padEnd(7)}] ` +
          `${p.level || ''} x=${p.x ?? '?'}.${p.sub_x ?? 0} y=${p.y ?? '?'} vx=${p.vx ?? '?'} vy=${p.vy ?? '?'} ` +
          `st=${p.state ?? '?'} air=${p.air ?? '?'} pwr=${p.power ?? '?'} cam=${p.camera_x ?? '?'} fc=${fr.world?.frame_counter ?? '?'}` +
          (extra ? ` || ${extra}` : '')
        );
      }
    }
  } else if (cmd === 'fetch') {
    const data = await getJson(`/case/${encodeURIComponent(game)}/${encodeURIComponent(opts.case)}`);
    if (opts.out) fs.writeFileSync(opts.out, JSON.stringify(data));
    else console.log(JSON.stringify(data));
  } else if (cmd === 'verify-trace') {
    const trace = readTraceFile(opts.trace);
    const rep = await postJson('/verify_trace', { game, case_id: opts.case, trace });
    console.log(JSON.stringify(rep, null, 2));
    if (!rep.pass) process.exit(1);
  } else if (cmd === 'verify-pixels') {
    const pngB64 = fs.readFileSync(opts.png).toString('base64');
    const rep = await postJson('/verify_pixels', {
      game, case_id: opts.case, frame: Number(opts.frame || 0),
      image_png_b64: pngB64, tol: Number(opts.tol || 0),
      include_expected: Boolean(opts['save-expected']),
      include_diff_png: Boolean(opts['save-diff']),
    });
    if (opts['save-expected'] && rep.expected_png_b64) {
      fs.writeFileSync(opts['save-expected'], Buffer.from(rep.expected_png_b64, 'base64'));
      delete rep.expected_png_b64;
    }
    if (opts['save-diff'] && rep.diff_heatmap_png_b64) {
      fs.writeFileSync(opts['save-diff'], Buffer.from(rep.diff_heatmap_png_b64, 'base64'));
      delete rep.diff_heatmap_png_b64;
    }
    console.log(JSON.stringify(rep, null, 2));
    if (!rep.exact_match) process.exit(1);
  } else if (cmd === 'probe') {
    const plans = JSON.parse(opts.plans);
    const rep = await postJson('/batch_probe', {
      game, case_id: opts.case, from_frame: Number(opts.frame || 0),
      plans, include_png: Boolean(opts.png),
    });
    console.log(JSON.stringify(rep, null, 2));
  } else if (cmd === 'triage') {
    await runTriage(game, opts['traces-dir'], opts.tier || '');
  } else if (cmd === 'gate') {
    await runGate(game, opts['traces-dir'], opts.baseline || '.conformance-baseline.json', Boolean(opts['save-baseline']), opts.tier || '', Boolean(opts['require-pixels']));
  } else {
    console.log(JSON.stringify(await getJson('/spec'), null, 2));
  }
}

main().catch((err) => {
  console.error('[conformance-client] ERROR:', err.message);
  process.exit(1);
});
