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
const LAYOUT_KEY = 'replaystrike.studioLayout.v2';
const GRID_PAGE_SIZE = 60;

const blankFx = () => ({
  style: 'none',
  format: 'original',
  moment: null,
  title: '',
  fades: false,
  music: null,
  gameVol: 1,
});

const cloneFx = (fx) => ({
  style: fx.style || 'none',
  format: fx.format || 'original',
  moment: fx.moment == null ? null : Number(fx.moment),
  title: String(fx.title || ''),
  fades: Boolean(fx.fades),
  music: fx.music && fx.music.path ? { path: fx.music.path, name: fx.music.name || 'Music track' } : null,
  gameVol: Number.isFinite(fx.gameVol) ? Math.max(0, Math.min(1, fx.gameVol)) : 1,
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
  transcriptQuery: '',
  sort: 'new',
  gridLimit: GRID_PAGE_SIZE,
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
  streamableConfigured: false,
  hasSavedPassword: false,
  exportDir: 'Videos\\ReplayStrike',
  busy: false,
  jobId: null,
  onProgress: null,
  layout: {
    sidebar: LibraryState.clampSize(savedPrefs.sidebar, 184, 340, 228),
    inspector: LibraryState.clampSize(savedPrefs.inspector, 296, 460, 344),
    stage: LibraryState.clampSize(savedPrefs.stage, 220, 680, 420),
  },
};

const cards = new Map(); // clip path -> card element
const clipHistories = new Map(); // clip path -> LibraryState.createHistory()
const dialogTriggers = new WeakMap(); // dialog -> opener element for focus return
let titleEditingUntil = 0;
let titleEditTimer = null;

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
  const clampedStage = LibraryState.clampStageHeight(
    state.layout.stage,
    window.innerHeight,
    effectiveMode
  );
  const root = document.documentElement.style;
  root.setProperty('--sidebar-w', `${clamped.sidebar}px`);
  root.setProperty('--inspector-w', `${clamped.inspector}px`);
  root.setProperty('--stage-h', `${clampedStage}px`);
  const leftSplit = $('splitLeft');
  if (leftSplit) leftSplit.setAttribute('aria-valuenow', String(clamped.sidebar));
  const rightSplit = $('splitRight');
  if (rightSplit) rightSplit.setAttribute('aria-valuenow', String(clamped.inspector));
  const stageSplit = $('splitStage');
  if (stageSplit) stageSplit.setAttribute('aria-valuenow', String(clampedStage));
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
  const host = $('toasts');
  while (host.children.length >= 2) host.firstElementChild.remove();
  const t = el('div', 'toast');
  t.append(
    svgIcon('<circle cx="8" cy="8" r="6"/><path d="m5.6 8.2 1.7 1.7 3.2-3.5"/>'),
    el('span', null, message)
  );
  host.append(t);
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
  Boolean(LibraryState.sanitizeTitle(fx.title).clean) ||
  fx.fades ||
  Boolean(fx.music) ||
  Math.abs(fx.gameVol - 1) > 0.005;

function chipGroup(containerId, options, fx, key, onChange) {
  const box = $(containerId);
  const render = () => {
    box.replaceChildren(
      ...options.map(([value, label]) => {
        const active = fx()[key] === value;
        const b = el('button', 'chip' + (active ? ' active' : ''), label);
        b.type = 'button';
        b.dataset.value = value;
        b.setAttribute('aria-pressed', String(active));
        b.addEventListener('click', () => {
          if (fx()[key] === value) return;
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

/* ---------- dialog accessibility (backdrop click + focus return) ---------- */

function openSheet(dialogEl, triggerEl) {
  if (!dialogEl.open) {
    dialogTriggers.set(dialogEl, triggerEl || document.activeElement);
    dialogEl.showModal();
  }
}

function wireDialog(dialogEl, canDismiss) {
  dialogEl.addEventListener('click', (ev) => {
    if (ev.target === dialogEl && canDismiss()) {
      dialogEl.close();
    }
  });
  dialogEl.addEventListener('close', () => {
    const opener = dialogTriggers.get(dialogEl);
    if (opener && typeof opener.focus === 'function' && opener.isConnected) {
      opener.focus();
    }
  });
}

wireDialog($('reel'), () => !state.busy);
wireDialog($('settings'), () => true);
wireDialog($('shortcuts'), () => true);

/* ---------- WAI-ARIA tablist keyboard navigation ---------- */

function wireTablist(tablistEl, onActivate) {
  tablistEl.addEventListener('keydown', (ev) => {
    const tabs = [...tablistEl.querySelectorAll('[role="tab"]')];
    const idx = tabs.indexOf(document.activeElement);
    if (idx < 0) return;
    let nextIdx = null;
    if (ev.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
    else if (ev.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (ev.key === 'Home') nextIdx = 0;
    else if (ev.key === 'End') nextIdx = tabs.length - 1;
    if (nextIdx != null) {
      ev.preventDefault();
      ev.stopPropagation();
      const target = tabs[nextIdx];
      onActivate(target);
      target.focus();
    }
  });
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
    $(id).tabIndex = active ? 0 : -1;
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
    $(btnId).tabIndex = active ? 0 : -1;
    $(panelId).hidden = !active;
  }
}

function setDensity(density) {
  state.density = density === 'list' ? 'list' : 'grid';
  $('grid').classList.toggle('list-mode', state.density === 'list');
  $('viewGrid').classList.toggle('active', state.density === 'grid');
  $('viewList').classList.toggle('active', state.density === 'list');
  $('viewGrid').setAttribute('aria-pressed', String(state.density === 'grid'));
  $('viewList').setAttribute('aria-pressed', String(state.density === 'list'));
  saveLayoutPrefs();
}

for (const id of ['modeStudio', 'modeBrowser', 'modeTheater']) {
  $(id).addEventListener('click', () => setWorkspaceMode($(id).dataset.mode));
}
wireTablist($('modeSwitch'), (tab) => setWorkspaceMode(tab.dataset.mode));

$('toggleTheater').addEventListener('click', () => {
  setWorkspaceMode(state.mode === 'theater' ? 'studio' : 'theater');
});

for (const id of ['tabFx', 'tabHype', 'tabFile']) {
  $(id).addEventListener('click', () => setInspectorTab($(id).dataset.tab));
}
wireTablist($('inspTabs'), (tab) => setInspectorTab(tab.dataset.tab));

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
      const maxStage = Math.max(220, Math.round($('centerCol').clientHeight * 0.72));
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
    const maxStage = Math.max(220, Math.round($('centerCol').clientHeight * 0.72));
    return LibraryState.clampSize(ev.clientY - top, 220, maxStage, 420);
  },
  (v) => (state.layout.stage = v),
  420,
  'stage',
  220,
  680,
  () => state.layout.stage
);

/* ---------- undo / redo history per clip ---------- */

function currentHistory() {
  if (!state.current) return null;
  let h = clipHistories.get(state.current.path);
  if (!h) {
    h = LibraryState.createHistory(50);
    clipHistories.set(state.current.path, h);
  }
  return h;
}

function snapshotState() {
  return { trim: [Number(state.trim[0].toFixed(3)), Number(state.trim[1].toFixed(3))], fx: cloneFx(state.fx) };
}

function updateUndoRedoButtons() {
  const h = currentHistory();
  $('btnUndo').disabled = !h || !h.canUndo();
  $('btnRedo').disabled = !h || !h.canRedo();
}

function pushHistory() {
  const h = currentHistory();
  if (!h) return;
  h.push(snapshotState());
  updateUndoRedoButtons();
}

function applyHistorySnapshot(snap) {
  if (!snap || !state.current) return;
  state.trim = [snap.trim[0], snap.trim[1]];
  state.fx = cloneFx(snap.fx);
  syncMusicSource();
  renderFx();
  persistEdit();
  updateUndoRedoButtons();
}

function undoEdit() {
  const h = currentHistory();
  if (!h) return;
  const prev = h.undo();
  if (prev) {
    applyHistorySnapshot(prev);
    toast('Undid edit.');
  }
}

function redoEdit() {
  const h = currentHistory();
  if (!h) return;
  const next = h.redo();
  if (next) {
    applyHistorySnapshot(next);
    toast('Redid edit.');
  }
}

$('btnUndo').addEventListener('click', undoEdit);
$('btnRedo').addEventListener('click', redoEdit);

/* ---------- library & context menu ---------- */

const VIEW_NAMES = { all: 'All clips', edits: 'My edits', shared: 'Shared links' };
const VIEW_HINTS = {
  edits:
    'Open any clip and choose Copy for Discord, Save edited copy, or Send to YouTube, or select clips to build a highlight reel.',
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

function fmtResSpec(meta) {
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

  // Max 2 crisp thumbnail badges: bottom-right duration + single top-right priority status
  if (clip.meta) {
    thumb.append(el('span', 'badge dur', fmtDur(clip.meta.duration)));
  }
  if (clip.mine) {
    thumb.append(el('span', 'badge kind', clip.kind || 'Edit'));
  } else if (clip.upload) {
    thumb.append(el('span', 'badge shared', 'Shared'));
  } else if (LibraryState.hasSavedEdit(clip)) {
    thumb.append(el('span', 'badge trimmed', 'Edited'));
  } else if (clip.hype) {
    thumb.append(el('span', 'badge hype-pill', `${clip.hype} hype`));
  }

  const subEl = card.querySelector('.card-sub');
  if (subEl) {
    const from = clip.mine && clip.game === 'My edits' ? [] : [clip.game];
    const spec = fmtResSpec(clip.meta);
    const subParts = [...from, ...(spec ? [spec] : []), fmtSize(clip.size), fmtDate(clip.mtime)];
    subEl.textContent = subParts.join(' · ');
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
    }, 450);
  });
  card.addEventListener('mouseleave', stop);
  card.addEventListener('click', stop);
}

// Right-click context menu for clip cards (with full Arrow/Home/End/Escape keyboard nav)
let ctxClip = null;
let ctxTrigger = null;
const ctxMenu = $('clipContextMenu');

function closeContextMenu(restoreFocus = false) {
  const opener = ctxTrigger;
  ctxClip = null;
  ctxTrigger = null;
  ctxMenu.hidden = true;
  if (restoreFocus && opener && typeof opener.focus === 'function' && opener.isConnected) {
    opener.focus();
  }
}

function openContextMenu(clip, x, y, triggerEl) {
  ctxClip = clip;
  ctxTrigger = triggerEl || document.activeElement;
  const discordItem = ctxMenu.querySelector('[data-ctx="discord"]');
  if (discordItem) {
    discordItem.textContent = `Copy for Discord (${$('discordSize').value} MB)`;
  }
  ctxMenu.hidden = false;
  const rect = ctxMenu.getBoundingClientRect();
  const left = Math.min(window.innerWidth - rect.width - 8, Math.max(8, x));
  const top = Math.min(window.innerHeight - rect.height - 8, Math.max(8, y));
  ctxMenu.style.left = `${left}px`;
  ctxMenu.style.top = `${top}px`;
  const first = ctxMenu.querySelector('.ctx-item');
  if (first) first.focus();
}

ctxMenu.addEventListener('keydown', (ev) => {
  const items = [...ctxMenu.querySelectorAll('.ctx-item')];
  if (!items.length) return;
  const idx = items.indexOf(document.activeElement);
  if (ev.key === 'ArrowDown') {
    ev.preventDefault();
    ev.stopPropagation();
    items[(idx + 1) % items.length].focus();
  } else if (ev.key === 'ArrowUp') {
    ev.preventDefault();
    ev.stopPropagation();
    items[(idx - 1 + items.length) % items.length].focus();
  } else if (ev.key === 'Home') {
    ev.preventDefault();
    ev.stopPropagation();
    items[0].focus();
  } else if (ev.key === 'End') {
    ev.preventDefault();
    ev.stopPropagation();
    items[items.length - 1].focus();
  } else if (ev.key === 'Tab') {
    closeContextMenu(false);
  } else if (ev.key === 'Escape') {
    ev.preventDefault();
    ev.stopPropagation();
    closeContextMenu(true);
  }
});

ctxMenu.addEventListener('click', async (ev) => {
  const item = ev.target.closest('.ctx-item');
  if (!item || !ctxClip) return;
  const clip = ctxClip;
  const action = item.dataset.ctx;
  closeContextMenu();
  if (action === 'open') {
    if (state.mode === 'browser') setWorkspaceMode('studio');
    openPlayer(clip, { autoplay: true });
  } else if (action === 'discord') {
    if (!state.current || state.current.path !== clip.path) openPlayer(clip, { autoplay: false });
    $('discord').click();
  } else if (action === 'copy') {
    try {
      await api.copyFile(clip.path);
      toast('Original clip copied to clipboard.');
    } catch (err) {
      toast(errorText(err));
    }
  } else if (action === 'select') {
    toggleSelected(clip);
  } else if (action === 'reveal') {
    api.reveal(clip.path);
  } else if (action === 'trash') {
    if (!(await api.confirm(`Move "${clip.name}" to the Recycle Bin?`, 'Move to Recycle Bin'))) return;
    try {
      if (state.current && state.current.path === clip.path) clearStage();
      await api.trash(clip.path);
      toast('Moved clip to the Recycle Bin.');
      await rescan();
    } catch (err) {
      toast(errorText(err));
    }
  }
});

document.addEventListener('click', (ev) => {
  if (!ctxMenu.hidden && !ctxMenu.contains(ev.target)) closeContextMenu(false);
});
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && !ctxMenu.hidden) closeContextMenu(true);
});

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
    const dot = card.querySelector('.active-dot');
    if (dot) dot.hidden = !isActive;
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

  const slice = list.slice(0, state.gridLimit);
  for (const clip of slice) {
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
    const activeDot = el('span', 'active-dot');
    activeDot.setAttribute('aria-hidden', 'true');
    activeDot.hidden = !(state.current && state.current.path === clip.path);
    titleRow.append(activeDot, el('div', 'card-title', clip.name));
    body.append(titleRow, el('div', 'card-sub', ''));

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
    card.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      openContextMenu(clip, ev.clientX, ev.clientY, card);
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

  if (list.length > slice.length) {
    const more = el('button', 'btn small grid-more-btn', `Show more clips (${list.length - slice.length} remaining)`);
    more.type = 'button';
    more.addEventListener('click', () => {
      state.gridLimit += GRID_PAGE_SIZE;
      renderGrid();
    });
    nodes.push(more);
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
      state.gridLimit = GRID_PAGE_SIZE;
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

  $('emptyText').textContent = `Checked ${state.sources.length} recorder locations (NVIDIA, Xbox Game Bar, AMD ReLive, Medal, Outplayed, Videos) and found no video files yet. Record a game clip, drop a video onto this window, or point ReplayStrike at your clips directory.`;
  $('emptySources').replaceChildren(
    ...state.sources.slice(0, 7).map((s) => {
      const chip = el('span', 'source-chip');
      chip.append(el('span', 'dot' + (s.exists ? ' on' : '')), el('span', null, s.label));
      chip.title = s.path;
      return chip;
    })
  );
}

function makeSourceRow(s) {
  const li = el('li');
  const info = el('div');
  info.append(
    el(
      'div',
      null,
      `${s.label}${s.exists ? ` · ${s.count} clip${s.count === 1 ? '' : 's'}` : ' · not installed'}`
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
}

function renderSources() {
  const active = state.sources.filter((s) => s.exists || s.kind === 'user');
  const absent = state.sources.filter((s) => !s.exists && s.kind !== 'user');
  $('sourceList').replaceChildren(...active.map(makeSourceRow));
  const details = $('absentSourcesDetails');
  details.hidden = absent.length === 0;
  if (absent.length > 0) {
    $('absentSourcesSummary').textContent = `${absent.length} auto-recorder location${absent.length === 1 ? '' : 's'} not installed on this PC`;
    $('absentSourceList').replaceChildren(...absent.map(makeSourceRow));
  }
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

/* ---------- studio stage, live previews & audio-reactive timeline ---------- */

const video = $('video');
const musicAudio = $('musicAudio');
const screen = $('screen');
const blurBackdrop = $('blurBackdrop');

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
  const effectivelyMuted = state.muted || (state.fx.gameVol === 0 && !state.fx.music);
  $('volOnIcon').hidden = effectivelyMuted;
  $('volOffIcon').hidden = !effectivelyMuted;
}

function syncMusicSource() {
  const track = state.fx.music;
  if (track && track.path) {
    const nextSrc = fileUrl(track.path);
    if (musicAudio.dataset.trackPath !== track.path) {
      musicAudio.dataset.trackPath = track.path;
      musicAudio.src = nextSrc;
      musicAudio.load();
    }
    $('musicPreviewBadge').hidden = false;
  } else {
    musicAudio.pause();
    musicAudio.removeAttribute('src');
    delete musicAudio.dataset.trackPath;
    musicAudio.load();
    $('musicPreviewBadge').hidden = true;
  }
}

function syncMusicPlayback(forceSeek = false) {
  const track = state.fx.music;
  if (!track || !track.path || !state.current) {
    if (!musicAudio.paused) musicAudio.pause();
    return;
  }
  const rel = Math.max(0, state.playhead - state.trim[0]);
  const mDur = Number.isFinite(musicAudio.duration) && musicAudio.duration > 0 ? musicAudio.duration : 0;
  const target = mDur > 0 ? rel % mDur : rel;
  if (forceSeek || Math.abs((musicAudio.currentTime || 0) - target) > 0.35) {
    try {
      musicAudio.currentTime = target;
    } catch {
      // metadata still loading
    }
  }
  if (!video.paused && !video.ended) {
    musicAudio.playbackRate = state.baseSpeed;
    if (musicAudio.paused) musicAudio.play().catch(() => {});
  } else if (!musicAudio.paused) {
    musicAudio.pause();
  }
}

function updateLiveStageFx() {
  const [a, b] = state.trim;
  const selDur = Math.max(0, b - a);
  const rel = Math.max(0, state.playhead - a);

  // 1. Live smooth fade in (0.35s) and fade out (0.45s) preview matching ffmpeg.rs
  const fadeAlpha = LibraryState.fadeAlphaAt(rel, selDur, state.fx.fades);
  $('fadeCurtain').style.opacity = String(Number((1 - fadeAlpha).toFixed(3)));
  video.volume = state.muted ? 0 : Math.max(0, Math.min(1, state.fx.gameVol * fadeAlpha));
  musicAudio.volume = state.muted ? 0 : Math.max(0, Math.min(1, 0.8 * fadeAlpha));

  // 2. Live 0-3.1s intro title window + exact export sanitization preview
  const { clean, stripped } = LibraryState.sanitizeTitle(state.fx.title);
  const titleEl = $('titlePreview');
  titleEl.textContent = clean;
  const hint = $('titleHint');
  const curveOpacity = clean ? LibraryState.titleOpacityAt(rel) : 0;
  const editingPreview = Boolean(clean && curveOpacity === 0 && Date.now() < titleEditingUntil);
  titleEl.style.opacity = String(editingPreview ? 0.88 : curveOpacity);

  if (stripped.length > 0) {
    hint.textContent = `Unsupported characters (${stripped.join(' ')}) are omitted on export; stage preview shows exact export text.`;
    hint.hidden = false;
  } else if (editingPreview) {
    hint.textContent = 'Visible 0.0–3.1s from trim In point. Scrub near the start to preview fade timing.';
    hint.hidden = false;
  } else {
    hint.hidden = true;
  }
}

let blurPosterImg = null;
let blurPosterSrc = '';

function drawBlurBackdropFrame() {
  if (state.fx.format !== 'vertical-fit' || blurBackdrop.hidden) return;
  const ctx = blurBackdrop.getContext('2d');
  if (!ctx) return;
  const w = blurBackdrop.width;
  const h = blurBackdrop.height;
  if (w < 2 || h < 2) return;

  let source = null;
  let sw = 0;
  let sh = 0;
  if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
    source = video;
    sw = video.videoWidth;
    sh = video.videoHeight;
  } else if (blurPosterImg && blurPosterImg.complete && blurPosterImg.naturalWidth > 0) {
    source = blurPosterImg;
    sw = blurPosterImg.naturalWidth;
    sh = blurPosterImg.naturalHeight;
  }
  ctx.clearRect(0, 0, w, h);
  if (!source) {
    ctx.fillStyle = '#111621';
    ctx.fillRect(0, 0, w, h);
    return;
  }
  // Cover-crop the 9:16 vertical window, matching ffmpeg boxblur backdrop
  const scale = Math.max(w / sw, h / sh);
  const dw = sw * scale;
  const dh = sh * scale;
  ctx.drawImage(source, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

let blurRafId = null;
function scheduleBlurLoop() {
  if (blurRafId) return;
  const step = () => {
    blurRafId = null;
    if (state.fx.format !== 'vertical-fit' || !state.current) return;
    drawBlurBackdropFrame();
    if (!video.paused && !video.ended) {
      blurRafId = requestAnimationFrame(step);
    }
  };
  blurRafId = requestAnimationFrame(step);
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
    $('statusBarClipMeta').textContent = 'No clip active';
    showLink(null);
    return;
  }
  $('clipTitle').textContent = clip.name;
  const badges = [el('span', 'meta-pill game-pill', clip.game)];
  const statusParts = [clip.game];
  if (clip.meta) {
    const m = clip.meta;
    if (m.width && m.height) {
      const spec = `${m.width}×${m.height}${m.fps ? ` · ${m.fps}fps` : ''}`;
      badges.push(el('span', 'meta-pill', spec));
      statusParts.push(spec);
    }
    if (m.codec) badges.push(el('span', 'meta-pill', m.codec.toUpperCase()));
  }
  $('clipBadges').replaceChildren(...badges);
  $('statusBarClipMeta').textContent = statusParts.join(' · ');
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
    ['Audio tracks', m ? (m.audioTracks === 0 ? 'None (silent)' : `${m.audioTracks} track${m.audioTracks === 1 ? '' : 's'}`) : 'Probing…'],
    ['Duration', d ? fmtPrecise(d) : 'Probing…'],
    ['File size', fmtSize(clip.size)],
    ['Recorded', fmtDate(clip.mtime)],
    ['Selection', trimmed ? `${fmtPrecise(a)} – ${fmtPrecise(b)}` : 'Full clip'],
  ];
  const nodes = [];
  for (const [label, val] of rows) {
    nodes.push(el('dt', null, label), el('dd', null, val));
  }
  grid.replaceChildren(...nodes);
}

function renderRuler(duration) {
  const box = $('trimRuler');
  const ticks = LibraryState.buildRulerTicks(duration);
  if (!ticks.length) {
    box.replaceChildren();
    return;
  }
  const marks = ticks.map(({ pct, label }) => {
    const s = el('span', null, label);
    s.style.left = `${pct}%`;
    return s;
  });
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
  const frameLeft = (sw - w) / 2;
  const frameTop = (sh - h) / 2;
  const frame = $('frame');
  Object.assign(frame.style, {
    left: `${frameLeft}px`,
    top: `${frameTop}px`,
    width: `${w}px`,
    height: `${h}px`,
  });

  const fx = state.fx;
  const isVertical = fx.format === 'vertical' || fx.format === 'vertical-fit';
  const visible = isVertical
    ? Math.min(w, (h * 9) / 16)
    : fx.format === 'square'
      ? Math.min(w, h)
      : w;
  const mask = Math.max(0, (w - visible) / 2);
  $('maskL').style.width = $('maskR').style.width = `${mask}px`;
  $('maskL').style.display = $('maskR').style.display = mask ? '' : 'none';

  // Live 9:16 Blur fit: render blurred vertical canvas backdrop + centered scaled 16:9 foreground
  if (fx.format === 'vertical-fit' && w > 0 && h > 0 && visible > 0) {
    blurBackdrop.hidden = false;
    blurBackdrop.width = Math.max(32, Math.round(visible * 0.5));
    blurBackdrop.height = Math.max(32, Math.round(h * 0.5));
    Object.assign(blurBackdrop.style, {
      left: `${frameLeft + mask}px`,
      top: `${frameTop}px`,
      width: `${visible}px`,
      height: `${h}px`,
    });
    const fitScale = Math.min(1, visible / Math.max(1, w));
    video.style.transform = `scale(${fitScale.toFixed(4)})`;
    drawBlurBackdropFrame();
  } else {
    blurBackdrop.hidden = true;
    video.style.transform = '';
  }

  const guideText = FORMAT_BADGES[fx.format] || '';
  $('safeGuide').hidden = !guideText;
  $('safeGuide').textContent = guideText;
  $('safeGuide').style.left = `${mask + 10}px`;

  const letterbox = fx.style === 'cinematic' && fx.format === 'original';
  const title = $('titlePreview');
  Object.assign(title.style, {
    left: `${mask + visible * 0.05}px`,
    bottom: `${h * (letterbox ? 0.14 : 0.07)}px`,
    fontSize: `${Math.max(12, Math.min(visible, h) / 12)}px`,
  });
  screen.dataset.style = fx.style;
  screen.dataset.format = fx.format;
  updateLiveStageFx();
}

function updateExportSummaryTag() {
  const tag = $('exportSummaryTag');
  if (!state.current) {
    tag.textContent = 'No clip selected';
    tag.title = '';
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
  if (state.fx.music) parts.push('Music');
  const summary = LibraryState.formatExportSummary(parts, 3);
  tag.textContent = summary.text;
  tag.title = summary.full;
}

function updateShareCtaHierarchy() {
  const configured = state.streamableConfigured;
  $('discord').classList.toggle('primary', !configured);
  $('upStreamable').classList.toggle('primary', configured);
  $('upStreamable').textContent = configured
    ? 'Upload to Streamable & copy link'
    : 'Upload to Streamable (sign in…)';
}

/* ---------- real PCM audio waveform + cached FFmpeg filmstrip canvas ---------- */

const trimCanvas = $('trimCanvas');
const waveformCache = new Map(); // clip.key -> { peaks: number[], audioTracks: number, silent: boolean }
const filmstripCache = new Map(); // clip.key -> { img: HTMLImageElement, tiles: number }
let activeWaveform = { status: 'idle', peaks: [], audioTracks: 0, silent: false };
let activeFilmstrip = null; // { img, tiles }
let mediaLoadToken = 0;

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

  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#131824');
  bg.addColorStop(1, '#0d111a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  if (!state.current) {
    ctx.restore();
    return;
  }

  // 1. Cached FFmpeg 8-tile filmstrip sprite (or single thumbnail fallback while generating)
  const tileCount = Math.max(6, Math.min(12, Math.floor(w / 72)));
  const tileW = w / tileCount;
  if (activeFilmstrip && activeFilmstrip.img && activeFilmstrip.img.complete && activeFilmstrip.img.naturalWidth > 0) {
    const img = activeFilmstrip.img;
    const srcTiles = activeFilmstrip.tiles || 1;
    const srcTileW = img.naturalWidth / srcTiles;
    const srcTileH = img.naturalHeight;
    ctx.save();
    ctx.globalAlpha = 0.34;
    for (let i = 0; i < tileCount; i++) {
      const tileIdx = Math.min(srcTiles - 1, Math.floor((i / tileCount) * srcTiles));
      const scale = Math.max(tileW / srcTileW, h / srcTileH);
      const dw = srcTileW * scale;
      const dh = srcTileH * scale;
      ctx.save();
      ctx.beginPath();
      ctx.rect(i * tileW, 0, tileW - 1, h);
      ctx.clip();
      ctx.drawImage(
        img,
        tileIdx * srcTileW,
        0,
        srcTileW,
        srcTileH,
        i * tileW + (tileW - dw) / 2,
        (h - dh) / 2,
        dw,
        dh
      );
      ctx.restore();
    }
    ctx.restore();
  }

  // Legibility vignette over filmstrip
  const shade = ctx.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, 'rgba(9, 12, 18, 0.22)');
  shade.addColorStop(0.5, 'rgba(9, 12, 18, 0.56)');
  shade.addColorStop(1, 'rgba(9, 12, 18, 0.84)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
  for (let i = 1; i < tileCount; i++) {
    ctx.fillRect(Math.round(i * tileW), 0, 1, h);
  }

  // 2. Real FFmpeg-extracted dual-polarity PCM audio waveform (zero fake noise!)
  const midY = h * 0.62;
  const barStep = 4;
  const barW = 2.2;
  const barCount = Math.max(24, Math.floor((w - 8) / barStep));
  const dur = state.duration || (state.current.meta && state.current.meta.duration) || 10;
  const moments = (state.analysis && state.analysis.moments) || [];

  if (activeWaveform.status === 'ready' && !activeWaveform.silent && activeWaveform.peaks.length > 0) {
    const peaks = LibraryState.resamplePeaks(activeWaveform.peaks, barCount);
    const [trimA, trimB] = state.trim;
    const slow = slowWindow();
    const maxUp = h * 0.44;
    const maxDown = h * 0.25;

    for (let i = 0; i < peaks.length; i++) {
      const x = 4 + i * barStep;
      const t = ((i + 0.5) / peaks.length) * dur;
      const amp = peaks[i];
      const inTrim = !state.duration || (t >= trimA && t <= trimB);
      const inSlow = Boolean(slow && t >= slow[0] && t <= slow[1]);
      const nearHype = moments.some((m) => Math.abs(t - m.t) < 0.75);

      if (!inTrim) {
        ctx.fillStyle = 'rgba(128, 140, 162, 0.34)';
      } else if (nearHype) {
        ctx.fillStyle = '#fbbf24';
      } else if (inSlow) {
        ctx.fillStyle = '#38bdf8';
      } else {
        ctx.fillStyle = 'rgba(249, 115, 22, 0.88)';
      }

      const upH = Math.max(1.5, amp * maxUp);
      const downH = Math.max(1, amp * maxDown);
      ctx.fillRect(x, midY - upH, barW, upH + downH);
    }
  } else {
    // Honest flat baseline when silent (audioTracks === 0 or digital silence) or while PCM is extracting
    ctx.fillStyle = 'rgba(147, 160, 184, 0.28)';
    ctx.fillRect(4, Math.round(midY), Math.max(0, w - 8), 1);
    if (activeWaveform.status === 'ready' && activeWaveform.silent) {
      ctx.fillStyle = 'rgba(188, 198, 218, 0.78)';
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(activeWaveform.audioTracks > 0 ? 'Silent audio' : 'No audio track', w / 2, h * 0.42);
    }
  }

  ctx.restore();
}

function loadClipTimelineMedia(clip) {
  const token = ++mediaLoadToken;
  activeFilmstrip = null;
  if (!clip) {
    activeWaveform = { status: 'idle', peaks: [], audioTracks: 0, silent: false };
    $('waveformMeta').textContent = '';
    drawTimelineCanvas();
    return;
  }

  // Fallback poster for filmstrip & blur backdrop while sprite generates
  if (clip.thumb) {
    if (blurPosterSrc !== clip.thumb) {
      blurPosterSrc = clip.thumb;
      blurPosterImg = new Image();
      blurPosterImg.onload = () => drawBlurBackdropFrame();
      blurPosterImg.src = clip.thumb;
    }
    const cachedStrip = filmstripCache.get(clip.key);
    if (cachedStrip) {
      activeFilmstrip = cachedStrip;
    } else {
      const thumbImg = new Image();
      thumbImg.onload = () => {
        if (token !== mediaLoadToken) return;
        if (!activeFilmstrip) {
          activeFilmstrip = { img: thumbImg, tiles: 1 };
          drawTimelineCanvas();
        }
      };
      thumbImg.src = clip.thumb;
    }
  }

  // Cached 8-tile FFmpeg filmstrip sprite (zero secondary <video> seek thrash)
  if (!filmstripCache.has(clip.key) && clip.meta && api.getFilmstrip) {
    api.getFilmstrip(clip.path)
      .then((stripUrl) => {
        if (!stripUrl || token !== mediaLoadToken) return;
        const img = new Image();
        img.onload = () => {
          const entry = { img, tiles: Math.max(1, Math.round(img.naturalWidth / 160)) };
          filmstripCache.set(clip.key, entry);
          if (token === mediaLoadToken) {
            activeFilmstrip = entry;
            drawTimelineCanvas();
          }
        };
        img.src = stripUrl;
      })
      .catch(() => {});
  }

  const fmtWaveformMeta = (entry) => {
    if (entry.silent) {
      return entry.audioTracks > 0 ? 'Silent audio' : 'No audio track';
    }
    const tracks = entry.audioTracks || 1;
    return `Real PCM · ${tracks} track${tracks === 1 ? '' : 's'}`;
  };

  // Real FFmpeg PCM waveform extraction (cached by clip.key)
  if (clip.meta && clip.meta.audioTracks === 0) {
    activeWaveform = { status: 'ready', peaks: [], audioTracks: 0, silent: true };
    $('waveformMeta').textContent = fmtWaveformMeta(activeWaveform);
    drawTimelineCanvas();
    return;
  }

  const cachedWave = waveformCache.get(clip.key);
  if (cachedWave) {
    activeWaveform = { status: 'ready', ...cachedWave };
    $('waveformMeta').textContent = fmtWaveformMeta(cachedWave);
    drawTimelineCanvas();
    return;
  }

  activeWaveform = { status: 'loading', peaks: [], audioTracks: 0, silent: false };
  $('waveformMeta').textContent = clip.meta ? 'Reading audio…' : 'Probing…';
  drawTimelineCanvas();

  if (clip.meta && api.getWaveform) {
    api.getWaveform(clip.path)
      .then((data) => {
        if (!data) return;
        const entry = {
          peaks: Array.isArray(data.peaks) ? data.peaks : [],
          audioTracks: Number(data.audioTracks) || 0,
          silent: Boolean(data.silent) || !data.peaks || data.peaks.length === 0,
        };
        if (waveformCache.size >= 64) {
          const oldest = waveformCache.keys().next().value;
          if (oldest !== undefined) waveformCache.delete(oldest);
        }
        waveformCache.set(clip.key, entry);
        if (token === mediaLoadToken) {
          activeWaveform = { status: 'ready', ...entry };
          $('waveformMeta').textContent = fmtWaveformMeta(entry);
          drawTimelineCanvas();
        }
      })
      .catch(() => {
        if (token === mediaLoadToken) {
          activeWaveform = { status: 'ready', peaks: [], audioTracks: 0, silent: true };
          $('waveformMeta').textContent = 'Audio unavailable';
          drawTimelineCanvas();
        }
      });
  }
}

new ResizeObserver(drawTimelineCanvas).observe($('trim'));

function syncTrimAria() {
  const d = state.duration || 1;
  const [a, b] = state.trim;
  const startPct = Math.round((a / d) * 100);
  const endPct = Math.round((b / d) * 100);
  const headPct = Math.round((state.playhead / d) * 100);

  $('trimHead').setAttribute('aria-valuenow', String(headPct));
  $('trimHead').setAttribute('aria-valuetext', `${fmtPrecise(state.playhead)} of ${fmtPrecise(state.duration)}`);
  $('trimStart').setAttribute('aria-valuenow', String(startPct));
  $('trimStart').setAttribute('aria-valuetext', `Trim In ${fmtPrecise(a)}`);
  $('trimEnd').setAttribute('aria-valuenow', String(endPct));
  $('trimEnd').setAttribute('aria-valuetext', `Trim Out ${fmtPrecise(b)}`);
}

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
      : `${fmtPrecise(b - a)} cut`
    : 'No clip';

  const hasChanges = !whole || fxActive(state.fx);
  const canSaveEdit = Boolean(state.current && !state.busy && hasChanges);
  $('quickSaveEdit').disabled = !canSaveEdit;
  $('quickSaveEdit').title = !state.current
    ? 'Select a clip first'
    : !hasChanges
      ? 'Trim the clip or apply a look, framing, title, fade, or music mix to save an edited copy'
      : 'Save non-destructive edited copy (Ctrl+S)';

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

  $('slowActiveBar').hidden = m == null;
  if (m != null) {
    const compact = (sec) => LibraryState.fmtTimecode(sec, true, true);
    const label = sw
      ? `0.5× ${compact(sw[0])}–${compact(sw[1])}`
      : `0.5× at ${compact(m)}`;
    $('slowActiveText').textContent = label;
    $('slowActiveText').title = sw
      ? `0.5× slow-motion window from ${fmtPrecise(sw[0])} to ${fmtPrecise(sw[1])}`
      : `0.5× slow-motion peak at ${fmtPrecise(m)}`;
  }

  $('fxMomentQuick').classList.toggle('toggle-pill', m != null);
  $('fxMomentQuick').classList.toggle('active', m != null);
  $('fxMomentQuick').setAttribute('aria-pressed', String(m != null));

  $('tcTotal').textContent = state.duration ? fmtPrecise(state.duration) : '00:00.0';
  syncTrimAria();
  updateExportSummaryTag();
  updateLiveStageFx();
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
  syncMusicSource();
  syncMuteButton();
  layoutFrame();
  renderTrim();
}

let editTimer = null;
let pendingEditPayload = null;

function buildEditPayload(clip) {
  const [a, b] = state.trim;
  const whole = !state.duration || (a < 0.05 && b > state.duration - 0.05);
  const fx = state.fx;
  const cleanTitle = fx.title.trim();
  const hasAny =
    !whole ||
    fx.moment != null ||
    fx.style !== 'none' ||
    fx.format !== 'original' ||
    Boolean(cleanTitle) ||
    fx.fades ||
    Boolean(fx.music && fx.music.path) ||
    Math.abs(fx.gameVol - 1) > 0.005;

  return {
    wire: {
      file: clip.path,
      trim: whole ? null : [a, b],
      moment: fx.moment,
      style: fx.style,
      format: fx.format,
      title: cleanTitle,
      fades: fx.fades,
      music: fx.music ? { path: fx.music.path, name: fx.music.name } : null,
      gameVol: fx.gameVol,
    },
    savedObj: hasAny
      ? {
          trim: whole ? null : [a, b],
          moment: fx.moment,
          style: fx.style,
          format: fx.format,
          title: cleanTitle,
          fades: fx.fades,
          music: fx.music ? { path: fx.music.path, name: fx.music.name } : null,
          gameVol: fx.gameVol,
        }
      : null,
  };
}

function flushPendingEdit() {
  if (editTimer) {
    clearTimeout(editTimer);
    editTimer = null;
  }
  if (pendingEditPayload) {
    const payload = pendingEditPayload;
    pendingEditPayload = null;
    api.saveEdit(payload);
  }
}

function persistEdit() {
  const clip = state.current;
  if (!clip || !state.duration) return;
  const { wire, savedObj } = buildEditPayload(clip);
  clip.edit = savedObj;
  const card = cards.get(clip.path);
  if (card) fillCard(card, clip);
  pendingEditPayload = wire;
  clearTimeout(editTimer);
  editTimer = setTimeout(() => {
    editTimer = null;
    if (pendingEditPayload) {
      const payload = pendingEditPayload;
      pendingEditPayload = null;
      api.saveEdit(payload);
    }
  }, 280);
}

function setTrim(edge, t, record = true) {
  if (!state.duration) return;
  const d = state.duration;
  const gap = Math.min(0.5, d / 3);
  if (edge === 0) state.trim[0] = Math.max(0, Math.min(t, state.trim[1] - gap));
  else state.trim[1] = Math.min(d, Math.max(t, state.trim[0] + gap));
  renderTrim();
  persistEdit();
  if (record) pushHistory();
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
  const h = currentHistory();
  if (h && !h.canUndo() && !h.canRedo()) {
    h.reset(snapshotState());
    updateUndoRedoButtons();
  }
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
  $('cancelJobBtn').hidden = kind !== 'run';

  $('statusLed').classList.toggle('busy', kind === 'run');
  $('statusBarState').textContent = kind === 'run' ? text || 'Working…' : 'Ready';
}

function setBusy(busy) {
  state.busy = busy;
  const noClip = !state.current;
  for (const id of ['upStreamable', 'discord', 'upYouTube', 'copyFile', 'reveal', 'trash', 'discordSize', 'hypeFind', 'hypeReanalyze']) {
    $(id).disabled = busy || noClip;
  }
  renderTrim();
}

function clearStage() {
  flushPendingEdit();
  video.pause();
  video.removeAttribute('src');
  video.removeAttribute('poster');
  video.load();
  musicAudio.pause();
  musicAudio.removeAttribute('src');
  delete musicAudio.dataset.trackPath;
  musicAudio.load();
  state.current = null;
  state.duration = 0;
  state.playhead = 0;
  state.trim = [0, 0];
  state.fx = blankFx();
  state.analysis = null;
  $('stageEmpty').hidden = false;
  $('tcNow').textContent = '00:00.0';
  $('tcTotal').textContent = '00:00.0';
  $('trimHead').style.left = '0%';
  renderStageClipHeader(null);
  renderRuler(0);
  loadClipTimelineMedia(null);
  renderFx();
  renderHype();
  setBusy(false);
  syncPlayButton();
  updateUndoRedoButtons();
}

function restoreClipFx(edit) {
  const fx = blankFx();
  if (!edit || typeof edit !== 'object') return fx;
  if (['none', 'cinematic', 'vibrant', 'noir'].includes(edit.style)) fx.style = edit.style;
  if (['original', 'vertical', 'vertical-fit', 'square'].includes(edit.format)) fx.format = edit.format;
  if (edit.moment != null && Number.isFinite(Number(edit.moment))) fx.moment = Number(edit.moment);
  if (typeof edit.title === 'string') fx.title = edit.title;
  fx.fades = Boolean(edit.fades);
  if (edit.music && edit.music.path) fx.music = { path: edit.music.path, name: edit.music.name || 'Music track' };
  if (typeof edit.gameVol === 'number' && Number.isFinite(edit.gameVol)) {
    fx.gameVol = Math.max(0, Math.min(1, edit.gameVol));
  }
  return fx;
}

function openPlayer(clip, { autoplay = true } = {}) {
  if (state.current && state.current.path !== clip.path) {
    flushPendingEdit();
  }
  state.current = clip;
  state.pendingAutoplay = autoplay;
  state.duration = 0;
  state.playhead = 0;
  state.trim = [0, 0];
  state.fx = restoreClipFx(clip.edit);
  titleEditingUntil = 0;

  $('stageEmpty').hidden = true;
  $('videoNote').hidden = true;
  renderStageClipHeader(clip);
  setStatus(null);

  if (clip.meta && clip.meta.duration) {
    setDuration(clip.meta.duration);
  } else {
    renderRuler(0);
  }

  // Initialize undo stack for this clip if visiting for first time
  if (!clipHistories.has(clip.path)) {
    const h = LibraryState.createHistory(50);
    h.reset(snapshotState());
    clipHistories.set(clip.path, h);
  }
  updateUndoRedoButtons();

  video.poster = clip.thumb || '';
  video.src = fileUrl(clip.path);
  video.playbackRate = state.baseSpeed;
  loadClipTimelineMedia(clip);
  setBusy(false);
  renderFx();
  renderClipDetails(clip);

  state.analysis = null;
  state.transcriptQuery = '';
  $('transcriptSearch').value = '';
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
    // Codec unavailable in WebView2; playhead still tracks timeline accurately.
  }
  syncMusicPlayback(true);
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
  syncMusicPlayback();
});

$('btnMute').addEventListener('click', () => {
  state.muted = !state.muted;
  updateLiveStageFx();
  syncMuteButton();
});

video.addEventListener('play', () => {
  syncPlayButton();
  syncMusicPlayback(true);
  scheduleBlurLoop();
});
video.addEventListener('pause', () => {
  syncPlayButton();
  syncMusicPlayback();
});
video.addEventListener('ended', () => {
  syncPlayButton();
  syncMusicPlayback();
});

function syncPlayheadReadout(t) {
  const d = state.duration || 1;
  const safeT = Math.max(0, Math.min(d, Number.isFinite(t) ? t : 0));
  state.playhead = safeT;
  const pct = Math.max(0, Math.min(100, (safeT / d) * 100));
  $('trimHead').style.left = `${pct}%`;
  $('tcNow').textContent = fmtPrecise(safeT);
  syncTrimAria();
  updateLiveStageFx();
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
  drawBlurBackdropFrame();
});

