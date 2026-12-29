const test = require('node:test');
const assert = require('node:assert/strict');
const LibraryState = require('../renderer/library-state.js');

test('edited-only libraries recover to a populated view', () => {
  assert.equal(LibraryState.recoveryView([{ mine: true }]), 'edits');
  assert.equal(LibraryState.recoveryView([{ mine: true }, { mine: false }]), 'all');
});

test('held selection keys cannot toggle a clip twice', () => {
  assert.equal(LibraryState.cardKeyAction({ key: 'Enter', ctrlKey: true, repeat: false }), 'select');
  assert.equal(LibraryState.cardKeyAction({ key: ' ', shiftKey: true, repeat: true }), null);
  assert.equal(LibraryState.cardKeyAction({ key: 'Enter', repeat: false }), 'open');
});

test('card key handler suppresses held Space scrolling and selection repeats', () => {
  const card = {};
  let selections = 0;
  let opens = 0;
  let prevented = 0;
  const event = { target: card, key: ' ', shiftKey: true, repeat: true, preventDefault() { prevented++; } };
  LibraryState.handleCardKeydown(event, card, () => selections++, () => opens++);
  assert.equal(prevented, 1);
  assert.equal(selections, 0);
  assert.equal(opens, 0);
  event.repeat = false;
  LibraryState.handleCardKeydown(event, card, () => selections++, () => opens++);
  assert.equal(prevented, 2);
  assert.equal(selections, 1);
});

test('studio timecode formatting supports compact and tenth-second precision', () => {
  assert.equal(LibraryState.fmtTimecode(0, false), '0:00');
  assert.equal(LibraryState.fmtTimecode(65.4, false), '1:05');
  assert.equal(LibraryState.fmtTimecode(65.42, true), '01:05.4');
  assert.equal(LibraryState.fmtTimecode(3661.9, true), '1:01:01.9');
});

test('frame stepping uses clip frame rate and clamps to clip bounds', () => {
  assert.equal(LibraryState.stepFrameTime(1.0, 10.0, 50, 1), 1.02);
  assert.equal(LibraryState.stepFrameTime(0.01, 10.0, 50, -2), 0);
  assert.equal(LibraryState.stepFrameTime(9.99, 10.0, 60, 5), 10);
});

test('filterClips applies view, quickFilter, codec/game search, and sort cleanly', () => {
  const sample = [
    {
      name: 'Mirage A Clutch',
      game: 'Counter-Strike 2',
      mine: false,
      mtime: 200,
      size: 50,
      hype: 2,
      edit: { trim: [2, 12], moment: 8 },
      meta: { duration: 20, fps: 120, codec: 'h264' },
    },
    {
      name: 'Ascent Ace',
      game: 'Valorant',
      mine: false,
      mtime: 300,
      size: 80,
      hype: 0,
      edit: { style: 'cinematic' },
      meta: { duration: 45, fps: 30, codec: 'hevc' },
    },
    {
      name: 'Highlight Reel 2026',
      game: 'My edits',
      mine: true,
      kind: 'Reel',
      mtime: 400,
      size: 120,
      meta: { duration: 30, fps: 60, codec: 'h264' },
    },
  ];

  assert.equal(LibraryState.filterClips(sample, { view: 'all' }).length, 2);
  assert.equal(LibraryState.filterClips(sample, { view: 'edits' }).length, 1);
  assert.equal(LibraryState.filterClips(sample, { view: 'all', quickFilter: 'trimmed' }).length, 2);
  assert.equal(LibraryState.filterClips(sample, { view: 'all', quickFilter: 'hype' })[0].name, 'Mirage A Clutch');
  assert.equal(LibraryState.filterClips(sample, { view: 'all', quickFilter: 'fps60' })[0].name, 'Mirage A Clutch');
  assert.equal(LibraryState.filterClips(sample, { view: 'all', query: 'hevc' })[0].name, 'Ascent Ace');
  assert.equal(LibraryState.filterClips(sample, { view: 'all', sort: 'name' })[0].name, 'Ascent Ace');
});

test('resamplePeaks preserves real PCM peaks and never fabricates bars for silent clips', () => {
  assert.deepEqual(LibraryState.resamplePeaks([], 60), []);
  const src = [0.1, 0.2, 0.95, 0.15, 0.1, 0.1, 0.8, 0.1];
  const resampled = LibraryState.resamplePeaks(src, 16);
  assert.equal(resampled.length, 16);
  assert.ok(Math.max(...resampled) >= 0.9);
  assert.equal(LibraryState.syntheticWaveform, undefined);
});

