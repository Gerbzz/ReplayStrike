const api = window.replaystrike;
const $ = (id) => document.getElementById(id);

const STYLE_OPTIONS = [
  ['none', 'Original'],
  ['cinematic', 'Cinematic'],
  ['vibrant', 'Vibrant'],
  ['noir', 'Noir'],
];
const FORMAT_OPTIONS = [
  ['original', '16:9 Landscape'],
  ['vertical', '9:16 Crop'],
  ['vertical-fit', '9:16 Blur fit'],
  ['square', '1:1 Square'],
];
const FORMAT_BADGES = {
  original: '',
  vertical: '9:16 CROP',
  'vertical-fit': '9:16 BLUR FIT',
  square: '1:1 SQUARE',
};
const SLOW_BEFORE = 0.6; // keep in step with src-tauri/src/ffmpeg.rs
const SLOW_AFTER = 0.9;
const LAYOUT_KEY = 'replaystrike.studioLayout.v1';

const blankFx = () => ({
  style: 'none',
  format: 'original',
  moment: null,
  title: '',
  fades: false,
  music: null,
  gameVol: 1,
});

function loadLayoutPrefs() {
  try {
    return JSON.parse(localStorage.getItem(LAYOUT_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

const savedPrefs = loadLayoutPrefs();

const state = {
  clips: [],
  sources: [],
  loading: true,
  mode: ['studio', 'browser', 'theater'].includes(savedPrefs.mode) ? savedPrefs.mode : 'studio',
  density: savedPrefs.density === 'list' ? 'list' : 'grid',
  inspectorTab: 'fx',
  view: 'all', // 'all' (recordings) | 'edits' | 'shared' | 'game'
  game: null,
  quickFilter: 'all', // 'all' | 'trimmed' | 'hype' | 'fps60'
  query: '',
  sort: 'new',
  selected: [], // clip paths, in the order they were picked
  current: null,
  duration: 0,
  playhead: 0,
  trim: [0, 0],
  loopTrim: true,
  baseSpeed: 1,
  muted: false,
  pendingAutoplay: false,
  fx: blankFx(),
  reelFx: blankFx(),
  reelMode: 'reel', // 'reel' | 'montage'
  montage: { count: 5 },
  hype: { engine: false, model: false, modelMB: 0 },
  analysis: null,
  exportDir: 'Videos\\ReplayStrike',
  busy: false,
  jobId: null,
  onProgress: null,
  layout: {
    sidebar: LibraryState.clampSize(savedPrefs.sidebar, 184, 340, 228),
    inspector: LibraryState.clampSize(savedPrefs.inspector, 296, 460, 344),
    stage: LibraryState.clampSize(savedPrefs.stage, 240, 680, 430),
  },
};

const cards = new Map(); // clip path -> card element

function saveLayoutPrefs() {
  try {
    localStorage.setItem(
      LAYOUT_KEY,
      JSON.stringify({
        mode: state.mode,
        density: state.density,
        sidebar: state.layout.sidebar,
        inspector: state.layout.inspector,
        stage: state.layout.stage,
      })
    );
  } catch {
    // storage disabled in private webviews
  }
}

function applyLayoutVars() {
  const effectiveMode = $('workspace') && $('workspace').dataset.empty === 'true' ? 'browser' : state.mode;
  const clamped = LibraryState.clampPaneWidths(
    state.layout.sidebar,
    state.layout.inspector,
    window.innerWidth,
    effectiveMode
  );
  const root = document.documentElement.style;
  root.setProperty('--sidebar-w', `${clamped.sidebar}px`);
  root.setProperty('--inspector-w', `${clamped.inspector}px`);
  root.setProperty('--stage-h', `${state.layout.stage}px`);
  const leftSplit = $('splitLeft');
  if (leftSplit) leftSplit.setAttribute('aria-valuenow', String(clamped.sidebar));
  const rightSplit = $('splitRight');
  if (rightSplit) rightSplit.setAttribute('aria-valuenow', String(clamped.inspector));
  const stageSplit = $('splitStage');
  if (stageSplit) stageSplit.setAttribute('aria-valuenow', String(state.layout.stage));
}

applyLayoutVars();
window.addEventListener('resize', () => {
  applyLayoutVars();
  layoutFrame();
});

/* ---------- helpers ---------- */

const fmtDur = (s) => LibraryState.fmtTimecode(s, false);
const fmtPrecise = (s) => LibraryState.fmtTimecode(s, true);

function fmtSize(bytes) {
  const mb = (bytes || 0) / 1048576;
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
}

function fmtDate(ms) {
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function dayGroup(ms) {
  const d = new Date(ms);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(d);
  target.setHours(0, 0, 0, 0);
  const days = Math.floor((today - target) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return 'This week';
  return d.toLocaleString(undefined, { month: 'long', year: 'numeric' });
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function svgIcon(pathsMarkup, viewBox = '0 0 16 16') {
  const tpl = document.createElement('template');
  tpl.innerHTML = `<svg viewBox="${viewBox}" aria-hidden="true">${pathsMarkup}</svg>`;
  return tpl.content.firstElementChild;
}

function toast(message) {
  const t = el('div', 'toast', message);
  $('toasts').append(t);
  setTimeout(() => t.remove(), 4400);
}

function errorText(err) {
  return String((err && err.message) || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

const fileUrl = (file) => api.fileUrl(file);
const fxPayload = (fx) => ({ ...fx, music: fx.music ? fx.music.path : null });
const fxActive = (fx) =>
  fx.style !== 'none' ||
  fx.format !== 'original' ||
  fx.moment != null ||
  Boolean(fx.title.trim()) ||
  fx.fades ||
  Boolean(fx.music) ||
  fx.gameVol !== 1;

function chipGroup(containerId, options, fx, key, onChange) {
  const box = $(containerId);
  const render = () => {
    box.replaceChildren(
      ...options.map(([value, label]) => {
        const b = el('button', 'chip' + (fx()[key] === value ? ' active' : ''), label);
        b.type = 'button';
        b.dataset.value = value;
        b.setAttribute('aria-pressed', String(fx()[key] === value));
        b.addEventListener('click', () => {
          fx()[key] = value;
          render();
          if (onChange) onChange();
        });
        return b;
      })
    );
  };
  render();
  return render;
}

/* ---------- workspace modes, tabs & resizable splitters ---------- */

function setWorkspaceMode(mode) {
  if (!['studio', 'browser', 'theater'].includes(mode)) return;
  state.mode = mode;
  $('workspace').dataset.mode = mode;
  for (const [id, m] of [
    ['modeStudio', 'studio'],
    ['modeBrowser', 'browser'],
    ['modeTheater', 'theater'],
  ]) {
    const active = m === mode;
    $(id).classList.toggle('active', active);
    $(id).setAttribute('aria-selected', String(active));
  }
  applyLayoutVars();
  saveLayoutPrefs();
  requestAnimationFrame(layoutFrame);
}

function setInspectorTab(tab) {
  state.inspectorTab = tab;
  for (const [btnId, panelId, key] of [
    ['tabFx', 'panelFx', 'fx'],
    ['tabHype', 'panelHype', 'hype'],
    ['tabFile', 'panelFile', 'file'],
  ]) {
    const active = key === tab;
    $(btnId).classList.toggle('active', active);
    $(btnId).setAttribute('aria-selected', String(active));
    $(panelId).hidden = !active;
  }
}

function setDensity(density) {
  state.density = density === 'list' ? 'list' : 'grid';
  $('grid').classList.toggle('list-mode', state.density === 'list');
  $('viewGrid').classList.toggle('active', state.density === 'grid');
  $('viewList').classList.toggle('active', state.density === 'list');
  saveLayoutPrefs();
}

for (const id of ['modeStudio', 'modeBrowser', 'modeTheater']) {
  $(id).addEventListener('click', () => setWorkspaceMode($(id).dataset.mode));
}
$('toggleTheater').addEventListener('click', () => {
  setWorkspaceMode(state.mode === 'theater' ? 'studio' : 'theater');
});

for (const id of ['tabFx', 'tabHype', 'tabFile']) {
  $(id).addEventListener('click', () => setInspectorTab($(id).dataset.tab));
}

$('viewGrid').addEventListener('click', () => setDensity('grid'));
$('viewList').addEventListener('click', () => setDensity('list'));

function attachSplitter(splitterId, getNextValue, applyValue, resetValue, keyAxis, minVal, maxVal, getCurrent) {
  const bar = $(splitterId);
  bar.setAttribute('aria-valuemin', String(minVal));
  bar.setAttribute('aria-valuemax', String(maxVal));
  bar.setAttribute('aria-valuenow', String(getCurrent()));
  let active = false;
  bar.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    active = true;
    bar.classList.add('dragging');
    bar.setPointerCapture(ev.pointerId);
  });
  bar.addEventListener('pointermove', (ev) => {
    if (!active || !bar.hasPointerCapture(ev.pointerId)) return;
    applyValue(getNextValue(ev));
    applyLayoutVars();
    layoutFrame();
  });
  const finish = () => {
    if (!active) return;
    active = false;
    bar.classList.remove('dragging');
    saveLayoutPrefs();
  };
  bar.addEventListener('pointerup', finish);
  bar.addEventListener('pointercancel', finish);
  bar.addEventListener('dblclick', () => {
    applyValue(resetValue);
    applyLayoutVars();
    saveLayoutPrefs();
    layoutFrame();
  });
  bar.addEventListener('keydown', (ev) => {
    const step = ev.shiftKey ? 40 : 16;
    let next = null;
    if (ev.key === 'Home') {
      next = resetValue;
    } else if (keyAxis === 'left' && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) {
      next = LibraryState.clampSize(getCurrent() + (ev.key === 'ArrowRight' ? step : -step), minVal, maxVal, resetValue);
    } else if (keyAxis === 'right' && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) {
      next = LibraryState.clampSize(getCurrent() + (ev.key === 'ArrowLeft' ? step : -step), minVal, maxVal, resetValue);
    } else if (keyAxis === 'stage' && (ev.key === 'ArrowUp' || ev.key === 'ArrowDown')) {
      const maxStage = Math.max(260, Math.round($('centerCol').clientHeight * 0.74));
      next = LibraryState.clampSize(getCurrent() + (ev.key === 'ArrowDown' ? step : -step), minVal, maxStage, resetValue);
    }
    if (next != null) {
      ev.preventDefault();
      ev.stopPropagation();
      applyValue(next);
      applyLayoutVars();
      saveLayoutPrefs();
      layoutFrame();
    }
  });
}

attachSplitter(
  'splitLeft',
  (ev) => LibraryState.clampSize(ev.clientX, 184, 340, 228),
  (v) => (state.layout.sidebar = v),
  228,
  'left',
  184,
  340,
  () => state.layout.sidebar
);
attachSplitter(
  'splitRight',
  (ev) => LibraryState.clampSize(window.innerWidth - ev.clientX, 296, 460, 344),
  (v) => (state.layout.inspector = v),
  344,
  'right',
  296,
  460,
  () => state.layout.inspector
);
attachSplitter(
  'splitStage',
  (ev) => {
    const top = $('centerCol').getBoundingClientRect().top;
    const maxStage = Math.max(260, Math.round($('centerCol').clientHeight * 0.74));
    return LibraryState.clampSize(ev.clientY - top, 240, maxStage, 430);
  },
  (v) => (state.layout.stage = v),
  430,
  'stage',
  240,
  680,
  () => state.layout.stage
);

/* ---------- library ---------- */

const VIEW_NAMES = { all: 'All clips', edits: 'My edits', shared: 'Shared links' };
const VIEW_HINTS = {
  edits:
    'Open any clip and choose Save edited copy, Copy for Discord, or Send to YouTube, or select clips to build a highlight reel.',
  shared: 'Clips uploaded to Streamable appear here with their instant playback link.',
};

function visibleClips() {
  return LibraryState.filterClips(state.clips, {
    view: state.view,
    game: state.game,
    quickFilter: state.quickFilter,
    query: state.query,
    sort: state.sort,
  });
}

function fmtResBadge(meta) {
  if (!meta || !meta.height) return '';
  const res = meta.height >= 2160 ? '4K' : meta.height >= 1440 ? '1440p' : meta.height >= 1080 ? '1080p' : `${meta.height}p`;
  return meta.fps ? `${res}${meta.fps}` : res;
}

function fillCard(card, clip) {
  const thumb = card.querySelector('.thumb');
  thumb.replaceChildren();
  if (clip.thumb) {
    const img = el('img');
    img.src = clip.thumb;
    img.alt = '';
    img.loading = 'lazy';
    thumb.append(img);
  } else {
    const ph = el('div', 'thumb-placeholder');
    ph.append(svgIcon('<rect x="2" y="3.5" width="12" height="9" rx="1.6"/><path d="m6.5 6 3.8 2-3.8 2Z"/>'));
    thumb.append(ph);
  }
  if (clip.meta) {
    thumb.append(el('span', 'badge dur', fmtDur(clip.meta.duration)));
    const res = fmtResBadge(clip.meta);
    if (res) thumb.append(el('span', 'badge res', res));
  }
  if (clip.hype) {
    thumb.append(el('span', 'badge hype-pill', `${clip.hype} hype`));
  }
  if (clip.mine) {
    thumb.append(el('span', 'badge kind', clip.kind || 'Edit'));
  } else if (clip.upload) {
    thumb.append(el('span', 'badge shared', 'Shared'));
  } else if (LibraryState.hasSavedEdit(clip)) {
    thumb.append(el('span', 'badge trimmed', 'Trimmed'));
  }
}

function attachHoverPreview(card, clip) {
  let timer;
  let preview;
  const stop = () => {
    clearTimeout(timer);
    if (preview) preview.remove();
    preview = null;
  };
  card.addEventListener('mouseenter', () => {
    timer = setTimeout(() => {
      if (!clip.meta || (state.current && state.current.path === clip.path && !video.paused)) return;
      preview = el('video');
      preview.muted = true;
      preview.loop = true;
      preview.playsInline = true;
      preview.src = `${fileUrl(clip.path)}#t=${Math.floor(clip.meta.duration * 0.3)}`;
      preview.addEventListener('error', stop);
      card.querySelector('.thumb').append(preview);
      preview.play().catch(() => {});
    }, 420);
  });
  card.addEventListener('mouseleave', stop);
  card.addEventListener('click', stop);
}

function toggleSelected(clip) {
  const i = state.selected.indexOf(clip.path);
  if (i >= 0) state.selected.splice(i, 1);
  else state.selected.push(clip.path);
  renderSelection();
}

function syncActiveCardClasses() {
  const activePath = state.current ? state.current.path : null;
  for (const [file, card] of cards) {
    const isActive = file === activePath;
    card.classList.toggle('active-clip', isActive);
    const tag = card.querySelector('.playing-tag');
    if (tag) tag.hidden = !isActive;
  }
}

function renderSelection() {
  state.selected = state.selected.filter((p) => state.clips.some((c) => c.path === p));
  for (const [file, card] of cards) {
    const n = state.selected.indexOf(file);
    card.classList.toggle('selected', n >= 0);
    const pick = card.querySelector('.pick');
    pick.textContent = n >= 0 ? String(n + 1) : '';
    pick.setAttribute('aria-pressed', String(n >= 0));
  }
  const count = state.selected.length;
  $('grid').classList.toggle('picking', count > 0);
  $('selbar').hidden = count === 0;
  $('selCount').textContent = `${count} clip${count === 1 ? '' : 's'} selected`;
  $('makeReel').disabled = count < 2;
  $('makeMontage').hidden = !state.hype.engine;

  const list = visibleClips();
  const allVisiblePicked = list.length > 0 && list.every((c) => state.selected.includes(c.path));
  $('selectAllBtn').textContent = allVisiblePicked ? 'Deselect visible' : 'Select visible';
  $('selectAllBtn').disabled = list.length === 0;
}

function renderGrid() {
  const list = visibleClips();
  const grid = $('grid');
  const grouped = state.sort === 'new' || state.sort === 'old';
  const nodes = [];
  let lastGroup = null;
  cards.clear();

  for (const clip of list) {
    if (grouped) {
      const g = dayGroup(clip.mtime);
      if (g !== lastGroup) nodes.push(el('div', 'group', g));
      lastGroup = g;
    }
    const card = el('div', 'card');
    card.tabIndex = 0;
    card.setAttribute('role', 'button');

    const pick = el('button', 'pick');
    pick.type = 'button';
    pick.setAttribute('aria-label', `Select ${clip.name} for highlight reel`);
    pick.addEventListener('click', (ev) => {
      ev.stopPropagation();
      toggleSelected(clip);
    });

    const body = el('div', 'card-body');
    const titleRow = el('div', 'card-title-row');
    const activeTag = el('span', 'playing-tag', 'STAGE');
    activeTag.hidden = !(state.current && state.current.path === clip.path);
    titleRow.append(el('div', 'card-title', clip.name), activeTag);

    const from = clip.mine && clip.game === 'My edits' ? [] : [clip.game];
    const subParts = [...from, fmtDate(clip.mtime), fmtSize(clip.size)];
    body.append(titleRow, el('div', 'card-sub', subParts.join(' · ')));

    card.append(pick, el('div', 'thumb'), body);
    fillCard(card, clip);
    card.addEventListener('click', (ev) => {
      if (ev.ctrlKey || ev.shiftKey) {
        toggleSelected(clip);
      } else {
        if (state.mode === 'browser') setWorkspaceMode('studio');
        openPlayer(clip, { autoplay: true });
      }
    });
    card.addEventListener('keydown', (ev) => {
      LibraryState.handleCardKeydown(
        ev,
        card,
        () => toggleSelected(clip),
        () => {
          if (state.mode === 'browser') setWorkspaceMode('studio');
          openPlayer(clip, { autoplay: true });
        }
      );
    });
    attachHoverPreview(card, clip);
    cards.set(clip.path, card);
    nodes.push(card);
  }

  grid.replaceChildren(...nodes);
  grid.classList.toggle('list-mode', state.density === 'list');

  const noLibrary = !state.loading && state.clips.length === 0;
  const noResults = !state.loading && !noLibrary && list.length === 0;
  $('workspace').dataset.empty = String(noLibrary);
  applyLayoutVars();
  $('loadingState').hidden = !state.loading;
  grid.hidden = state.loading || noLibrary || noResults;
  $('empty').hidden = !noLibrary;
  $('resultsEmpty').hidden = !noResults;

  if (noResults) {
    const searching = Boolean(state.query.trim());
    const filtering = state.quickFilter !== 'all';
    $('resultsHeading').textContent = searching
      ? 'No matching clips'
      : filtering
        ? 'No clips match this filter'
        : state.view === 'edits'
          ? 'No edited clips yet'
          : state.view === 'shared'
            ? 'No shared clips yet'
            : 'No original clips in this view';
    $('resultsText').textContent = searching
      ? `Nothing in this view matched "${state.query.trim()}". Try another search term or clear the query.`
      : filtering
        ? 'Clear the active quick filter to show every clip in this view.'
        : VIEW_HINTS[state.view] || 'There are no clips in this view yet.';
    $('resultsAction').textContent = searching
      ? 'Clear search'
      : filtering
        ? 'Show all clips in view'
        : LibraryState.recoveryView(state.clips) === 'all'
          ? 'Browse all clips'
          : 'Browse my edits';
  }

  const headingLabel = state.view === 'game' ? state.game : VIEW_NAMES[state.view];
  $('heading').textContent = `${headingLabel} (${list.length})`;
  syncActiveCardClasses();
  renderSelection();
  updateStepNavButtons(list);
}

function renderSidebar() {
  const recordings = state.clips.filter((c) => !c.mine);
  const counts = new Map();
  for (const c of recordings) counts.set(c.game, (counts.get(c.game) || 0) + 1);
  if (state.view === 'game' && !counts.has(state.game)) {
    state.view = 'all';
    state.game = null;
  }

  const viewIcons = {
    all: '<rect x="2" y="3" width="12" height="10" rx="1.8"/><path d="m6.4 5.8 4.2 2.2-4.2 2.2Z"/>',
    edits: '<path d="M2.5 11.5 11.2 2.8l2 2-8.7 8.7H2.5Z"/><path d="M9.5 4.5l2 2"/>',
    shared: '<path d="M6.8 9.2 9.2 6.8"/><path d="M5.4 10.6a2.4 2.4 0 0 1 0-3.4l1.7-1.7a2.4 2.4 0 0 1 3.4 0"/><path d="M10.6 5.4a2.4 2.4 0 0 1 0 3.4l-1.7 1.7a2.4 2.4 0 0 1-3.4 0"/>',
  };

  const makeNavItem = (view, game, label, count) => {
    const active = state.view === view && (view !== 'game' || state.game === game);
    const b = el('button', 'game' + (active ? ' active' : ''));
    b.type = 'button';
    b.dataset.view = view;
    const left = el('span', 'game-label');
    if (view === 'game') {
      left.append(el('span', 'game-dot'), el('span', null, label));
    } else {
      left.append(svgIcon(viewIcons[view]), el('span', null, label));
    }
    b.append(left, el('span', 'count', String(count)));
    b.addEventListener('click', () => {
      state.view = view;
      state.game = game;
      renderSidebar();
      renderGrid();
    });
    return b;
  };

  $('navViews').replaceChildren(
    makeNavItem('all', null, VIEW_NAMES.all, recordings.length),
    makeNavItem('edits', null, VIEW_NAMES.edits, state.clips.length - recordings.length),
    makeNavItem('shared', null, VIEW_NAMES.shared, state.clips.filter((c) => c.upload).length)
  );

  const sortedGames = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  $('gamesTotalMeta').textContent = sortedGames.length ? String(sortedGames.length) : '';
  if (sortedGames.length) {
    $('games').replaceChildren(...sortedGames.map(([game, count]) => makeNavItem('game', game, game, count)));
  } else {
    $('games').replaceChildren(el('div', 'side-empty-note', 'Detected games appear here'));
  }

  const found = state.sources.filter((s) => s.exists);
  const totalBytes = state.clips.reduce((acc, c) => acc + (c.size || 0), 0);
  const watchText = found.length
    ? `Watching ${found.length} folder${found.length === 1 ? '' : 's'}`
    : 'No active folders found';
  $('watchDot').classList.toggle('off', found.length === 0);
  $('sourcesSummary').textContent = watchText;
  $('libraryTotals').textContent = `${state.clips.length} clip${state.clips.length === 1 ? '' : 's'} · ${fmtSize(totalBytes)}`;
  $('statusBarSources').textContent = `${watchText} · ${state.clips.length} clip${state.clips.length === 1 ? '' : 's'}`;

  $('emptyText').textContent = `Checked ${state.sources.length} recorder locations (NVIDIA, Xbox Game Bar, AMD ReLive, Medal, Outplayed, Videos) and found no video files yet. Record a game clip or point ReplayStrike at your clips directory.`;
  $('emptySources').replaceChildren(
    ...state.sources.slice(0, 7).map((s) => {
      const chip = el('span', 'source-chip');
      chip.append(el('span', 'dot' + (s.exists ? ' on' : '')), el('span', null, s.label));
      chip.title = s.path;
      return chip;
    })
  );
}

function renderSources() {
  $('sourceList').replaceChildren(
    ...state.sources.map((s) => {
      const li = el('li');
      const info = el('div');
      info.append(
        el(
          'div',
          null,
          `${s.label}${s.exists ? ` · ${s.count} clip${s.count === 1 ? '' : 's'}` : ' · not present on this PC'}`
        ),
        el('div', 'source-path', s.path)
      );
      li.append(el('span', 'dot' + (s.exists ? ' on' : '')), info);
      if (s.kind === 'user') {
        const rm = el('button', 'btn ghost small', 'Remove');
        rm.type = 'button';
        rm.addEventListener('click', async () => {
          await api.removeFolder(s.path);
          await rescan();
        });
        li.append(rm);
      } else {
        li.append(el('span'));
      }
      return li;
    })
  );
}

async function rescan() {
  const result = await api.scan();
  state.loading = false;
  state.clips = result.clips;
  state.sources = result.sources;

  if (state.current) {
    const refreshed = state.clips.find((c) => c.path === state.current.path);
    if (refreshed) {
      state.current = refreshed;
      renderStageClipHeader(refreshed);
      renderClipDetails(refreshed);
    } else {
      clearStage();
    }
  }

  renderSidebar();
  renderGrid();
  renderSources();

  if (!state.current && state.clips.length > 0) {
    const initialList = visibleClips();
    const first = initialList[0] || state.clips[0];
    if (first) openPlayer(first, { autoplay: false });
  }
}

/* ---------- studio stage & timeline ---------- */

const video = $('video');
const screen = $('screen');

function slowWindow() {
  const m = state.fx.moment;
  const [a, b] = state.trim;
  if (m == null || m < a || m > b) return null;
  return [Math.max(a, m - SLOW_BEFORE), Math.min(b, m + SLOW_AFTER)];
}

function syncPlayButton() {
  const playing = Boolean(state.current && !video.paused && !video.ended);
  $('playIcon').hidden = playing;
  $('pauseIcon').hidden = !playing;
}

function syncMuteButton() {
  $('volOnIcon').hidden = state.muted || state.fx.gameVol === 0;
  $('volOffIcon').hidden = !(state.muted || state.fx.gameVol === 0);
}

function updateStepNavButtons(list = visibleClips()) {
  const idx = state.current ? list.findIndex((c) => c.path === state.current.path) : -1;
  $('prevClip').disabled = idx <= 0;
  $('nextClip').disabled = idx < 0 || idx >= list.length - 1;
  $('stageReveal').disabled = !state.current;
}

function stepClip(delta) {
  const list = visibleClips();
  if (!list.length) return;
  const idx = state.current ? list.findIndex((c) => c.path === state.current.path) : -1;
  const nextIdx = idx < 0 ? 0 : idx + delta;
  if (nextIdx >= 0 && nextIdx < list.length) {
    openPlayer(list[nextIdx], { autoplay: true });
  }
}

$('prevClip').addEventListener('click', () => stepClip(-1));
$('nextClip').addEventListener('click', () => stepClip(1));
$('stageReveal').addEventListener('click', () => state.current && api.reveal(state.current.path));

function renderStageClipHeader(clip) {
  if (!clip) {
    $('clipTitle').textContent = 'Select a clip to preview';
    $('clipBadges').replaceChildren();
    showLink(null);
    return;
  }
  $('clipTitle').textContent = clip.name;
  const badges = [el('span', 'meta-pill game-pill', clip.game)];
  if (clip.meta) {
    const m = clip.meta;
    if (m.width && m.height) {
      badges.push(el('span', 'meta-pill', `${m.width}×${m.height}${m.fps ? ` · ${m.fps}fps` : ''}`));
    }
    if (m.codec) badges.push(el('span', 'meta-pill', m.codec.toUpperCase()));
  }
  $('clipBadges').replaceChildren(...badges);
  showLink(clip.upload);
}

function renderClipDetails(clip) {
  const grid = $('metaGrid');
  if (!clip) {
    grid.replaceChildren();
    return;
  }
  const m = clip.meta;
  const [a, b] = state.trim;
  const d = state.duration || (m && m.duration) || 0;
  const trimmed = d > 0 && (a >= 0.05 || b <= d - 0.05);
  const rows = [
    ['Game', clip.game],
    ['Source', clip.source || 'Library'],
    ['Resolution', m && m.width ? `${m.width} × ${m.height}` : 'Probing…'],
    ['Frame rate', m && m.fps ? `${m.fps} fps` : 'Probing…'],
    ['Codec', m && m.codec ? m.codec.toUpperCase() : 'Probing…'],
    ['Audio tracks', m ? `${m.audioTracks} track${m.audioTracks === 1 ? '' : 's'}` : 'Probing…'],
    ['Duration', d ? fmtPrecise(d) : 'Probing…'],
    ['File size', fmtSize(clip.size)],
    ['Recorded', fmtDate(clip.mtime)],
    ['Selection', trimmed ? `${fmtPrecise(a)} → ${fmtPrecise(b)}` : 'Full clip'],
  ];
  const nodes = [];
  for (const [label, val] of rows) {
    nodes.push(el('dt', null, label), el('dd', null, val));
  }
  grid.replaceChildren(...nodes);
}

function renderRuler(duration) {
  const box = $('trimRuler');
  if (!duration || duration <= 0) {
    box.replaceChildren();
    return;
  }
  const steps = 5;
  const marks = [];
  for (let i = 0; i <= steps; i++) {
    const pct = (i / steps) * 100;
    const t = (duration * i) / steps;
    const s = el('span', null, fmtDur(t));
    s.style.left = `${pct}%`;
    marks.push(s);
  }
  box.replaceChildren(...marks);
}

function layoutFrame() {
  const sw = screen.clientWidth;
  const sh = screen.clientHeight;
  const meta = state.current && state.current.meta;
  const vw = video.videoWidth || (meta && meta.width) || 16;
  const vh = video.videoHeight || (meta && meta.height) || 9;
  const scale = Math.min(sw / vw, sh / vh);
  const w = Math.max(0, vw * scale);
  const h = Math.max(0, vh * scale);
  const frame = $('frame');
  Object.assign(frame.style, {
    left: `${(sw - w) / 2}px`,
    top: `${(sh - h) / 2}px`,
    width: `${w}px`,
    height: `${h}px`,
  });

  const fx = state.fx;
  const visible =
    fx.format === 'vertical' ? Math.min(w, (h * 9) / 16) : fx.format === 'square' ? Math.min(w, h) : w;
  const mask = Math.max(0, (w - visible) / 2);
  $('maskL').style.width = $('maskR').style.width = `${mask}px`;
  $('maskL').style.display = $('maskR').style.display = mask ? '' : 'none';

  const guideText = FORMAT_BADGES[fx.format] || '';
  $('safeGuide').hidden = !guideText;
  $('safeGuide').textContent = guideText;
  $('safeGuide').style.left = `${mask + 10}px`;

  const letterbox = fx.style === 'cinematic' && fx.format === 'original';
  const title = $('titlePreview');
  title.textContent = fx.title.trim();
  Object.assign(title.style, {
    left: `${mask + visible * 0.05}px`,
    bottom: `${h * (letterbox ? 0.14 : 0.07)}px`,
    fontSize: `${Math.max(12, Math.min(visible, h) / 12)}px`,
  });
  screen.dataset.style = fx.style;
  screen.dataset.format = fx.format;
}

function updateExportSummaryTag() {
  if (!state.current) {
    $('exportSummaryTag').textContent = 'No clip selected';
    return;
  }
  const d = state.duration || 0;
  const [a, b] = state.trim;
  const whole = !d || (a < 0.05 && b > d - 0.05);
  const parts = [whole ? (d ? fmtDur(d) : 'Whole clip') : `${fmtDur(b - a)} trim`];
  if (state.fx.style !== 'none') {
    const label = STYLE_OPTIONS.find(([k]) => k === state.fx.style);
    if (label) parts.push(label[1]);
  }
  if (state.fx.format !== 'original') {
    parts.push(state.fx.format === 'square' ? '1:1' : '9:16');
  }
  if (state.fx.moment != null) parts.push('0.5×');
  $('exportSummaryTag').textContent = parts.join(' · ');
}

/* ---------- NLE filmstrip + audio waveform canvas ---------- */

const trimCanvas = $('trimCanvas');
const waveformCache = new Map(); // clip.path -> Float32Array | number[]
let filmstripImages = [];
let filmstripToken = 0;

function drawTimelineCanvas() {
  if (!trimCanvas) return;
  const rect = trimCanvas.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (trimCanvas.width !== Math.round(w * dpr) || trimCanvas.height !== Math.round(h * dpr)) {
    trimCanvas.width = Math.round(w * dpr);
    trimCanvas.height = Math.round(h * dpr);
  }
  const ctx = trimCanvas.getContext('2d');
  if (!ctx) return;
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  // Subtle dark track gradient
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#141821');
  bg.addColorStop(1, '#0f1219');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  if (!state.current) {
    ctx.restore();
    return;
  }

  // 1. Filmstrip tiles across background
  const tileCount = Math.max(6, Math.min(14, Math.floor(w / 68)));
  const tileW = w / tileCount;
  if (filmstripImages.length > 0) {
    ctx.save();
    ctx.globalAlpha = 0.36;
    for (let i = 0; i < tileCount; i++) {
      const img = filmstripImages[Math.min(filmstripImages.length - 1, Math.floor((i / tileCount) * filmstripImages.length))];
      if (img) {
        const iw = img.videoWidth || img.naturalWidth || 160;
        const ih = img.videoHeight || img.naturalHeight || 90;
        const scale = Math.max(tileW / iw, h / ih);
        const dw = iw * scale;
        const dh = ih * scale;
        ctx.save();
        ctx.beginPath();
        ctx.rect(i * tileW, 0, tileW - 1, h);
        ctx.clip();
        ctx.drawImage(img, i * tileW + (tileW - dw) / 2, (h - dh) / 2, dw, dh);
        ctx.restore();
      }
    }
    ctx.restore();
  }

  // Subtle tile dividers + lower vignette for waveform legibility
  const shade = ctx.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, 'rgba(11, 13, 18, 0.18)');
  shade.addColorStop(0.45, 'rgba(11, 13, 18, 0.5)');
  shade.addColorStop(1, 'rgba(11, 13, 18, 0.82)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
  for (let i = 1; i < tileCount; i++) {
    ctx.fillRect(Math.round(i * tileW), 0, 1, h);
  }

  // 2. Dual-polarity audio waveform
  const barStep = 4;
  const barW = 2.2;
  const barCount = Math.max(24, Math.floor((w - 8) / barStep));
  const dur = state.duration || (state.current.meta && state.current.meta.duration) || 10;
  const moments = (state.analysis && state.analysis.moments) || [];
  const waveKey = `${state.current.key || state.current.path}|${barCount}|${Math.round(dur * 10)}|${moments.length}`;
  let peaks = waveformCache.get(waveKey);
  if (!peaks) {
    peaks = LibraryState.syntheticWaveform(state.current.key || state.current.path, barCount, dur, moments);
    if (waveformCache.size >= 64) {
      const oldest = waveformCache.keys().next().value;
      if (oldest !== undefined) waveformCache.delete(oldest);
    }
    waveformCache.set(waveKey, peaks);
  }

  const [trimA, trimB] = state.trim;
  const slow = slowWindow();
  const midY = h * 0.64;
  const maxUp = h * 0.44;
  const maxDown = h * 0.26;

  for (let i = 0; i < peaks.length; i++) {
    const x = 4 + i * barStep;
    const t = ((i + 0.5) / peaks.length) * dur;
    const amp = peaks[i];
    const inTrim = !state.duration || (t >= trimA && t <= trimB);
    const inSlow = Boolean(slow && t >= slow[0] && t <= slow[1]);
    const nearHype = moments.some((m) => Math.abs(t - m.t) < 0.75);

    if (!inTrim) {
      ctx.fillStyle = 'rgba(118, 128, 148, 0.34)';
    } else if (nearHype) {
      ctx.fillStyle = '#fbbf24';
    } else if (inSlow) {
      ctx.fillStyle = '#38bdf8';
    } else {
      ctx.fillStyle = 'rgba(249, 115, 22, 0.86)';
    }

    const upH = Math.max(1.5, amp * maxUp);
    const downH = Math.max(1, amp * maxDown);
    ctx.fillRect(x, midY - upH, barW, upH + downH);
  }

  ctx.restore();
}

function loadClipFilmstrip(clip) {
  const token = ++filmstripToken;
  filmstripImages = [];
  if (!clip) {
    drawTimelineCanvas();
    return;
  }
  if (clip.thumb) {
    const baseImg = new Image();
    baseImg.onload = () => {
      if (token !== filmstripToken) return;
      if (filmstripImages.length === 0) {
        filmstripImages = [baseImg];
        drawTimelineCanvas();
      }
    };
    baseImg.src = clip.thumb;
  }

  // Sample multi-point filmstrip frames asynchronously from a muted offscreen video
  const dur = (clip.meta && clip.meta.duration) || state.duration;
  if (!dur || dur <= 0.5) {
    drawTimelineCanvas();
    return;
  }
  const probeVid = document.createElement('video');
  probeVid.muted = true;
  probeVid.playsInline = true;
  probeVid.preload = 'auto';
  probeVid.src = fileUrl(clip.path);

  const sampleCount = 8;
  const captured = [];
  let idx = 0;

  const cleanup = () => {
    probeVid.removeAttribute('src');
    probeVid.load();
  };

  const captureNext = () => {
    if (token !== filmstripToken || idx >= sampleCount) {
      cleanup();
      return;
    }
    const targetTime = Math.min(dur - 0.08, Math.max(0.05, ((idx + 0.5) / sampleCount) * dur));
    try {
      probeVid.currentTime = targetTime;
    } catch {
      cleanup();
    }
  };

  probeVid.addEventListener('loadeddata', captureNext, { once: true });
  probeVid.addEventListener('error', cleanup, { once: true });
  probeVid.addEventListener('seeked', () => {
    if (token !== filmstripToken) {
      cleanup();
      return;
    }
    if (probeVid.videoWidth > 0 && probeVid.videoHeight > 0) {
      const c = document.createElement('canvas');
      c.width = 160;
      c.height = 90;
      const cctx = c.getContext('2d');
      if (cctx) {
        cctx.drawImage(probeVid, 0, 0, 160, 90);
        captured.push(c);
        filmstripImages = captured.slice();
        drawTimelineCanvas();
      }
    }
    idx += 1;
    captureNext();
  });
}

new ResizeObserver(drawTimelineCanvas).observe($('trim'));

function renderTrim() {
  const d = state.duration || 1;
  const [a, b] = state.trim;
  const startPct = Math.max(0, Math.min(100, (a / d) * 100));
  const endPct = Math.max(startPct, Math.min(100, (b / d) * 100));

  $('trimDimL').style.width = `${startPct}%`;
  $('trimDimR').style.width = `${100 - endPct}%`;
  $('trimRange').style.left = `${startPct}%`;
  $('trimRange').style.width = `${endPct - startPct}%`;
  $('trimStart').style.left = `${startPct}%`;
  $('trimEnd').style.left = `${endPct}%`;

  const whole = !state.duration || (a < 0.05 && b > d - 0.05);
  $('trimLabel').textContent = state.duration
    ? whole
      ? `Full · ${fmtDur(d)}`
      : `${fmtPrecise(b - a)} selected`
    : 'No clip';

  const canSaveEdit = Boolean(state.current && !state.busy && (!whole || fxActive(state.fx)));
  $('saveEdit').disabled = !canSaveEdit;
  $('quickSaveEdit').disabled = !canSaveEdit;

  const m = state.fx.moment;
  $('trimMoment').hidden = m == null || !state.duration;
  if (m != null && state.duration) {
    $('trimMoment').style.left = `${Math.max(0, Math.min(100, (m / d) * 100))}%`;
  }

  const sw = slowWindow();
  $('trimSlowSpan').hidden = !sw || !state.duration;
  if (sw && state.duration) {
    $('trimSlowSpan').style.left = `${(sw[0] / d) * 100}%`;
    $('trimSlowSpan').style.width = `${((sw[1] - sw[0]) / d) * 100}%`;
  }

  $('fxMoment').firstChild.textContent = m == null ? 'Slow-mo at playhead ' : `Slow-mo at ${fmtPrecise(m)} `;
  $('fxMomentClear').hidden = m == null;
  $('fxMomentQuick').classList.toggle('toggle-pill', m != null);
  $('fxMomentQuick').classList.toggle('active', m != null);

  $('tcTotal').textContent = state.duration ? fmtPrecise(state.duration) : '00:00.0';
  updateExportSummaryTag();
  drawTimelineCanvas();
  if (state.current) renderClipDetails(state.current);
}

function renderFx() {
  const fx = state.fx;
  renderStyleChips();
  renderFormatChips();
  $('fxTitle').value = fx.title;
  $('fxFades').checked = fx.fades;
  $('fxMusic').textContent = fx.music ? fx.music.name : 'Add music track…';
  $('fxMusicClear').hidden = !fx.music;
  $('fxVol').value = Math.round(fx.gameVol * 100);
  $('fxVolOut').textContent = `${Math.round(fx.gameVol * 100)}%`;
  video.volume = state.muted ? 0 : fx.gameVol;
  syncMuteButton();
  layoutFrame();
  renderTrim();
}

let editTimer;
function persistEdit() {
  const clip = state.current;
  if (!clip || !state.duration) return;
  const [a, b] = state.trim;
  const whole = a < 0.05 && b > state.duration - 0.05;
  const edit = { file: clip.path, trim: whole ? null : [a, b], moment: state.fx.moment };
  clip.edit = edit.trim || edit.moment != null ? { trim: edit.trim, moment: edit.moment } : null;
  const card = cards.get(clip.path);
  if (card) fillCard(card, clip);
  clearTimeout(editTimer);
  editTimer = setTimeout(() => api.saveEdit(edit), 350);
}

function setTrim(edge, t) {
  if (!state.duration) return;
  const d = state.duration;
  const gap = Math.min(0.5, d / 3);
  if (edge === 0) state.trim[0] = Math.max(0, Math.min(t, state.trim[1] - gap));
  else state.trim[1] = Math.min(d, Math.max(t, state.trim[0] + gap));
  renderTrim();
  persistEdit();
}

function setDuration(d) {
  if (!d || !isFinite(d) || Math.abs(d - state.duration) < 0.01) return;
  state.duration = d;
  const saved = state.current && state.current.edit && state.current.edit.trim;
  state.trim = saved && saved[1] <= d + 0.1 ? [saved[0], Math.min(saved[1], d)] : [0, d];
  const initialHead = state.trim[0] > 0.05 ? state.trim[0] : 0;
  state.playhead = initialHead;
  $('trimHead').style.left = `${Math.max(0, Math.min(100, (initialHead / d) * 100))}%`;
  $('tcNow').textContent = fmtPrecise(initialHead);
  renderRuler(d);
  renderTrim();
  renderHype();
}

function showLink(upload) {
  $('linkRow').hidden = !upload;
  if (upload) {
    $('linkUrl').dataset.fullUrl = upload.url;
    $('linkUrl').textContent = String(upload.url).replace(/^https?:\/\//, '');
    $('linkUrl').title = upload.url;
  }
}

function setStatus(kind, text, pct) {
  const s = $('status');
  s.hidden = !kind;
  s.className = 'status' + (kind && kind !== 'run' ? ' ' + kind : '');
  $('statusText').textContent = text || '';
  if (pct != null) $('barFill').style.width = `${Math.round(pct * 100)}%`;

  $('statusLed').classList.toggle('busy', kind === 'run');
  $('statusBarState').textContent = kind === 'run' ? text || 'Working…' : 'Ready';
}

function setBusy(busy) {
  state.busy = busy;
  const noClip = !state.current;
  for (const id of ['upStreamable', 'discord', 'upYouTube', 'copyFile', 'reveal', 'trash', 'discordSize', 'hypeFind']) {
    $(id).disabled = busy || noClip;
  }
  renderTrim();
}

function clearStage() {
  video.pause();
  video.removeAttribute('src');
  video.removeAttribute('poster');
  video.load();
  state.current = null;
  state.duration = 0;
  state.playhead = 0;
  state.trim = [0, 0];
  state.analysis = null;
  $('stageEmpty').hidden = false;
  $('tcNow').textContent = '00:00.0';
  $('tcTotal').textContent = '00:00.0';
  $('trimHead').style.left = '0%';
  renderStageClipHeader(null);
  renderRuler(0);
  loadClipFilmstrip(null);
  renderFx();
  renderHype();
  setBusy(false);
  syncPlayButton();
}

function openPlayer(clip, { autoplay = true } = {}) {
  state.current = clip;
  state.pendingAutoplay = autoplay;
  state.duration = 0;
  state.playhead = 0;
  state.trim = [0, 0];
  state.fx = blankFx();
  if (clip.edit && clip.edit.moment != null) state.fx.moment = clip.edit.moment;

  $('stageEmpty').hidden = true;
  $('videoNote').hidden = true;
  renderStageClipHeader(clip);
  setStatus(null);

  if (clip.meta && clip.meta.duration) {
    setDuration(clip.meta.duration);
  } else {
    renderRuler(0);
  }

  video.poster = clip.thumb || '';
  video.src = fileUrl(clip.path);
  video.playbackRate = state.baseSpeed;
  loadClipFilmstrip(clip);
  setBusy(false);
  renderFx();
  renderClipDetails(clip);

  state.analysis = null;
  renderHype();
  api.getAnalysis(clip.path).then((found) => {
    if (found && state.current && state.current.path === clip.path) {
      state.analysis = found;
      renderHype();
    }
  });

  syncActiveCardClasses();
  updateStepNavButtons();

  if (autoplay) {
    video.play().catch(() => {});
  }
  syncPlayButton();
}

function togglePlayback() {
  if (!state.current) return;
  if (video.paused || video.ended) {
    const [a, b] = state.trim;
    if (state.loopTrim && (video.currentTime < a || video.currentTime >= b - 0.05)) {
      video.currentTime = a;
    }
    video.play().catch(() => {});
  } else {
    video.pause();
  }
}

$('btnPlay').addEventListener('click', togglePlayback);
$('stagePlayOverlay').addEventListener('click', togglePlayback);
$('stagePlayOverlay').addEventListener('dblclick', () => {
  setWorkspaceMode(state.mode === 'theater' ? 'studio' : 'theater');
});

function seekPlayhead(t) {
  const d = state.duration || (state.current && state.current.meta && state.current.meta.duration) || 0;
  const clamped = d > 0 ? Math.max(0, Math.min(d, Number.isFinite(t) ? t : 0)) : 0;
  syncPlayheadReadout(clamped);
  try {
    video.currentTime = clamped;
  } catch {
    // Codec unavailable in WebView2; synthetic playhead still tracks timeline accurately.
  }
}

$('btnStepBack').addEventListener('click', () => {
  if (!state.current || !state.duration) return;
  video.pause();
  const fps = (state.current.meta && state.current.meta.fps) || 60;
  seekPlayhead(LibraryState.stepFrameTime(state.playhead, state.duration, fps, -1));
});

$('btnStepFwd').addEventListener('click', () => {
  if (!state.current || !state.duration) return;
  video.pause();
  const fps = (state.current.meta && state.current.meta.fps) || 60;
  seekPlayhead(LibraryState.stepFrameTime(state.playhead, state.duration, fps, 1));
});

$('btnLoop').addEventListener('click', () => {
  state.loopTrim = !state.loopTrim;
  $('btnLoop').classList.toggle('active', state.loopTrim);
  $('btnLoop').setAttribute('aria-pressed', String(state.loopTrim));
});

$('speedSelect').addEventListener('change', (ev) => {
  state.baseSpeed = Number(ev.target.value) || 1;
  video.playbackRate = state.baseSpeed;
});

$('btnMute').addEventListener('click', () => {
  state.muted = !state.muted;
  video.volume = state.muted ? 0 : state.fx.gameVol;
  syncMuteButton();
});

video.addEventListener('play', syncPlayButton);
video.addEventListener('pause', syncPlayButton);
video.addEventListener('ended', syncPlayButton);

function syncPlayheadReadout(t) {
  const d = state.duration || 1;
  const safeT = Math.max(0, Math.min(d, Number.isFinite(t) ? t : 0));
  state.playhead = safeT;
  const pct = Math.max(0, Math.min(100, (safeT / d) * 100));
  $('trimHead').style.left = `${pct}%`;
  $('trim').setAttribute('aria-valuenow', String(Math.round(pct)));
  $('tcNow').textContent = fmtPrecise(safeT);
}

video.addEventListener('loadedmetadata', () => {
  setDuration(video.duration);
  layoutFrame();
  if (state.trim[0] > 0.05) {
    video.currentTime = state.trim[0];
    syncPlayheadReadout(state.trim[0]);
  } else if (!state.pendingAutoplay && video.duration > 0.4) {
    const target = Math.min(1.2, video.duration * 0.28);
    video.currentTime = target;
    syncPlayheadReadout(target);
  }
});

video.addEventListener('seeked', () => {
  syncPlayheadReadout(video.currentTime || 0);
});

video.addEventListener('timeupdate', () => {
  const d = state.duration || 1;
  const t = video.currentTime || 0;
  if (video.paused && t < 0.02 && state.trim[0] > 0.05) return;
  syncPlayheadReadout(t);

  const [a, b] = state.trim;
  if (state.loopTrim && b < d - 0.05 && t >= b && !video.paused) {
    video.currentTime = a;
  }
  const slow = slowWindow();
  const inSlow = Boolean(slow && t >= slow[0] && t < slow[1]);
  const targetRate = inSlow ? 0.5 : state.baseSpeed;
  if (Math.abs(video.playbackRate - targetRate) > 0.01) {
    video.playbackRate = targetRate;
  }
  $('slowBadge').hidden = !inSlow;
});

video.addEventListener('error', () => {
  if (!state.current) return;
  const codec = state.current.meta && state.current.meta.codec;
  $('videoNote').textContent = `WebView preview lacks a live decoder for this clip${codec ? ` (${codec.toUpperCase()})` : ''}, so the FFmpeg thumbnail is shown. Trimming, effects, and exports work normally.`;
  $('videoNote').hidden = false;
});

new ResizeObserver(layoutFrame).observe(screen);

// Timeline scrubbing & handle dragging
const trimBar = $('trim');
let dragEdge = null;
const timeAt = (ev) => {
  const r = trimBar.getBoundingClientRect();
  return Math.max(0, Math.min(1, (ev.clientX - r.left) / Math.max(1, r.width))) * state.duration;
};

trimBar.addEventListener('pointerdown', (ev) => {
  if (!state.duration) return;
  trimBar.setPointerCapture(ev.pointerId);
  dragEdge = ev.target.dataset.edge != null ? Number(ev.target.dataset.edge) : null;
  if (dragEdge == null) seekPlayhead(timeAt(ev));
});

trimBar.addEventListener('pointermove', (ev) => {
  if (!trimBar.hasPointerCapture(ev.pointerId)) return;
  const t = timeAt(ev);
  if (dragEdge == null) {
    seekPlayhead(t);
  } else {
    setTrim(dragEdge, t);
    seekPlayhead(state.trim[dragEdge]);
  }
});

trimBar.addEventListener('pointerup', () => (dragEdge = null));

function setMoment(t) {
  state.fx.moment = t;
  renderTrim();
  persistEdit();
}

function toggleMomentAtPlayhead() {
  if (!state.current || !state.duration) return;
  if (state.fx.moment != null && Math.abs(state.fx.moment - state.playhead) < 0.35) {
    setMoment(null);
  } else {
    setMoment(state.playhead);
  }
}

$('setStart').addEventListener('click', () => setTrim(0, state.playhead));
$('setEnd').addEventListener('click', () => setTrim(1, state.playhead));
$('fxMomentQuick').addEventListener('click', toggleMomentAtPlayhead);
$('trimReset').addEventListener('click', () => {
  if (!state.duration) return;
  state.trim = [0, state.duration];
  renderTrim();
  persistEdit();
});

/* ---------- hype moments & local whisper ---------- */

function seekTo(t) {
  if (!state.current) return;
  seekPlayhead(Math.max(0, t));
  video.play().catch(() => {});
}

function renderHype() {
  const a = state.analysis;
  const d = state.duration || (state.current && state.current.meta && state.current.meta.duration) || 1;
  const pill = $('whisperStatusPill');
  if (!state.hype.engine) {
    pill.textContent = 'Engine absent';
    pill.classList.remove('ready');
  } else if (state.hype.model) {
    pill.textContent = 'Whisper ready';
    pill.classList.add('ready');
  } else {
    pill.textContent = `${state.hype.modelMB} MB model`;
    pill.classList.remove('ready');
  }

  $('hypeHint').textContent = !state.hype.engine
    ? 'Fetch whisper.cpp via scripts\\fetch-binaries.ps1 to enable local speech & loudness detection.'
    : !state.current
      ? 'Select a clip to detect callouts and audio spikes.'
      : a
        ? a.moments.length
          ? 'Ranked strongest first. Click any moment to jump 3 seconds before the peak.'
          : 'No standout voice callouts or loudness spikes exceeded threshold in this clip.'
        : state.hype.model
          ? 'Analyses speech callouts and loudness peaks locally on this PC.'
          : `Analyses speech and loudness peaks locally. First run downloads the ${state.hype.modelMB} MB English Whisper model.`;

  const count = a && a.moments ? a.moments.length : 0;
  $('hypeCountBadge').hidden = count === 0;
  $('hypeCountBadge').textContent = String(count);

  $('hypeFind').hidden = Boolean(a) || !state.hype.engine;
  $('hypeAuto').hidden = !(a && a.moments.length);

  $('hypeList').replaceChildren(
    ...(a ? a.moments : []).map((m) => {
      const b = el('button', 'hype');
      b.type = 'button';
      b.append(
        el('time', null, fmtDur(m.t)),
        el('span', null, m.spoken ? `"${m.reason}"` : m.reason),
        el('span', 'hype-score', m.score ? `${m.score.toFixed(1)}` : '')
      );
      b.title = m.reason;
      b.addEventListener('click', () => seekTo(m.t - 3));
      return b;
    })
  );

  $('trimHype').replaceChildren(
    ...(a ? a.moments : []).map((m) => {
      const tick = el('i');
      tick.style.left = `${Math.max(0, Math.min(100, (m.t / d) * 100))}%`;
      tick.title = `${fmtDur(m.t)} — ${m.reason}`;
      return tick;
    })
  );

  $('transcript').hidden = !(a && a.lines.length);
  $('transcriptLines').replaceChildren(
    ...(a ? a.lines : []).map((line) => {
      const b = el('button');
      b.type = 'button';
      b.append(el('time', null, fmtDur(line.from)), el('span', null, line.text));
      b.addEventListener('click', () => seekTo(line.from));
      return b;
    })
  );
  drawTimelineCanvas();
}

$('hypeFind').addEventListener('click', () =>
  runJob(
    'Analysing audio…',
    async (job, clip) => {
      const found = await api.analyze({ jobId: job.jobId, file: job.file });
      state.hype.model = true;
      clip.hype = found.moments.length;
      const card = cards.get(clip.path);
      if (card) fillCard(card, clip);
      if (state.current && state.current.path === clip.path) {
        state.analysis = found;
        renderHype();
      }
      return found;
    },
    (found) =>
      found.moments.length
        ? `Detected ${found.moments.length} hype moment${found.moments.length === 1 ? '' : 's'}.`
        : 'Analysis finished: no standout moments detected.'
  )
);

$('hypeAuto').addEventListener('click', () => {
  const best = state.analysis && state.analysis.moments[0];
  if (!best || !state.duration) return;
  state.trim = [Math.max(0, best.t - 8), Math.min(state.duration, best.t + 4)];
  setMoment(best.t);
  seekTo(state.trim[0]);
  toast('Trimmed around top hype moment with 0.5× slow-mo applied.');
});

/* ---------- effects controls ---------- */

const onFxChange = () => {
  layoutFrame();
  renderTrim();
};
const renderStyleChips = chipGroup('styleChips', STYLE_OPTIONS, () => state.fx, 'style', onFxChange);
const renderFormatChips = chipGroup('formatChips', FORMAT_OPTIONS, () => state.fx, 'format', onFxChange);

$('fxMoment').addEventListener('click', () => state.current && setMoment(state.playhead));
$('fxMomentClear').addEventListener('click', () => setMoment(null));
$('fxTitle').addEventListener('input', (ev) => {
  state.fx.title = ev.target.value;
  onFxChange();
});
$('fxFades').addEventListener('change', (ev) => {
  state.fx.fades = ev.target.checked;
  onFxChange();
});
$('fxVol').addEventListener('input', (ev) => {
  state.fx.gameVol = Number(ev.target.value) / 100;
  if (state.fx.gameVol > 0 && state.muted) state.muted = false;
  $('fxVolOut').textContent = `${ev.target.value}%`;
  video.volume = state.muted ? 0 : state.fx.gameVol;
  syncMuteButton();
  renderTrim();
});
$('fxMusic').addEventListener('click', async () => {
  const track = await api.pickMusic();
  if (!track) return;
  state.fx.music = track;
  if (state.fx.gameVol === 1) state.fx.gameVol = 0.5;
  renderFx();
});
$('fxMusicClear').addEventListener('click', () => {
  state.fx.music = null;
  renderFx();
});
$('fxReset').addEventListener('click', () => {
  state.fx = blankFx();
  renderFx();
  persistEdit();
});

/* ---------- share & export actions ---------- */

async function runJob(startText, fn, doneText) {
  if (state.busy || !state.current) return;
  const clip = state.current;
  const jobId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  state.jobId = jobId;
  state.onProgress = (stage, pct) => setStatus('run', `${stage}… ${Math.round(pct * 100)}%`, pct);
  setBusy(true);
  setStatus('run', startText, 0);
  try {
    const [start, end] = state.trim;
    const result = await fn({ jobId, file: clip.path, start, end, fx: fxPayload(state.fx) }, clip);
    const text = doneText(result);
    setStatus('done', text);
    toast(text);
  } catch (err) {
    const msg = errorText(err);
    if (msg === 'NEEDS_LOGIN') {
      setStatus(null);
      openSettings('Enter your Streamable email and password once to enable direct link uploads.');
    } else {
      setStatus('error', msg);
    }
  } finally {
    state.jobId = null;
    setBusy(false);
  }
}

api.onJobProgress(({ jobId, stage, pct }) => {
  if (jobId === state.jobId && state.onProgress) state.onProgress(stage, pct);
});

$('upStreamable').addEventListener('click', () =>
  runJob(
    'Preparing upload…',
    async (job, clip) => {
      const upload = await api.uploadStreamable(job);
      clip.upload = upload;
      showLink(upload);
      const card = cards.get(clip.path);
      if (card) fillCard(card, clip);
      renderSidebar();
      return upload;
    },
    () => 'Streamable link copied to clipboard.'
  )
);

$('discord').addEventListener('click', () => {
  const targetMB = Number($('discordSize').value);
  runJob(
    'Compressing for Discord…',
    (job) => api.exportClip({ ...job, targetMB }),
    (out) => `${fmtSize(out.size)} MP4 copied to clipboard (ready to Ctrl+V in Discord) and saved to My edits.`
  );
});

$('upYouTube').addEventListener('click', () =>
  runJob(
    'Preparing YouTube file…',
    api.uploadYouTube,
    () => 'YouTube Studio upload opened. Drag the highlighted clip from Explorer onto the browser tab.'
  )
);

function saveEditedCopy() {
  runJob(
    'Rendering edited copy…',
    (job) => api.exportClip({ ...job, targetMB: 0 }),
    (out) => `Saved ${fmtSize(out.size)} edited copy to My edits and copied file to clipboard.`
  );
}

$('saveEdit').addEventListener('click', saveEditedCopy);
$('quickSaveEdit').addEventListener('click', saveEditedCopy);

$('copyFile').addEventListener('click', async () => {
  if (!state.current) return;
  try {
    await api.copyFile(state.current.path);
    toast('Original clip copied to clipboard.');
  } catch (err) {
    setStatus('error', errorText(err));
  }
});

$('reveal').addEventListener('click', () => state.current && api.reveal(state.current.path));

$('trash').addEventListener('click', async () => {
  const clip = state.current;
  if (!clip) return;
  if (!(await api.confirm(`Move "${clip.name}" to the Recycle Bin?`, 'Move to Recycle Bin'))) return;
  try {
    clearStage();
    await api.trash(clip.path);
    toast('Moved clip to the Recycle Bin.');
    await rescan();
  } catch (err) {
    toast(errorText(err));
  }
});

$('linkCopy').addEventListener('click', async () => {
  await api.copyText($('linkUrl').dataset.fullUrl || $('linkUrl').textContent);
  toast('Streamable link copied.');
});
$('linkUrl').addEventListener('click', (ev) => {
  ev.preventDefault();
  api.openLink($('linkUrl').dataset.fullUrl || $('linkUrl').textContent);
});

/* ---------- highlight reel & auto montage builder ---------- */

const renderReelStyle = chipGroup('reelStyleChips', STYLE_OPTIONS, () => state.reelFx, 'style');
const renderReelFormat = chipGroup('reelFormatChips', FORMAT_OPTIONS, () => state.reelFx, 'format');
const renderReelCount = chipGroup(
  'reelCountChips',
  [
    [3, '3 peaks'],
    [5, '5 peaks'],
    [8, '8 peaks'],
    [12, '12 peaks'],
  ],
  () => state.montage,
  'count'
);

function setReelStatus(kind, text, pct) {
  const s = $('reelStatus');
  s.hidden = !kind;
  s.className = 'status' + (kind && kind !== 'run' ? ' ' + kind : '');
  $('reelStatusText').textContent = text || '';
  if (pct != null) $('reelBarFill').style.width = `${Math.round(pct * 100)}%`;
}

function renderReelMusic() {
  const fx = state.reelFx;
  $('reelMusic').textContent = fx.music ? fx.music.name : 'Add music track…';
  $('reelMusicClear').hidden = !fx.music;
  $('reelVol').value = Math.round(fx.gameVol * 100);
  $('reelVolOut').textContent = `${Math.round(fx.gameVol * 100)}%`;
}

function renderReelItems(reelSeconds) {
  const montage = state.reelMode === 'montage';
  const picked = state.selected.map((p) => state.clips.find((c) => c.path === p)).filter(Boolean);
  let totalEst = 0;

  $('reelList').replaceChildren(
    ...picked.map((c, idx) => {
      const li = el('li', 'reel-item');
      const trim = c.edit && c.edit.trim;
      const len = trim
        ? trim[1] - trim[0]
        : Math.min(reelSeconds, (c.meta && c.meta.duration) || reelSeconds);
      totalEst += len;
      const desc = montage
        ? `${c.name} · ${c.hype == null ? 'will analyse' : `${c.hype} hype moment${c.hype === 1 ? '' : 's'}`}`
        : `${c.name} · ${fmtDur(len)}${trim ? ' (custom trim)' : ` (last ${reelSeconds}s)`}`;

      const actions = el('div', 'reel-item-actions');
      if (!montage && picked.length > 1) {
        const up = el('button', 'btn ghost tiny', '↑');
        up.type = 'button';
        up.disabled = idx === 0;
        up.title = 'Move earlier';
        up.addEventListener('click', () => {
          const [moved] = state.selected.splice(idx, 1);
          state.selected.splice(idx - 1, 0, moved);
          renderSelection();
          renderReelItems(reelSeconds);
        });
        const dn = el('button', 'btn ghost tiny', '↓');
        dn.type = 'button';
        dn.disabled = idx === picked.length - 1;
        dn.title = 'Move later';
        dn.addEventListener('click', () => {
          const [moved] = state.selected.splice(idx, 1);
          state.selected.splice(idx + 1, 0, moved);
          renderSelection();
          renderReelItems(reelSeconds);
        });
        actions.append(up, dn);
      }
      li.append(el('span', 'reel-num', String(idx + 1)), el('span', 'ellipsis', desc), actions);
      return li;
    })
  );

  $('reelSummaryMeta').textContent = montage
    ? `${picked.length} source clip${picked.length === 1 ? '' : 's'} · chronological peak cut`
    : `${picked.length} clips · approx. ${fmtDur(totalEst)} combined`;
}

async function openReelDialog(mode) {
  state.reelMode = mode;
  const montage = mode === 'montage';
  const s = await api.getSettings();
  const picked = state.selected.map((p) => state.clips.find((c) => c.path === p)).filter(Boolean);
  $('reelHeading').textContent = montage ? 'Auto montage' : 'Highlight reel';
  $('reelGo').textContent = montage ? 'Build montage' : 'Build reel';
  $('reelCountField').hidden = !montage;

  if (montage) {
    const todo = picked.filter((c) => c.hype == null).length;
    $('reelNote').textContent =
      'Analyses selected clips, keeps the highest-scoring moments across them (~9s each), and joins them in chronological order with 0.5× slow-mo on the top peak.' +
      (todo ? ` ${todo} clip${todo === 1 ? ' requires' : 's require'} local speech analysis first.` : '') +
      (state.hype.model ? '' : ` First run downloads the ${state.hype.modelMB} MB Whisper model.`);
    renderReelCount();
  } else {
    $('reelNote').textContent = `Clips play in the sequence below. Use the arrows to reorder. Untrimmed clips contribute their final ${s.reelSeconds} seconds.`;
  }

  renderReelItems(s.reelSeconds);
  renderReelStyle();
  renderReelFormat();
  $('reelTitle').value = state.reelFx.title;
  renderReelMusic();
  setReelStatus(null);
  $('reelGo').disabled = false;
  $('reel').showModal();
}

$('makeReel').addEventListener('click', () => openReelDialog('reel'));
$('makeMontage').addEventListener('click', () => openReelDialog('montage'));
$('reelTitle').addEventListener('input', (ev) => (state.reelFx.title = ev.target.value));
$('reelVol').addEventListener('input', (ev) => {
  state.reelFx.gameVol = Number(ev.target.value) / 100;
  $('reelVolOut').textContent = `${ev.target.value}%`;
});
$('reelMusic').addEventListener('click', async () => {
  const track = await api.pickMusic();
  if (!track) return;
  state.reelFx.music = track;
  if (state.reelFx.gameVol === 1) state.reelFx.gameVol = 0.5;
  renderReelMusic();
});
$('reelMusicClear').addEventListener('click', () => {
  state.reelFx.music = null;
  renderReelMusic();
});
$('closeReel').addEventListener('click', () => !state.busy && $('reel').close());
$('cancelReel').addEventListener('click', () => !state.busy && $('reel').close());
$('reel').addEventListener('cancel', (ev) => state.busy && ev.preventDefault());
$('clearSel').addEventListener('click', () => {
  state.selected = [];
  renderSelection();
});

$('reelGo').addEventListener('click', async () => {
  if (state.busy) return;
  const jobId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  state.jobId = jobId;
  state.busy = true;
  state.onProgress = (stage, pct) => setReelStatus('run', `${stage}… ${Math.round(pct * 100)}%`, pct);
  $('reelGo').disabled = true;
  const montage = state.reelMode === 'montage';
  setReelStatus('run', montage ? 'Analysing clips…' : 'Rendering segments…', 0);
  try {
    const job = { jobId, files: state.selected, fx: fxPayload(state.reelFx) };
    const out = montage
      ? await api.makeMontage({ ...job, count: state.montage.count })
      : await api.makeReel(job);
    if (montage) state.hype.model = true;
    state.selected = [];
    $('reel').close();
    await rescan();
    toast(`${montage ? 'Montage' : 'Highlight reel'} saved (${fmtDur(out.duration)}, ${fmtSize(out.size)}).`);
    state.view = 'edits';
    state.game = null;
    renderSidebar();
    renderGrid();
    const outLower = String(out.path || '').toLowerCase();
    const made = state.clips.find((c) => String(c.path || '').toLowerCase() === outLower);
    if (made) openPlayer(made, { autoplay: true });
  } catch (err) {
    setReelStatus('error', errorText(err));
    $('reelGo').disabled = false;
  } finally {
    state.jobId = null;
    state.busy = false;
  }
});

/* ---------- settings & shortcuts sheets ---------- */

async function openSettings(notice) {
  const s = await api.getSettings();
  state.exportDir = s.exportDir || state.exportDir;
  $('statusBarExportDir').textContent = `Saves to ${state.exportDir}`;
  $('stEmail').value = s.email;
  $('stPass').value = '';
  $('stPass').placeholder = s.hasPassword ? 'Saved in Windows Credential Manager' : 'Enter password';
  $('streamableNote').textContent =
    `Free plans allow up to ${s.limitMB} MB and ${s.limitSeconds / 60} minutes per upload (~90-day retention). Larger edits are compressed automatically. ` +
    (s.canSavePassword
      ? 'Credentials are encrypted via Windows Credential Manager on this PC.'
      : 'Credentials are kept in memory for this session.');
  $('exportNote').textContent = s.exportDir;
  $('loginNotice').hidden = !notice;
  $('loginNotice').textContent = notice || '';
  renderSources();
  if (!$('settings').open) $('settings').showModal();
}

function openShortcuts() {
  if (!$('shortcuts').open) $('shortcuts').showModal();
}

$('openSettings').addEventListener('click', () => openSettings());
$('topSettings').addEventListener('click', () => openSettings());
$('emptySettings').addEventListener('click', () => openSettings());
$('closeSettings').addEventListener('click', () => $('settings').close());

$('openShortcuts').addEventListener('click', openShortcuts);
$('footerShortcuts').addEventListener('click', openShortcuts);
$('closeShortcuts').addEventListener('click', () => $('shortcuts').close());

$('copyExportPath').addEventListener('click', async () => {
  await api.copyText($('exportNote').textContent);
  toast('Export folder path copied.');
});

$('saveLogin').addEventListener('click', async () => {
  try {
    await api.setSettings({ email: $('stEmail').value, password: $('stPass').value });
    toast('Streamable login saved.');
    $('settings').close();
  } catch (err) {
    $('loginNotice').hidden = false;
    $('loginNotice').textContent = errorText(err);
  }
});

$('forgetLogin').addEventListener('click', async () => {
  await api.forgetLogin();
  toast('Streamable login cleared.');
  openSettings();
});

async function addFolder() {
  if (await api.addFolder()) await rescan();
}
$('addFolder').addEventListener('click', addFolder);
$('emptyAdd').addEventListener('click', addFolder);

/* ---------- toolbar, filters & global keyboard shortcuts ---------- */

$('winMin').addEventListener('click', () => api.minimize());
$('winMax').addEventListener('click', () => api.toggleMaximize());
$('winClose').addEventListener('click', () => api.close());
$('titlebar').addEventListener('dblclick', (ev) => {
  if (ev.target.hasAttribute('data-tauri-drag-region')) api.toggleMaximize();
});

function setQuery(q) {
  state.query = q;
  $('search').value = q;
  $('searchClear').hidden = !q;
  $('searchKbd').hidden = Boolean(q);
  renderGrid();
}

$('search').addEventListener('input', (ev) => setQuery(ev.target.value));
$('searchClear').addEventListener('click', () => {
  setQuery('');
  $('search').focus();
});
$('search').addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    ev.preventDefault();
    if (state.query) setQuery('');
    else $('search').blur();
  }
});

for (const btn of $('quickFilters').querySelectorAll('.filter-pill')) {
  btn.addEventListener('click', () => {
    state.quickFilter = btn.dataset.filter;
    for (const b of $('quickFilters').querySelectorAll('.filter-pill')) {
      b.classList.toggle('active', b === btn);
    }
    renderGrid();
  });
}

$('selectAllBtn').addEventListener('click', () => {
  const list = visibleClips();
  if (!list.length) return;
  const allPicked = list.every((c) => state.selected.includes(c.path));
  if (allPicked) {
    const visibleSet = new Set(list.map((c) => c.path));
    state.selected = state.selected.filter((p) => !visibleSet.has(p));
  } else {
    for (const c of list) {
      if (!state.selected.includes(c.path)) state.selected.push(c.path);
    }
  }
  renderSelection();
});

$('resultsAction').addEventListener('click', () => {
  if (state.query.trim()) {
    setQuery('');
    $('search').focus();
    return;
  }
  if (state.quickFilter !== 'all') {
    state.quickFilter = 'all';
    for (const b of $('quickFilters').querySelectorAll('.filter-pill')) {
      b.classList.toggle('active', b.dataset.filter === 'all');
    }
    renderGrid();
    return;
  }
  state.view = LibraryState.recoveryView(state.clips);
  state.game = null;
  renderSidebar();
  renderGrid();
  const target = $('navViews').querySelector(`[data-view="${state.view}"]`);
  if (target) target.focus();
});

$('sort').addEventListener('change', (ev) => {
  state.sort = ev.target.value;
  renderGrid();
});

async function triggerRescanToast() {
  await rescan();
  toast(`Scanned library: ${state.clips.length} clip${state.clips.length === 1 ? '' : 's'} ready.`);
}
$('rescan').addEventListener('click', triggerRescanToast);

document.addEventListener('keydown', (ev) => {
  const anyModalOpen = $('reel').open || $('settings').open || $('shortcuts').open;
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'f') {
    if (!anyModalOpen) {
      ev.preventDefault();
      $('search').focus();
      $('search').select();
    }
    return;
  }
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'r') {
    if (!anyModalOpen) {
      ev.preventDefault();
      triggerRescanToast();
    }
    return;
  }
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
    if (!anyModalOpen && !$('saveEdit').disabled) {
      ev.preventDefault();
      saveEditedCopy();
    }
    return;
  }

  if (anyModalOpen) return;
  if (ev.target.matches('input, select, textarea')) return;

  const k = ev.key;
  const kl = k.toLowerCase();
  const onCard = ev.target && ev.target.classList && ev.target.classList.contains('card');
  const onSplitter = ev.target && ev.target.classList && ev.target.classList.contains('splitter');

  if (k === '?') {
    ev.preventDefault();
    openShortcuts();
  } else if (k === '/') {
    ev.preventDefault();
    $('search').focus();
  } else if (k === '1') {
    setWorkspaceMode('studio');
  } else if (k === '2') {
    setWorkspaceMode('browser');
  } else if (k === '3') {
    setWorkspaceMode('theater');
  } else if (k === 'Escape' && state.mode === 'theater') {
    setWorkspaceMode('studio');
  } else if (k === '[') {
    stepClip(-1);
  } else if (k === ']') {
    stepClip(1);
  } else if ((k === ' ' && !onCard && ev.target.tagName !== 'BUTTON') || kl === 'k') {
    ev.preventDefault();
    togglePlayback();
  } else if (kl === 'i') {
    setTrim(0, state.playhead);
  } else if (kl === 'o') {
    setTrim(1, state.playhead);
  } else if (kl === 'r' && !ev.ctrlKey) {
    if (state.duration) {
      state.trim = [0, state.duration];
      renderTrim();
      persistEdit();
    }
  } else if (kl === 'm') {
    if (ev.shiftKey) setMoment(null);
    else toggleMomentAtPlayhead();
  } else if (kl === 'u') {
    $('btnMute').click();
  } else if (kl === 'j' || (k === 'ArrowLeft' && !onCard && !onSplitter)) {
    if (state.current) seekPlayhead(state.playhead - 5);
  } else if (kl === 'l' || (k === 'ArrowRight' && !onCard && !onSplitter)) {
    if (state.current && state.duration) seekPlayhead(state.playhead + 5);
  } else if (k === ',') {
    $('btnStepBack').click();
  } else if (k === '.') {
    $('btnStepFwd').click();
  }
});

/* ---------- live backend events & boot ---------- */

api.onClipUpdate(({ path, meta, thumb }) => {
  const clip = state.clips.find((c) => c.path === path);
  if (!clip) return;
  clip.meta = meta;
  clip.thumb = thumb;
  const card = cards.get(path);
  if (card) fillCard(card, clip);
  if (state.current && state.current.path === path) {
    state.current = clip;
    if (thumb && !video.poster) video.poster = thumb;
    if (meta && meta.duration) setDuration(meta.duration);
    loadClipFilmstrip(clip);
    renderStageClipHeader(clip);
    renderClipDetails(clip);
    layoutFrame();
  }
});

api.onLibraryChanged(() => rescan());

api.getSettings().then((s) => {
  if (s && s.exportDir) {
    state.exportDir = s.exportDir;
    $('statusBarExportDir').textContent = `Saves to ${s.exportDir}`;
  }
}).catch(() => {});

api.hypeStatus().then((status) => {
  state.hype = status;
  $('statusBarEngine').textContent = status.engine
    ? 'FFmpeg + Local Whisper Ready'
    : 'FFmpeg Non-Destructive Engine';
  renderHype();
  renderSelection();
});

setDensity(state.density);
setWorkspaceMode(state.mode);
rescan();