video.addEventListener('timeupdate', () => {
  const d = state.duration || 1;
  const t = video.currentTime || 0;
  if (video.paused && t < 0.02 && state.trim[0] > 0.05) return;
  syncPlayheadReadout(t);

  const [a, b] = state.trim;
  if (state.loopTrim && b < d - 0.05 && t >= b && !video.paused) {
    video.currentTime = a;
    syncMusicPlayback(true);
  } else {
    syncMusicPlayback(false);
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
  drawBlurBackdropFrame();
});

new ResizeObserver(layoutFrame).observe(screen);

// Timeline scrubbing, pointer handle dragging, AND full keyboard slider accessibility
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
    setTrim(dragEdge, t, false);
    seekPlayhead(state.trim[dragEdge]);
  }
});

trimBar.addEventListener('pointerup', () => {
  if (dragEdge != null) pushHistory();
  dragEdge = null;
});

$('trimHead').addEventListener('keydown', (ev) => {
  if (!state.duration) return;
  const fps = (state.current && state.current.meta && state.current.meta.fps) || 60;
  const step = ev.altKey ? 1 / fps : ev.shiftKey ? 5 : 1;
  if (ev.key === 'ArrowLeft') {
    ev.preventDefault();
    ev.stopPropagation();
    seekPlayhead(state.playhead - step);
  } else if (ev.key === 'ArrowRight') {
    ev.preventDefault();
    ev.stopPropagation();
    seekPlayhead(state.playhead + step);
  } else if (ev.key === 'PageDown') {
    ev.preventDefault();
    ev.stopPropagation();
    seekPlayhead(state.playhead - 10);
  } else if (ev.key === 'PageUp') {
    ev.preventDefault();
    ev.stopPropagation();
    seekPlayhead(state.playhead + 10);
  } else if (ev.key === 'Home') {
    ev.preventDefault();
    ev.stopPropagation();
    seekPlayhead(state.trim[0]);
  } else if (ev.key === 'End') {
    ev.preventDefault();
    ev.stopPropagation();
    seekPlayhead(state.trim[1]);
  }
});

