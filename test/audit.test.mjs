import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { audit } from '../audit.mjs';

const sample = new URL('../examples/product-launch.json', import.meta.url);
const cli = fileURLToPath(new URL('../audit.mjs', import.meta.url));
const run = (args, input) => spawnSync(process.execPath, [cli, ...args], { input, encoding: 'utf8' });
const load = () => JSON.parse(readFileSync(sample, 'utf8'));
const rect = (x, y, width, height) => ({ x, y, width, height });
const tiny = (regions, crops) => ({
  source: { width: 20, height: 20 }, regions,
  targets: [{ id: 'square', aspect: [1, 1], candidates: crops }],
});

test('demo prefers the planned square and blocks vertical release', () => {
  const r = run([fileURLToPath(sample)]);
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stdout);
  assert.equal(report.pass, false);
  const [square, vertical] = report.targets;
  assert.equal(square.bestCandidate, 'art-directed');
  assert.equal(vertical.bestCandidate, null);
  assert.deepEqual(square.candidates[2].issues.map((i) => i.region), ['headline']);
});

test('strict demo returns 1 and retains the entire report', () => {
  const r = run(['--strict', fileURLToPath(sample)]);
  assert.equal(r.status, 1);
  assert.equal(JSON.parse(r.stdout).targets.length, 2);
});

test('valid strict release exits 0 with stdin input', () => {
  const manifest = load();
  manifest.targets.pop();
  const r = run(['--strict', '-'], JSON.stringify(manifest));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).pass, true);
});

test('minimum coverage equality passes; uncertainty never rounds up', () => {
  const r = audit(tiny([{ id: 'headline', required: true, minCoveragePct: 90, rect: rect(0, 0, 10, 1) }], [
    { id: 'exactly', rect: rect(1, 0, 10, 10) }, { id: 'under', rect: rect(2, 0, 10, 10) },
  ]));
  assert.equal(r.targets[0].candidates[0].coverage[0].coveragePct, 90);
  assert.deepEqual(r.targets[0].candidates[1].issues, [
    { code: 'REQUIRED_COVERAGE', region: 'headline', minCoveragePct: 90 },
  ]);
});

test('aspect mismatch and outside-source candidates cannot win', () => {
  const r = audit(tiny([{ id: 'mark', required: false, rect: rect(0, 0, 2, 2) }], [
    { id: 'wrong-aspect', rect: rect(0, 0, 2, 1) }, { id: 'too-large', rect: rect(0, 0, 21, 21) },
    { id: 'valid', rect: rect(2, 0, 2, 2) },
  ]));
  assert.equal(r.targets[0].bestCandidate, 'valid');
  assert.deepEqual(r.targets[0].candidates.map((c) => c.issues.map((i) => i.code)), [
    ['ASPECT_MISMATCH'], ['OUTSIDE_SOURCE'], [],
  ]);
});

test('weights beat unweighted area, and optional output shows the weighted result', () => {
  const r = audit(tiny([
    { id: 'big', required: false, rect: rect(0, 0, 10, 10) },
    { id: 'logo', required: false, weight: 4, rect: rect(10, 10, 1, 1) },
  ], [{ id: 'big-only', rect: rect(0, 0, 10, 10) }, { id: 'logo-only', rect: rect(10, 10, 10, 10) }]));
  assert.equal(r.targets[0].bestCandidate, 'logo-only');
  assert.deepEqual(r.targets[0].candidates.map((x) => x.optionalCoveragePct), [20, 80]);
});

test('ties are independent of candidate order; no optional score is null', () => {
  const r = audit(tiny([{ id: 'headline', required: true, rect: rect(0, 0, 1, 1) }], [
    { id: 'z', rect: rect(0, 0, 12, 12) }, { id: 'a', rect: rect(0, 0, 11, 11) },
  ]));
  assert.equal(r.targets[0].bestCandidate, 'a');
  assert.equal(r.targets[0].candidates[0].optionalCoveragePct, null);
});

test('exit 2 describes malformed data without a valid-looking report', () => {
  const bad = load();
  bad.regions.push(bad.regions[0]);
  const r = run(['-'], JSON.stringify(bad));
  assert.equal(r.status, 2);
  assert.match(r.stderr, /regions\[4\]\.id: duplicate ID product/);
  assert.equal(r.stdout, '');
});

test('invalid JSON and unsupported options return usage/input errors', () => {
  assert.equal(run(['-'], '{bad').status, 2);
  assert.equal(run(['--unknown']).status, 2);
});
