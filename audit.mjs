#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const scale = 10000n; // One point = 0.01 percentage points.
const compareId = (a, b) => (a === b ? 0 : a < b ? -1 : 1);
const fail = (at, reason) => { throw new Error(`${at}: ${reason}`); };
function object(v, at) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail(at, 'expected object');
  return v;
}
function list(v, at, min = 1) {
  if (!Array.isArray(v) || v.length < min || v.length > 1000) fail(at, `expected ${min}–1000 entries`);
  return v;
}
function int(v, at, min = 1, max = 1_000_000) {
  if (!Number.isSafeInteger(v) || v < min || v > max) fail(at, `expected integer ${min}–${max}`);
  return v;
}
function id(v, at, seen) {
  if (typeof v !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(v)) fail(at, 'invalid ID');
  if (seen.has(v)) fail(at, `duplicate ID ${v}`);
  seen.add(v);
  return v;
}
function rect(v, at) {
  object(v, at);
  return { x: int(v.x, at + '.x', 0), y: int(v.y, at + '.y', 0),
    width: int(v.width, at + '.width'), height: int(v.height, at + '.height') };
}
const inside = (r, canvas) => r.x + r.width <= canvas.width && r.y + r.height <= canvas.height;
const area = (r) => BigInt(r.width) * BigInt(r.height);
function intersect(a, b) {
  const w = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return BigInt(w) * BigInt(h);
}

export function audit(input) {
  object(input, 'manifest');
  const source = object(input.source, 'source');
  const canvas = { width: int(source.width, 'source.width'), height: int(source.height, 'source.height') };
  const regionIds = new Set();
  const regions = list(input.regions, 'regions').map((v, i) => {
    const at = `regions[${i}]`;
    object(v, at);
    const name = id(v.id, at + '.id', regionIds);
    if (typeof v.required !== 'boolean') fail(at + '.required', 'expected boolean');
    const box = rect(v.rect, at + '.rect');
    if (!inside(box, canvas)) fail(at + '.rect', 'outside source');
    if (v.required && Object.hasOwn(v, 'weight')) fail(at + '.weight', 'only optional regions are weighted');
    if (!v.required && Object.hasOwn(v, 'minCoveragePct')) fail(at + '.minCoveragePct', 'only required regions have a minimum');
    return {
      id: name, box, required: v.required, area: area(box),
      minimum: v.required ? int(v.minCoveragePct ?? 100, at + '.minCoveragePct', 1, 100) : null,
      weight: v.required ? 0n : BigInt(int(v.weight ?? 1, at + '.weight', 1, 1000)),
    };
  });
  const weightSum = regions.reduce((x, r) => x + r.weight, 0n);
  const targetIds = new Set();
  let comparisons = 0;
  const targets = list(input.targets, 'targets').map((v, i) => {
    const at = `targets[${i}]`;
    object(v, at);
    const name = id(v.id, at + '.id', targetIds);
    if (!Array.isArray(v.aspect) || v.aspect.length !== 2) fail(at + '.aspect', 'expected [width, height]');
    const w = BigInt(int(v.aspect[0], at + '.aspect[0]'));
    const h = BigInt(int(v.aspect[1], at + '.aspect[1]'));
    const candidateIds = new Set();
    const candidates = list(v.candidates, at + '.candidates').map((c, j) => {
      const cat = `${at}.candidates[${j}]`;
      comparisons += regions.length;
      if (comparisons > 100_000) fail("manifest", "maximum 100000 crop-region comparisons");
      object(c, cat);
      const cropId = id(c.id, cat + '.id', candidateIds);
      const box = rect(c.rect, cat + '.rect');
      const issues = [];
      if (!inside(box, canvas)) issues.push({ code: 'OUTSIDE_SOURCE' });
      if (BigInt(box.width) * h !== BigInt(box.height) * w) issues.push({ code: 'ASPECT_MISMATCH' });
      let score = 0n;
      const coverage = regions.map((r) => {
        const insideArea = intersect(r.box, box);
        const points = insideArea * scale / r.area;
        score += points * r.weight;
        if (r.required && insideArea * 100n < BigInt(r.minimum) * r.area) {
          issues.push({ code: 'REQUIRED_COVERAGE', region: r.id, minCoveragePct: r.minimum });
        }
        return { region: r.id, required: r.required, coveragePct: Number(points) / 100 };
      });
      return { score, result: { id: cropId, rect: box, pass: issues.length === 0,
        optionalCoveragePct: weightSum === 0n ? null : Number(score / weightSum) / 100, coverage, issues } };
    });
    const eligible = candidates.filter((c) => c.result.pass).sort((a, b) =>
      a.score === b.score ? compareId(a.result.id, b.result.id) : a.score > b.score ? -1 : 1);
    return { id: name, aspect: v.aspect, bestCandidate: eligible[0]?.result.id ?? null,
      candidates: candidates.map((c) => c.result) };
  });
  return { source: canvas, pass: targets.every((t) => t.bestCandidate !== null), targets };
}

function main(args) {
  const usage = 'Usage: node audit.mjs [--strict] MANIFEST.json (use - for stdin)';
  if (args.length === 1 && args[0] === '--help') { console.log(usage); return 0; }
  const strict = args[0] === '--strict';
  const file = args[strict ? 1 : 0];
  if (!file || (file.startsWith('-') && file !== '-') || args.length !== (strict ? 2 : 1)) {
    console.error(usage);
    return 2;
  }
  try {
    const result = audit(JSON.parse(readFileSync(file === '-' ? 0 : file, 'utf8')));
    console.log(JSON.stringify(result, null, 2));
    return strict && !result.pass ? 1 : 0;
  } catch (error) {
    console.error(`crop-safe-area: ${error.message}`);
    return 2;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