for (const [id, edge] of [
  ['trimStart', 0],
  ['trimEnd', 1],
]) {
  $(id).addEventListener('keydown', (ev) => {
    if (!state.duration) return;
    const fps = (state.current && state.current.meta && state.current.meta.fps) || 60;
    const step = ev.altKey ? 1 / fps : ev.shiftKey ? 1 : 0.25;
    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') {
      ev.preventDefault();
      ev.stopPropagation();
      setTrim(edge, state.trim[edge] - step, true);
      seekPlayhead(state.trim[edge]);
    } else if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      ev.stopPropagation();
      setTrim(edge, state.trim[edge] + step, true);
      seekPlayhead(state.trim[edge]);
    } else if (ev.key === 'Home') {
      ev.preventDefault();
      ev.stopPropagation();
      setTrim(edge, edge === 0 ? 0 : state.trim[0] + 0.5, true);
      seekPlayhead(state.trim[edge]);
    } else if (ev.key === 'End') {
      ev.preventDefault();
      ev.stopPropagation();
      setTrim(edge, edge === 1 ? state.duration : state.trim[1] - 0.5, true);
      seekPlayhead(state.trim[edge]);
    }
  });
}

function setMoment(t) {
  state.fx.moment = t;
  renderTrim();
  persistEdit();
  pushHistory();
}

