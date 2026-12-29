#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const readText = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

// 1. JavaScript syntax validation across renderer and test suites
const jsFiles = [
  'renderer/bridge.js',
  'renderer/library-state.js',
  'renderer/app.js',
  'tests/branding.test.js',
  'tests/library-state.test.js',
  'tests/release-packaging.test.js',
  'tests/e2e-smoke.test.js',
];

for (const rel of jsFiles) {
  const full = path.join(root, rel);
  assert.ok(fs.existsSync(full), `Missing JS file: ${rel}`);
  const source = fs.readFileSync(full, 'utf8');
  new vm.Script(source, { filename: rel });
}

// 2. HTML ID & asset integrity verification
const html = readText('renderer/index.html');
const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));

for (const m of html.matchAll(/\baria-labelledby="([^"]+)"/g)) {
  for (const ref of m[1].trim().split(/\s+/)) {
    assert.ok(htmlIds.has(ref), `aria-labelledby references missing id "${ref}"`);
  }
}

for (const m of html.matchAll(/\b(?:src|href)="([^"#]+)"/g)) {
  const ref = m[1];
  if (/^(?:https?:|data:|mailto:)/i.test(ref)) continue;
  const target = path.join(root, 'renderer', ref);
  assert.ok(fs.existsSync(target) && fs.statSync(target).size > 0, `Missing or empty renderer asset: ${ref}`);
}

const appJs = readText('renderer/app.js');
for (const m of appJs.matchAll(/\$\(\s*'([^']+)'\s*\)/g)) {
  assert.ok(htmlIds.has(m[1]), `renderer/app.js references missing DOM id "${m[1]}"`);
}
for (const m of appJs.matchAll(/attachSplitter\(\s*'([^']+)'/g)) {
  assert.ok(htmlIds.has(m[1]), `attachSplitter references missing DOM id "${m[1]}"`);
}
for (const m of appJs.matchAll(/chipGroup\(\s*'([^']+)'/g)) {
  assert.ok(htmlIds.has(m[1]), `chipGroup references missing DOM id "${m[1]}"`);
}

// 3. Dark-Studio WCAG AA contrast & craft-floor verification
const css = readText('renderer/app.css');
assert.match(css, /color-scheme:\s*dark;/, 'renderer/app.css :root must declare color-scheme: dark');

// Verify self-hosted fonts referenced in @font-face exist on disk
for (const m of css.matchAll(/url\("([^"]+\.woff2)"\)/g)) {
  const fontTarget = path.join(root, 'renderer', m[1]);
  assert.ok(fs.existsSync(fontTarget) && fs.statSync(fontTarget).size > 0, `Missing self-hosted font: ${m[1]}`);
}

// Verify zero hard-coded hex colors outside :root
const rootEnd = css.indexOf('}', css.indexOf(':root'));
const afterRoot = css.slice(rootEnd + 1);
const rawHexMatches = [...afterRoot.matchAll(/#[0-9a-fA-F]{3,8}\b/g)];
assert.equal(rawHexMatches.length, 0, `Found hard-coded hex values outside :root: ${rawHexMatches.map((m) => m[0]).join(', ')}`);

// Verify zero line-height: 1 descender-clipping rules and craft-floor bans
assert.doesNotMatch(css, /line-height:\s*1\s*;/, 'Avoid line-height: 1 which clips descenders');
assert.doesNotMatch(css, /font:\s*[^;]*\/1\s+/, 'Avoid shorthand /1 line-height which clips descenders');
assert.doesNotMatch(css, /border-left:\s*3px\s+solid/, 'Avoid one-sided accent bar on rounded cards/toasts');
assert.doesNotMatch(html, /&times;<\/button>/, 'Replace &times; close buttons with uniform stroke SVG icons');
assert.doesNotMatch(appJs, /'↑'|'↓'/, 'Replace raw Unicode arrow icons with uniform stroke SVG icons');

const token = (name) => {
  const match = css.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
  assert.ok(match, `Missing hex color token ${name} in renderer/app.css`);
  return match[1];
};

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const channels = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(hexA, hexB) {
  const l1 = luminance(hexA);
  const l2 = luminance(hexB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const bgApp = token('--bg-app');
const bgPanel = token('--bg-panel');
const bgRail = token('--bg-rail');
for (const fgName of ['--text', '--text-sec', '--muted']) {
  const fg = token(fgName);
  const ratioApp = contrast(fg, bgApp);
  const ratioPanel = contrast(fg, bgPanel);
  const ratioRail = contrast(fg, bgRail);
  assert.ok(
    ratioApp >= 4.5 && ratioPanel >= 4.5 && ratioRail >= 4.5,
    `Token ${fgName} (${fg}) fails WCAG AA 4.5:1 contrast (app=${ratioApp.toFixed(2)}, panel=${ratioPanel.toFixed(2)}, rail=${ratioRail.toFixed(2)})`
  );
}
const primaryContrast = contrast(token('--accent'), token('--accent-ink'));
assert.ok(primaryContrast >= 4.5, `Primary button contrast too low: ${primaryContrast.toFixed(2)}`);

// Verify Theater + Empty blank-screen guard
assert.match(
  css,
  /\.workspace\[data-mode="theater"\]:not\(\[data-empty="true"\]\)/,
  'Theater mode CSS must guard against hiding empty-library state'
);

// 4. Version & launcher metadata alignment
const pkg = JSON.parse(readText('package.json'));
const tauriConf = JSON.parse(readText('src-tauri/tauri.conf.json'));
const strikeApp = JSON.parse(readText('strike-app.json'));
const cargoToml = readText('src-tauri/Cargo.toml');
const cargoVersion = (cargoToml.match(/^version\s*=\s*"([^"]+)"/m) || [])[1];

assert.equal(pkg.version, tauriConf.version, 'package.json and tauri.conf.json versions must match');
assert.equal(pkg.version, cargoVersion, 'package.json and Cargo.toml versions must match');
assert.equal(pkg.version, strikeApp.version, 'package.json and strike-app.json versions must match');
assert.equal(strikeApp.id, 'replaystrike');
assert.equal(strikeApp.repo, 'Gerbzz/ReplayStrike');
assert.equal(strikeApp.lane, 'bucket_b');
assert.equal(strikeApp.ui_theme, 'pwds-dark-studio');

// 5. Workflow YAML syntax & structure validation
function validateWorkflowYaml(rel) {
  const text = readText(rel);
  assert.doesNotMatch(text, /^\t+/m, `${rel} must use spaces, not tabs, for YAML indentation`);
  const lines = text.split(/\r?\n/);
  let inBlockScalar = false;
  let blockIndent = 0;
  let sawName = false;
  let sawOn = false;
  let sawJobs = false;
  let sawRunsOn = false;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = raw.match(/^ */)[0].length;

    if (inBlockScalar) {
      if (indent > blockIndent) continue;
      inBlockScalar = false;
    }

    assert.equal(indent % 2, 0, `${rel}:${i + 1} has odd indentation (${indent} spaces): ${raw}`);
    if (indent === 0) {
      if (trimmed.startsWith('name:')) sawName = true;
      if (trimmed.startsWith('on:')) sawOn = true;
      if (trimmed.startsWith('jobs:')) sawJobs = true;
    }
    if (trimmed.startsWith('runs-on:')) sawRunsOn = true;

    if (/[>|][-+]?\s*$/.test(trimmed)) {
      inBlockScalar = true;
      blockIndent = indent;
    }
  }
  assert.ok(sawName && sawOn && sawJobs && sawRunsOn, `${rel} missing required top-level GitHub Actions keys`);
}

validateWorkflowYaml('.github/workflows/release-windows.yml');
validateWorkflowYaml('.github/workflows/native-preview.yml');

console.log(
  `UI, craft-floor, workflow & manifest check passed: ${jsFiles.length} JS modules, ${htmlIds.size} DOM IDs, 2 workflows, WCAG AA contrast & zero raw hexes verified, v${pkg.version} aligned.`
);
