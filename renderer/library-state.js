const LibraryState = {
  recoveryView(clips) {
    return clips.some((clip) => !clip.mine) ? 'all' : 'edits';
  },

  handleCardKeydown(event, card, onSelect, onOpen) {
    if (event.target !== card || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    const action = this.cardKeyAction(event);
    if (action === 'select') onSelect();
    if (action === 'open') onOpen();
  },

  cardKeyAction(event) {
    if (event.repeat || (event.key !== 'Enter' && event.key !== ' ')) return null;
    return event.ctrlKey || event.shiftKey ? 'select' : 'open';
  },

  clampSize(value, min, max, fallback) {
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, Math.round(num)));
  },

  clampPaneWidths(sidebar, inspector, viewportWidth, mode = 'studio', minCenter = 460) {
    let side = this.clampSize(sidebar, 184, 340, 228);
    let insp = this.clampSize(inspector, 296, 460, 344);
    const vw = Number(viewportWidth);
    if (!Number.isFinite(vw) || vw <= 0 || mode === 'browser') {
      return { sidebar: side, inspector: insp };
    }
    if (mode === 'theater') {
      const maxInsp = Math.max(280, Math.min(460, vw - minCenter - 5));
      return { sidebar: side, inspector: Math.min(insp, maxInsp) };
    }
    const maxCombined = Math.max(456, vw - minCenter - 10);
    if (side + insp > maxCombined) {
      let overflow = side + insp - maxCombined;
      const reduceInsp = Math.min(overflow, Math.max(0, insp - 296));
      insp -= reduceInsp;
      overflow -= reduceInsp;
      if (overflow > 0) {
        const reduceSide = Math.min(overflow, Math.max(0, side - 184));
        side -= reduceSide;
        overflow -= reduceSide;
      }
      if (overflow > 0) {
        const extraInsp = Math.min(overflow, Math.max(0, insp - 280));
        insp -= extraInsp;
        overflow -= extraInsp;
      }
      if (overflow > 0) {
        side = Math.max(176, side - overflow);
      }
    }
    return { sidebar: side, inspector: insp };
  },

  clampStageHeight(stageHeight, viewportHeight, mode = 'studio', chromeHeight = 80, minBin = 196) {
    const base = this.clampSize(stageHeight, 220, 680, 420);
    const vh = Number(viewportHeight);
    if (!Number.isFinite(vh) || vh <= 0 || mode !== 'studio') return base;
    const available = Math.max(220, vh - chromeHeight - minBin);
    return Math.min(base, available);
  },

  fmtTimecode(seconds, precise = false, compactMinutes = false) {
    const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
    const totalWhole = precise ? Math.floor(safe) : Math.round(safe);
    const hours = Math.floor(totalWhole / 3600);
    const mins = Math.floor((totalWhole % 3600) / 60);
    const secs = String(totalWhole % 60).padStart(2, '0');
    const base = hours
      ? `${hours}:${String(mins).padStart(2, '0')}:${secs}`
      : `${precise && !compactMinutes ? String(mins).padStart(2, '0') : mins}:${secs}`;
    if (!precise) return base;
    const tenths = Math.min(9, Math.floor((safe - Math.floor(safe)) * 10 + 1e-6));
    return `${base}.${tenths}`;
  },

  /**
   * Builds evenly spaced timeline ruler ticks with zero duplicate labels on short clips.
   */
  buildRulerTicks(duration) {
    const d = Number(duration);
    if (!Number.isFinite(d) || d <= 0) return [];
    const useTenths = d < 3;
    const steps = useTenths ? 4 : Math.max(2, Math.min(5, Math.round(d)));
    const marks = [];
    for (let i = 0; i <= steps; i++) {
      const pct = (i / steps) * 100;
      const t = (d * i) / steps;
      const label = useTenths ? this.fmtTimecode(t, true, true) : this.fmtTimecode(t, false);
      if (marks.length && marks[marks.length - 1].label === label) continue;
      marks.push({ pct, label });
    }
    return marks;
  },

  /**
   * Keeps the Share & Export dock summary compact (max 3 tokens + '+N' overflow)
   * so it never clips with a dangling separator at default inspector width.
   */
  formatExportSummary(parts, maxTokens = 3) {
    const clean = (Array.isArray(parts) ? parts : []).filter(Boolean);
    if (!clean.length) return { text: 'Whole clip', full: 'Whole clip' };
    const full = clean.join(' · ');
    if (clean.length <= maxTokens) return { text: full, full };
    const shown = clean.slice(0, Math.max(1, maxTokens - 1));
    const remaining = clean.length - shown.length;
    return { text: `${shown.join(' · ')} · +${remaining}`, full };
  },

  stepFrameTime(currentTime, duration, fps, deltaFrames) {
    const dur = Math.max(0, Number.isFinite(duration) ? duration : 0);
    const rate = Number.isFinite(fps) && fps > 0 ? fps : 60;
    const next = (Number.isFinite(currentTime) ? currentTime : 0) + deltaFrames / rate;
    return Math.min(dur, Math.max(0, Number(next.toFixed(4))));
  },

  hasSavedEdit(clip) {
    if (!clip || !clip.edit) return false;
    const e = clip.edit;
    return Boolean(
      e.trim ||
        e.moment != null ||
        (e.style && e.style !== 'none') ||
        (e.format && e.format !== 'original') ||
        (e.title && String(e.title).trim()) ||
        e.fades ||
        (e.music && e.music.path) ||
        (typeof e.gameVol === 'number' && Math.abs(e.gameVol - 1) > 0.005)
    );
  },

  /**
   * Resamples real FFmpeg-extracted PCM peak bins to the target timeline bar count.
   * Never fabricates audio bars when peaks are empty (silent clip or loading).
   */
  resamplePeaks(peaks, targetCount) {
    if (!Array.isArray(peaks) || peaks.length === 0) return [];
    const n = Math.max(8, Math.min(400, Math.floor(targetCount)));
    if (peaks.length === n) {
      return peaks.map((v) => Math.max(0.02, Math.min(1, Number(v) || 0.02)));
    }
    const out = new Array(n);
    const ratio = peaks.length / n;
    for (let i = 0; i < n; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(peaks.length, Math.max(start + 1, Math.ceil((i + 1) * ratio)));
      let peak = 0;
      for (let j = start; j < end; j++) {
        const v = Number(peaks[j]) || 0;
        if (v > peak) peak = v;
      }
      out[i] = Number(Math.max(0.02, Math.min(1, peak)).toFixed(3));
    }
    return out;
  },

  /**
   * Matches src-tauri/src/ffmpeg.rs::clean_title 1:1 so stage preview reflects
   * exact exported text and can warn when unsupported punctuation is typed.
   */
  sanitizeTitle(raw) {
    const input = String(raw || '');
    let kept = '';
    const stripped = [];
    for (const ch of input) {
      if (/^[\p{L}\p{N} \-_.!?#@&+]$/u.test(ch)) {
        kept += ch;
      } else if (!stripped.includes(ch)) {
        stripped.push(ch);
      }
    }
    const clean = kept.trim().slice(0, 60);
    return { clean, stripped };
  },

  /**
   * Mirrors ffmpeg.rs drawtext 0..3.1s intro title opacity curve:
   * 0.0-0.3s fade in, 0.3-2.6s hold, 2.6-3.1s fade out, >3.1s hidden.
   */
  titleOpacityAt(relSeconds) {
    const t = Number(relSeconds);
    if (!Number.isFinite(t) || t < 0 || t >= 3.1) return 0;
    if (t < 0.3) return Math.max(0, Math.min(1, t / 0.3));
    if (t < 2.6) return 1;
    return Math.max(0, Math.min(1, (3.1 - t) / 0.5));
  },

  /**
   * Mirrors ffmpeg.rs fade=t=in:st=0:d=0.35 and fade=t=out:st=dur-0.45:d=0.45.
   */
  fadeAlphaAt(relSeconds, selDuration, enabled) {
    if (!enabled || !Number.isFinite(selDuration) || selDuration <= 1.5) return 1;
    const t = Math.max(0, Math.min(selDuration, Number(relSeconds) || 0));
    let alpha = 1;
    if (t < 0.35) alpha = Math.min(alpha, t / 0.35);
    const rem = selDuration - t;
    if (rem < 0.45) alpha = Math.min(alpha, rem / 0.45);
    return Math.max(0, Math.min(1, alpha));
  },

  /**
   * Converts raw Whisper/loudness peak scores into a human-meaningful 1..100% strength scale.
   */
  formatHypeStrength(score, topScore = 6) {
    const s = Number(score) || 0;
    if (s <= 0) return { pct: 0, label: 'Low' };
    const ceiling = Math.max(6, Number(topScore) || 6);
    const pct = Math.max(12, Math.min(99, Math.round((s / ceiling) * 100)));
    const label = pct >= 78 ? 'Peak' : pct >= 52 ? 'Strong' : 'Notable';
    return { pct, label };
  },

  createHistory(limit = 50) {
    const undoStack = [];
    const redoStack = [];
    const clone = (snap) => JSON.parse(JSON.stringify(snap));
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    return {
      reset(initial) {
        undoStack.length = 0;
        redoStack.length = 0;
        if (initial) undoStack.push(clone(initial));
      },
      push(snap) {
        const next = clone(snap);
        if (undoStack.length && same(undoStack[undoStack.length - 1], next)) return false;
        undoStack.push(next);
        if (undoStack.length > limit) undoStack.shift();
        redoStack.length = 0;
        return true;
      },
      undo() {
        if (undoStack.length <= 1) return null;
        redoStack.push(undoStack.pop());
        return clone(undoStack[undoStack.length - 1]);
      },
      redo() {
        if (redoStack.length === 0) return null;
        const next = redoStack.pop();
        undoStack.push(next);
        return clone(next);
      },
      canUndo: () => undoStack.length > 1,
      canRedo: () => redoStack.length > 0,
    };
  },

  filterClips(clips, opts = {}) {
    const {
      view = 'all',
      game = null,
      quickFilter = 'all',
      query = '',
      sort = 'new',
    } = opts;
    const q = String(query || '').trim().toLowerCase();
    const inView = {
      all: (c) => !c.mine,
      edits: (c) => Boolean(c.mine),
      shared: (c) => Boolean(c.upload),
      game: (c) => !c.mine && c.game === game,
    }[view] || ((c) => !c.mine);

    const inQuick = {
      all: () => true,
      trimmed: (c) => this.hasSavedEdit(c),
      hype: (c) => Boolean(c.hype && c.hype > 0),
      fps60: (c) => Boolean(c.meta && c.meta.fps >= 60),
    }[quickFilter] || (() => true);

    const matchesQuery = (c) => {
      if (!q) return true;
      const codec = (c.meta && c.meta.codec) || '';
      const kind = c.kind || '';
      const source = c.source || '';
      return (
        String(c.name || '').toLowerCase().includes(q) ||
        String(c.game || '').toLowerCase().includes(q) ||
        String(source).toLowerCase().includes(q) ||
        String(kind).toLowerCase().includes(q) ||
        String(codec).toLowerCase().includes(q)
      );
    };

    const by = {
      new: (a, b) => (b.mtime || 0) - (a.mtime || 0),
      old: (a, b) => (a.mtime || 0) - (b.mtime || 0),
      big: (a, b) => (b.size || 0) - (a.size || 0),
      long: (a, b) => ((b.meta && b.meta.duration) || 0) - ((a.meta && a.meta.duration) || 0),
      name: (a, b) => String(a.name || '').localeCompare(String(b.name || '')),
    };

    return clips
      .filter((c) => inView(c) && inQuick(c) && matchesQuery(c))
      .slice()
      .sort(by[sort] || by.new);
  },
};

if (typeof module !== 'undefined') module.exports = LibraryState;