function toggleMomentAtPlayhead() {
  if (!state.current || !state.duration) return;
  if (state.fx.moment != null && Math.abs(state.fx.moment - state.playhead) < 0.35) {
    setMoment(null);
  } else {
    setMoment(state.playhead);
  }
}

$('setStart').addEventListener('click', () => setTrim(0, state.playhead, true));
$('setEnd').addEventListener('click', () => setTrim(1, state.playhead, true));
$('fxMomentQuick').addEventListener('click', toggleMomentAtPlayhead);
$('fxMomentJump').addEventListener('click', () => {
  if (state.fx.moment != null) seekTo(Math.max(0, state.fx.moment - 1));
});
$('fxMomentClear').addEventListener('click', () => setMoment(null));
$('trimReset').addEventListener('click', () => {
  if (!state.duration) return;
  state.trim = [0, state.duration];
  renderTrim();
  persistEdit();
  pushHistory();
});

/* ---------- hype moments, re-analysis & searchable transcript ---------- */

function seekTo(t) {
  if (!state.current) return;
  seekPlayhead(Math.max(0, t));
  video.play().catch(() => {});
}

function renderTranscriptLines() {
  const a = state.analysis;
  const lines = (a && Array.isArray(a.lines)) ? a.lines : [];
  const q = state.transcriptQuery.trim().toLowerCase();
  const filtered = q ? lines.filter((l) => String(l.text || '').toLowerCase().includes(q)) : lines;

  $('transcript').hidden = lines.length === 0;
  if (lines.length === 0) return;

  if (filtered.length === 0) {
    $('transcriptLines').replaceChildren(el('p', 'muted', 'No transcript lines match your filter.'));
    return;
  }

  $('transcriptLines').replaceChildren(
    ...filtered.map((line) => {
      const b = el('button', 'transcript-line');
      b.type = 'button';
      b.append(el('time', null, fmtDur(line.from)), el('span', null, line.text));
      b.addEventListener('click', () => seekTo(line.from));
      return b;
    })
  );
}

