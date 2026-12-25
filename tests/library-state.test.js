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
      edit: null,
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
  assert.equal(LibraryState.filterClips(sample, { view: 'all', quickFilter: 'trimmed' })[0].name, 'Mirage A Clutch');
  assert.equal(LibraryState.filterClips(sample, { view: 'all', quickFilter: 'hype' })[0].name, 'Mirage A Clutch');
  assert.equal(LibraryState.filterClips(sample, { view: 'all', quickFilter: 'fps60' })[0].name, 'Mirage A Clutch');
  assert.equal(LibraryState.filterClips(sample, { view: 'all', query: 'hevc' })[0].name, 'Ascent Ace');
  assert.equal(LibraryState.filterClips(sample, { view: 'all', sort: 'name' })[0].name, 'Ascent Ace');
});

test('syntheticWaveform is deterministic and boosts hype moment timestamps', () => {
  const base = LibraryState.syntheticWaveform('clip-abc', 60, 30, []);
  const same = LibraryState.syntheticWaveform('clip-abc', 60, 30, []);
  const boosted = LibraryState.syntheticWaveform('clip-abc', 60, 30, [{ t: 15, score: 5.5 }]);
  assert.equal(base.length, 60);
  assert.deepEqual(base, same);
  assert.ok(boosted[30] > base[30]);
});

test('clampPaneWidths preserves center stage minimum width on narrow viewports', () => {
  const roomy = LibraryState.clampPaneWidths(228, 344, 1400, 'studio');
  assert.deepEqual(roomy, { sidebar: 228, inspector: 344 });

  const narrow = LibraryState.clampPaneWidths(340, 460, 980, 'studio', 390);
  assert.ok(narrow.sidebar + narrow.inspector + 10 + 390 <= 980);
  assert.ok(narrow.sidebar >= 176);
  assert.ok(narrow.inspector >= 280);

  const theaterNarrow = LibraryState.clampPaneWidths(228, 460, 820, 'theater', 390);
  assert.equal(theaterNarrow.inspector, 425);
});