test('sanitizeTitle, titleOpacityAt, and fadeAlphaAt match FFmpeg export rules', () => {
  const res = LibraryState.sanitizeTitle("Ace! #1 it's: (clutch)");
  assert.equal(res.clean, 'Ace! #1 its clutch');
  assert.deepEqual(res.stripped, ["'", ':', '(', ')']);

  assert.equal(LibraryState.titleOpacityAt(-0.1), 0);
  assert.ok(LibraryState.titleOpacityAt(0.15) > 0.4 && LibraryState.titleOpacityAt(0.15) < 0.6);
  assert.equal(LibraryState.titleOpacityAt(1.5), 1);
  assert.ok(LibraryState.titleOpacityAt(2.85) > 0.4 && LibraryState.titleOpacityAt(2.85) < 0.6);
  assert.equal(LibraryState.titleOpacityAt(3.2), 0);

  assert.equal(LibraryState.fadeAlphaAt(0.0, 10.0, true), 0);
  assert.equal(LibraryState.fadeAlphaAt(2.0, 10.0, true), 1);
  assert.ok(LibraryState.fadeAlphaAt(9.8, 10.0, true) < 0.5);
  assert.equal(LibraryState.fadeAlphaAt(0.0, 1.0, true), 1);
});

test('clampPaneWidths and clampStageHeight protect usability at minimum 980x640 window', () => {
  const roomy = LibraryState.clampPaneWidths(228, 344, 1400, 'studio');
  assert.deepEqual(roomy, { sidebar: 228, inspector: 344 });

  const compactDefault = LibraryState.clampPaneWidths(228, 344, 980, 'studio');
  assert.ok(980 - compactDefault.sidebar - compactDefault.inspector - 10 >= 460, '980px studio reserves >=460px for center stage');
  assert.ok(compactDefault.sidebar >= 184 && compactDefault.inspector >= 296);

  const narrow = LibraryState.clampPaneWidths(340, 460, 980, 'studio', 390);
  assert.ok(narrow.sidebar + narrow.inspector + 10 + 390 <= 980);
  assert.ok(narrow.sidebar >= 176);
  assert.ok(narrow.inspector >= 280);

  const theaterNarrow = LibraryState.clampPaneWidths(228, 460, 820, 'theater', 390);
  assert.equal(theaterNarrow.inspector, 425);

  const minHeightStage = LibraryState.clampStageHeight(520, 640, 'studio');
  assert.ok(minHeightStage <= 364, `stage height ${minHeightStage} must leave room for bin pane at 640px height`);
});

test('buildRulerTicks avoids duplicate labels on short clips and formatExportSummary prevents dangling separators', () => {
  const short4s = LibraryState.buildRulerTicks(4.0).map((t) => t.label);
  assert.equal(new Set(short4s).size, short4s.length, `Duplicate ticks on 4s clip: ${short4s.join(', ')}`);
  assert.deepEqual(short4s, ['0:00', '0:01', '0:02', '0:03', '0:04']);

  const veryShort = LibraryState.buildRulerTicks(1.6).map((t) => t.label);
  assert.equal(new Set(veryShort).size, veryShort.length, `Duplicate ticks on 1.6s clip: ${veryShort.join(', ')}`);

  const sumShort = LibraryState.formatExportSummary(['0:07 trim', 'Cinematic', '0.5×'], 3);
  assert.equal(sumShort.text, '0:07 trim · Cinematic · 0.5×');

  const sumLong = LibraryState.formatExportSummary(['0:07 trim', 'Cinematic', '9:16', '0.5×', 'Music'], 3);
  assert.equal(sumLong.text, '0:07 trim · Cinematic · +3');
  assert.equal(sumLong.full, '0:07 trim · Cinematic · 9:16 · 0.5× · Music');
});

test('undo/redo history stack supports snapshot push, undo, redo, and dedupe', () => {
  const h = LibraryState.createHistory(10);
  h.reset({ trim: [0, 20], fx: { style: 'none' } });
  assert.equal(h.canUndo(), false);
  assert.equal(h.push({ trim: [0, 20], fx: { style: 'none' } }), false);
  assert.equal(h.push({ trim: [2, 18], fx: { style: 'cinematic' } }), true);
  assert.equal(h.canUndo(), true);
  const undone = h.undo();
  assert.equal(undone.fx.style, 'none');
  assert.equal(h.canRedo(), true);
  const redone = h.redo();
  assert.equal(redone.fx.style, 'cinematic');
});