function renderHype() {
  const a = state.analysis;
  const d = state.duration || (state.current && state.current.meta && state.current.meta.duration) || 1;
  const pill = $('whisperStatusPill');
  if (!state.hype.engine) {
    pill.textContent = 'Speech engine off';
    pill.classList.remove('ready');
  } else if (state.hype.model) {
    pill.textContent = 'Whisper ready';
    pill.classList.add('ready');
  } else {
    pill.textContent = `${state.hype.modelMB} MB model`;
    pill.classList.remove('ready');
  }

  $('hypeHint').textContent = !state.hype.engine
    ? 'Local speech transcription is not bundled in this build. Real audio peaks remain visible on the timeline.'
    : !state.current
      ? 'Select a clip to detect callouts and audio spikes.'
      : a
        ? a.moments.length
          ? 'Ranked by speech excitement and loudness spike. Click any moment to jump 3 seconds before the peak.'
          : 'No standout voice callouts or loudness spikes exceeded threshold in this clip.'
        : state.hype.model
          ? 'Analyses speech callouts and loudness peaks locally on this PC.'
          : `Analyses speech and loudness peaks locally. First run downloads the ${state.hype.modelMB} MB English Whisper model.`;

  const count = a && a.moments ? a.moments.length : 0;
  $('hypeCountBadge').hidden = count === 0;
  $('hypeCountBadge').textContent = String(count);

  $('hypeFind').hidden = Boolean(a) || !state.hype.engine;
  $('hypeAuto').hidden = !(a && a.moments.length);
  $('hypeReanalyze').hidden = !Boolean(a) || !state.hype.engine;

  const topScore = a && a.moments.length ? Math.max(...a.moments.map((m) => Number(m.score) || 0), 6) : 6;
  $('hypeList').replaceChildren(
    ...(a ? a.moments : []).map((m) => {
      const b = el('button', 'hype');
      b.type = 'button';
      const strength = LibraryState.formatHypeStrength(m.score, topScore);
      const meter = el('span', 'hype-meter');
      const track = el('span', 'hype-meter-track');
      const fill = el('span', 'hype-meter-fill');
      fill.style.width = `${strength.pct}%`;
      track.append(fill);
      meter.append(track, el('span', 'hype-score', `${strength.pct}%`));
      b.append(
        el('time', null, fmtDur(m.t)),
        el('span', 'hype-reason', m.spoken ? `"${m.reason}"` : m.reason),
        meter
      );
      b.title = `${m.reason} (${strength.label} — ${strength.pct}%)`;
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

  renderTranscriptLines();
  drawTimelineCanvas();
}

function startAnalysis(force = false) {
  runJob(
    force ? 'Re-analysing audio…' : 'Analysing audio…',
    async (job, clip) => {
      const found = await api.analyze({ jobId: job.jobId, file: job.file, force });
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
  );
}

$('hypeFind').addEventListener('click', () => startAnalysis(false));
$('hypeReanalyze').addEventListener('click', () => startAnalysis(true));

$('hypeAuto').addEventListener('click', () => {
  const best = state.analysis && state.analysis.moments[0];
  if (!best || !state.duration) return;
  state.trim = [Math.max(0, best.t - 8), Math.min(state.duration, best.t + 4)];
  setMoment(best.t);
  seekTo(state.trim[0]);
  toast('Trimmed around top hype moment with 0.5× slow-mo applied.');
});

$('transcriptSearch').addEventListener('input', (ev) => {
  state.transcriptQuery = ev.target.value;
  renderTranscriptLines();
});

$('copyTranscript').addEventListener('click', async (ev) => {
  ev.preventDefault();
  ev.stopPropagation();
  const lines = (state.analysis && state.analysis.lines) || [];
  if (!lines.length) return;
  const text = lines.map((l) => `[${fmtDur(l.from)}] ${l.text}`).join('\n');
  await api.copyText(text);
  toast('Timestamped transcript copied to clipboard.');
});

/* ---------- effects controls ---------- */

const onFxChange = (recordHistory = true) => {
  layoutFrame();
  renderTrim();
  persistEdit();
  if (recordHistory) pushHistory();
};
const renderStyleChips = chipGroup('styleChips', STYLE_OPTIONS, () => state.fx, 'style', () => onFxChange(true));
const renderFormatChips = chipGroup('formatChips', FORMAT_OPTIONS, () => state.fx, 'format', () => onFxChange(true));

$('fxTitle').addEventListener('input', (ev) => {
  state.fx.title = ev.target.value;
  titleEditingUntil = Date.now() + 2600;
  clearTimeout(titleEditTimer);
  titleEditTimer = setTimeout(() => updateLiveStageFx(), 2650);
  onFxChange(false);
});
$('fxTitle').addEventListener('change', () => pushHistory());

$('fxFades').addEventListener('change', (ev) => {
  state.fx.fades = ev.target.checked;
  onFxChange(true);
});

$('fxVol').addEventListener('input', (ev) => {
  state.fx.gameVol = Number(ev.target.value) / 100;
  if (state.fx.gameVol > 0 && state.muted) state.muted = false;
  $('fxVolOut').textContent = `${ev.target.value}%`;
  updateLiveStageFx();
  syncMuteButton();
  renderTrim();
  persistEdit();
});
$('fxVol').addEventListener('change', () => pushHistory());

$('fxMusic').addEventListener('click', async () => {
  const track = await api.pickMusic();
  if (!track) return;
  state.fx.music = track;
  if (state.fx.gameVol === 1) state.fx.gameVol = 0.5;
  renderFx();
  syncMusicPlayback(true);
  persistEdit();
  pushHistory();
});

$('fxMusicClear').addEventListener('click', () => {
  state.fx.music = null;
  renderFx();
  persistEdit();
  pushHistory();
});

$('fxReset').addEventListener('click', () => {
  state.fx = blankFx();
  renderFx();
  persistEdit();
  pushHistory();
  toast('Effects reset for this clip.');
});

/* ---------- share & export actions with real cancellation ---------- */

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
    if (msg === 'CANCELLED') {
      setStatus(null);
      toast('Job cancelled.');
    } else if (msg === 'NEEDS_LOGIN') {
      setStatus(null);
      openSettings('Enter your Streamable email and password once to enable direct link uploads.', $('upStreamable'));
    } else {
      setStatus('error', msg);
    }
  } finally {
    state.jobId = null;
    setBusy(false);
  }
}

$('cancelJobBtn').addEventListener('click', async () => {
  if (!state.jobId || !api.cancelJob) return;
  $('cancelJobBtn').disabled = true;
  $('statusText').textContent = 'Cancelling…';
  try {
    await api.cancelJob(state.jobId);
  } finally {
    $('cancelJobBtn').disabled = false;
  }
});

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
    async (job) => {
      const out = await api.exportClip({ ...job, targetMB });
      await rescan();
      return out;
    },
    (out) => `${fmtSize(out.size)} MP4 copied to clipboard (ready to Ctrl+V in Discord) and saved to My edits.`
  );
});

