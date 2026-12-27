const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p));

const APPROVED_PNG_SHA256 = '30183f3a01ffbbe0f526c2047a241edb1d4367cf9f0ad5203cb1394a282823a6';
const APPROVED_ICO_SHA256 = '11d9f8699ff8de2250b55aecda79f3a3d449cf9ca4e138dba6ed9793e791c4b8';
const APPROVED_ICNS_SHA256 = '4b3bf43f90d0bb4f144cb097315d1945bceb8d622f630febac8857e2980771f3';
const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');

test('approved ReplayStrike v2 artwork and multi-size icons match provenance', () => {
  assert.equal(sha256(read('build/icon.png')), APPROVED_PNG_SHA256);
  assert.equal(sha256(read('assets/branding/ReplayStrike.png')), APPROVED_PNG_SHA256);
  assert.equal(sha256(read('src-tauri/icons/icon.png')), APPROVED_PNG_SHA256);
  assert.equal(sha256(read('assets/branding/ReplayStrike.ico')), APPROVED_ICO_SHA256);
  assert.equal(sha256(read('src-tauri/icons/icon.ico')), APPROVED_ICO_SHA256);
  assert.equal(sha256(read('src-tauri/icons/icon.icns')), APPROVED_ICNS_SHA256);
  const ico = read('src-tauri/icons/icon.ico');
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 7);
  const prov = JSON.parse(read('assets/branding/provenance.json'));
  assert.equal(prov.sha256, APPROVED_PNG_SHA256);
  assert.equal(prov.ico_sha256, APPROVED_ICO_SHA256);
  assert.equal(prov.icns_sha256, APPROVED_ICNS_SHA256);
});

test('renderer uses the exact approved artwork instead of the placeholder play triangle', () => {
  assert.deepEqual(read('renderer/replaystrike-logo.png'), read('build/icon.png'));
  assert.match(read('renderer/index.html').toString(), /<img class="brand-mark" src="replaystrike-logo.png" alt=""/);
  assert.match(read('renderer/app.css').toString(), /\.brand-mark\s*\{[^}]*object-fit:\s*contain/);
});

test('README displays the approved original, with existing package icon paths retained', () => {
  assert.match(read('README.md').toString(), /<img src="build\/icon.png" alt="ReplayStrike logo"/);
  const config = JSON.parse(read('src-tauri/tauri.conf.json'));
  for (const icon of config.bundle.icon) assert.ok(read('src-tauri/' + icon).length > 0);
});
