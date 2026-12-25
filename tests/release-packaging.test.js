const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const readText = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('strike-app.json defines canonical PWDS Strike Launcher Bucket B metadata', () => {
  const meta = JSON.parse(readText('strike-app.json'));
  const requiredKeys = [
    'id',
    'name',
    'repo',
    'category',
    'lane',
    'upstream',
    'upstream_commit',
    'stack',
    'binary_name',
    'portable_zip_pattern',
    'appdata_dir',
    'ui_theme',
    'release_workflow',
  ];
  for (const key of requiredKeys) {
    assert.ok(Object.prototype.hasOwnProperty.call(meta, key), `Missing required key "${key}" in strike-app.json`);
  }
  assert.equal(meta.id, 'replaystrike');
  assert.equal(meta.name, 'ReplayStrike');
  assert.equal(meta.repo, 'Gerbzz/ReplayStrike');
  assert.equal(meta.lane, 'bucket_b');
  assert.equal(meta.binary_name, 'replaystrike.exe');
  assert.equal(meta.portable_zip_pattern, 'ReplayStrike-windows-x64.zip');
  assert.equal(meta.appdata_dir, '%APPDATA%\\ReplayStrike');
  assert.equal(meta.ui_theme, 'pwds-dark-studio');
  assert.equal(meta.release_workflow, '.github/workflows/release-windows.yml');
  assert.ok(fs.existsSync(path.join(root, meta.release_workflow)));
});

test('release-windows.yml builds Tauri release with bundled sidecars and publishes portable zip + manifest', () => {
  const yml = readText('.github/workflows/release-windows.yml');
  assert.match(yml, /runs-on:\s*windows-latest/);
  assert.match(yml, /workflow_dispatch:/);
  assert.match(yml, /-\s*'v\*'/);
  assert.match(yml, /scripts\/fetch-binaries\.ps1/);
  assert.match(yml, /npm run build/);
  assert.match(yml, /ReplayStrike-windows-x64\.zip/);
  assert.match(yml, /build-manifest\.json/);
  assert.match(yml, /replaystrike\.exe/);
  assert.match(yml, /ffmpeg\.exe/);
  assert.match(yml, /ffprobe\.exe/);
  assert.match(yml, /whisper\/whisper-cli\.exe/);
  assert.match(yml, /actions\/upload-artifact@v4/);
  assert.match(yml, /softprops\/action-gh-release@v2/);
});

test('PROJECT.md documents architecture and Dark-Studio UI without leaked local paths', () => {
  const doc = readText('PROJECT.md');
  assert.match(doc, /# ReplayStrike/);
  assert.match(doc, /pwds-dark-studio/);
  assert.match(doc, /ReplayStrike-windows-x64\.zip/);
  assert.doesNotMatch(doc, /[A-Za-z]:\\Users\\/i);
});