$('upYouTube').addEventListener('click', () =>
  runJob(
    'Preparing YouTube file…',
    async (job) => {
      const out = await api.uploadYouTube(job);
      await rescan();
      return out;
    },
    () => 'YouTube Studio upload opened. Drag the highlighted clip from Explorer onto the browser tab.'
  )
);

function saveEditedCopy() {
  runJob(
    'Rendering edited copy…',
    async (job) => {
      const out = await api.exportClip({ ...job, targetMB: 0 });
      await rescan();
      return out;
    },
    (out) => `Saved ${fmtSize(out.size)} edited copy to My edits and copied file to clipboard.`
  );
}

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
  $('cancelReelJob').hidden = kind !== 'run';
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
        const up = el('button', 'btn ghost tiny icon-only');
        up.type = 'button';
        up.disabled = idx === 0;
        up.setAttribute('aria-label', `Move ${c.name} earlier`);
        up.title = 'Move earlier';
        up.append(svgIcon('<path d="M4 10 8 6l4 4"/>'));
        up.addEventListener('click', () => {
          const [moved] = state.selected.splice(idx, 1);
          state.selected.splice(idx - 1, 0, moved);
          renderSelection();
          renderReelItems(reelSeconds);
        });

        const dn = el('button', 'btn ghost tiny icon-only');
        dn.type = 'button';
        dn.disabled = idx === picked.length - 1;
        dn.setAttribute('aria-label', `Move ${c.name} later`);
        dn.title = 'Move later';
        dn.append(svgIcon('<path d="M4 6l4 4 4-4"/>'));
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

function updateReelTitleHint() {
  const { stripped } = LibraryState.sanitizeTitle(state.reelFx.title);
  const hint = $('reelTitleHint');
  if (stripped.length > 0) {
    hint.textContent = `Unsupported characters (${stripped.join(' ')}) are omitted in the exported opening title.`;
    hint.hidden = false;
  } else {
    hint.hidden = true;
  }
}

async function openReelDialog(mode, triggerEl) {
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
  updateReelTitleHint();
  renderReelMusic();
  setReelStatus(null);
  $('reelGo').disabled = false;
  $('closeReel').disabled = false;
  $('cancelReel').disabled = false;
  openSheet($('reel'), triggerEl);
}

$('makeReel').addEventListener('click', () => openReelDialog('reel', $('makeReel')));
$('makeMontage').addEventListener('click', () => openReelDialog('montage', $('makeMontage')));
$('reelTitle').addEventListener('input', (ev) => {
  state.reelFx.title = ev.target.value;
  updateReelTitleHint();
});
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

$('cancelReelJob').addEventListener('click', async () => {
  if (!state.jobId || !api.cancelJob) return;
  $('cancelReelJob').disabled = true;
  $('reelStatusText').textContent = 'Cancelling render…';
  try {
    await api.cancelJob(state.jobId);
  } finally {
    $('cancelReelJob').disabled = false;
  }
});

$('reelGo').addEventListener('click', async () => {
  if (state.busy) return;
  const jobId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  state.jobId = jobId;
  state.busy = true;
  state.onProgress = (stage, pct) => setReelStatus('run', `${stage}… ${Math.round(pct * 100)}%`, pct);
  $('reelGo').disabled = true;
  $('closeReel').disabled = true;
  $('cancelReel').disabled = true;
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
    const msg = errorText(err);
    if (msg === 'CANCELLED') {
      setReelStatus(null);
      toast('Render cancelled.');
    } else {
      setReelStatus('error', msg);
    }
    $('reelGo').disabled = false;
  } finally {
    state.jobId = null;
    state.busy = false;
    $('closeReel').disabled = false;
    $('cancelReel').disabled = false;
  }
});

/* ---------- settings & shortcuts sheets ---------- */

function applySettingsSnapshot(s) {
  if (!s) return;
  state.exportDir = s.exportDir || state.exportDir;
  state.hasSavedPassword = Boolean(s.hasPassword);
  state.streamableConfigured = Boolean(s.email && s.hasPassword);
  $('statusBarExportDir').textContent = `Saves to ${state.exportDir}`;
  $('statusBarExportDir').title = state.exportDir;
  updateShareCtaHierarchy();
}

async function openSettings(notice, triggerEl) {
  const s = await api.getSettings();
  applySettingsSnapshot(s);
  $('stEmail').value = s.email || '';
  $('stPass').value = '';
  $('stPass').placeholder = s.hasPassword ? 'Saved in Windows Credential Manager' : 'Enter password';
  $('streamableNote').textContent =
    `Free plans allow up to ${s.limitMB} MB and ${s.limitSeconds / 60} minutes per upload (~90-day retention). Larger edits are compressed automatically. ` +
    (s.canSavePassword
      ? 'Credentials are encrypted via Windows Credential Manager on this PC.'
      : 'Credentials are kept in memory for this session.');
  $('exportNote').textContent = s.exportDir;
  $('exportNote').title = s.exportDir;
  $('loginNotice').hidden = !notice;
  $('loginNotice').textContent = notice || '';
  $('forgetLogin').disabled = !Boolean(s.email || s.hasPassword);
  renderSources();
  openSheet($('settings'), triggerEl);
}

function openShortcuts(triggerEl) {
  openSheet($('shortcuts'), triggerEl);
}

$('openSettings').addEventListener('click', () => openSettings(null, $('openSettings')));
$('topSettings').addEventListener('click', () => openSettings(null, $('topSettings')));
$('emptySettings').addEventListener('click', () => openSettings(null, $('emptySettings')));
$('closeSettings').addEventListener('click', () => $('settings').close());
$('doneSettings').addEventListener('click', () => $('settings').close());

$('openShortcuts').addEventListener('click', () => openShortcuts($('openShortcuts')));
$('footerShortcuts').addEventListener('click', () => openShortcuts($('footerShortcuts')));
$('closeShortcuts').addEventListener('click', () => $('shortcuts').close());
$('doneShortcuts').addEventListener('click', () => $('shortcuts').close());

$('pickExportDir').addEventListener('click', async () => {
  if (!api.pickExportDir) return;
  const picked = await api.pickExportDir();
  if (!picked) return;
  state.exportDir = picked;
  $('exportNote').textContent = picked;
  $('exportNote').title = picked;
  $('statusBarExportDir').textContent = `Saves to ${picked}`;
  $('statusBarExportDir').title = picked;
  toast('Export output folder updated.');
  await rescan();
});

$('copyExportPath').addEventListener('click', async () => {
  await api.copyText($('exportNote').textContent);
  toast('Export folder path copied.');
});

$('saveLogin').addEventListener('click', async () => {
  const email = $('stEmail').value.trim();
  const password = $('stPass').value;
  if (!email || !email.includes('@') || !email.includes('.')) {
    $('loginNotice').hidden = false;
    $('loginNotice').textContent = 'Enter a valid Streamable email address.';
    $('stEmail').focus();
    return;
  }
  if (!password && !state.hasSavedPassword) {
    $('loginNotice').hidden = false;
    $('loginNotice').textContent = 'Enter your Streamable password before saving.';
    $('stPass').focus();
    return;
  }
  try {
    await api.setSettings({ email, password });
    state.hasSavedPassword = true;
    state.streamableConfigured = true;
    updateShareCtaHierarchy();
    $('loginNotice').hidden = true;
    toast('Streamable login saved.');
    $('settings').close();
  } catch (err) {
    $('loginNotice').hidden = false;
    $('loginNotice').textContent = errorText(err);
  }
});

$('forgetLogin').addEventListener('click', async () => {
  await api.forgetLogin();
  state.hasSavedPassword = false;
  state.streamableConfigured = false;
  updateShareCtaHierarchy();
  toast('Streamable login cleared.');
  openSettings();
});

async function addFolder() {
  if (await api.addFolder()) await rescan();
}
$('addFolder').addEventListener('click', addFolder);
$('emptyAdd').addEventListener('click', addFolder);

/* ---------- toolbar, responsive quick filters & global keyboard shortcuts ---------- */

$('winMin').addEventListener('click', () => api.minimize());
$('winMax').addEventListener('click', () => api.toggleMaximize());
$('winClose').addEventListener('click', () => {
  flushPendingEdit();
  api.close();
});
window.addEventListener('beforeunload', flushPendingEdit);
$('titlebar').addEventListener('dblclick', (ev) => {
  if (ev.target.hasAttribute('data-tauri-drag-region')) api.toggleMaximize();
});

function setQuery(q) {
  state.query = q;
  state.gridLimit = GRID_PAGE_SIZE;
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

function setQuickFilter(filter) {
  state.quickFilter = filter;
  state.gridLimit = GRID_PAGE_SIZE;
  $('quickFilterSelect').value = filter;
  for (const b of $('quickFilters').querySelectorAll('.filter-pill')) {
    const active = b.dataset.filter === filter;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', String(active));
  }
  renderGrid();
}

for (const btn of $('quickFilters').querySelectorAll('.filter-pill')) {
  btn.addEventListener('click', () => setQuickFilter(btn.dataset.filter));
}
$('quickFilterSelect').addEventListener('change', (ev) => setQuickFilter(ev.target.value));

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
    setQuickFilter('all');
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
  const keyLower = ev.key.toLowerCase();

  if ((ev.ctrlKey || ev.metaKey) && keyLower === 'f') {
    if (!anyModalOpen) {
      ev.preventDefault();
      $('search').focus();
      $('search').select();
    }
    return;
  }
  if ((ev.ctrlKey || ev.metaKey) && keyLower === 'r') {
    if (!anyModalOpen) {
      ev.preventDefault();
      triggerRescanToast();
    }
    return;
  }
  if ((ev.ctrlKey || ev.metaKey) && keyLower === 's') {
    if (!anyModalOpen && !$('quickSaveEdit').disabled) {
      ev.preventDefault();
      saveEditedCopy();
    }
    return;
  }
  const isTextInput = Boolean(ev.target && typeof ev.target.matches === 'function' && ev.target.matches('input, textarea'));
  const isFormControl = Boolean(ev.target && typeof ev.target.matches === 'function' && ev.target.matches('input, select, textarea'));

  if ((ev.ctrlKey || ev.metaKey) && keyLower === 'z' && !isTextInput) {
    if (!anyModalOpen) {
      ev.preventDefault();
      if (ev.shiftKey) redoEdit();
      else undoEdit();
    }
    return;
  }
  if ((ev.ctrlKey || ev.metaKey) && keyLower === 'y' && !isTextInput) {
    if (!anyModalOpen) {
      ev.preventDefault();
      redoEdit();
    }
    return;
  }

  if (anyModalOpen) return;
  if (isFormControl) return;

  const k = ev.key;
  const kl = k.toLowerCase();
  const onCard = ev.target && ev.target.classList && ev.target.classList.contains('card');
  const onSplitter = ev.target && ev.target.classList && ev.target.classList.contains('splitter');
  const onSlider = ev.target && ev.target.getAttribute && ev.target.getAttribute('role') === 'slider';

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
    setTrim(0, state.playhead, true);
  } else if (kl === 'o') {
    setTrim(1, state.playhead, true);
  } else if (kl === 'r' && !ev.ctrlKey) {
    if (state.duration) {
      state.trim = [0, state.duration];
      renderTrim();
      persistEdit();
      pushHistory();
    }
  } else if (kl === 'm') {
    if (ev.shiftKey) setMoment(null);
    else toggleMomentAtPlayhead();
  } else if (kl === 'u') {
    $('btnMute').click();
  } else if (kl === 'j' || (k === 'ArrowLeft' && !onCard && !onSplitter && !onSlider)) {
    if (state.current) seekPlayhead(state.playhead - 5);
  } else if (kl === 'l' || (k === 'ArrowRight' && !onCard && !onSplitter && !onSlider)) {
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
    loadClipTimelineMedia(clip);
    renderStageClipHeader(clip);
    renderClipDetails(clip);
    layoutFrame();
  }
});

api.onLibraryChanged(() => rescan());

if (api.onDragDrop && api.importDroppedFiles) {
  api.onDragDrop(async (paths) => {
    if (!Array.isArray(paths) || paths.length === 0) return;
    try {
      const count = await api.importDroppedFiles(paths);
      if (count > 0) {
        await rescan();
        toast(`Added dropped clip location${count === 1 ? '' : 's'} to watched folders.`);
      }
    } catch (err) {
      toast(errorText(err));
    }
  });
}

api.getSettings()
  .then((s) => applySettingsSnapshot(s))
  .catch(() => {});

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
updateShareCtaHierarchy();
rescan();
