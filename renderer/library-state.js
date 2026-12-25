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

  clampPaneWidths(sidebar, inspector, viewportWidth, mode = 'studio', minCenter = 390) {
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
      const reduceInsp = Math.min(overflow, Math.max(0, insp - 280));
      insp -= reduceInsp;
      overflow -= reduceInsp;
      if (overflow > 0) {
        side = Math.max(176, side - overflow);
      }
    }
    return { sidebar: side, inspector: insp };
  },

  fmtTimecode(seconds, precise = false) {
    const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
    const totalWhole = precise ? Math.floor(safe) : Math.round(safe);
    const hours = Math.floor(totalWhole / 3600);
    const mins = Math.floor((totalWhole % 3600) / 60);
    const secs = String(totalWhole % 60).padStart(2, '0');
    const base = hours
      ? `${hours}:${String(mins).padStart(2, '0')}:${secs}`
      : `${precise ? String(mins).padStart(2, '0') : mins}:${secs}`;
    if (!precise) return base;
    const tenths = Math.min(9, Math.floor((safe - Math.floor(safe)) * 10 + 1e-6));
    return `${base}.${tenths}`;
  },

  stepFrameTime(currentTime, duration, fps, deltaFrames) {
    const dur = Math.max(0, Number.isFinite(duration) ? duration : 0);
    const rate = Number.isFinite(fps) && fps > 0 ? fps : 60;
    const next = (Number.isFinite(currentTime) ? currentTime : 0) + deltaFrames / rate;
    return Math.min(dur, Math.max(0, Number(next.toFixed(4))));
  },

  hasSavedEdit(clip) {
    if (!clip || !clip.edit) return false;
    return Boolean(clip.edit.trim || clip.edit.moment != null);
  },

  syntheticWaveform(seedText, count = 120, duration = 0, moments = []) {
    const n = Math.max(8, Math.min(400, Math.floor(count)));
    const str = String(seedText || 'clip');
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    const nextRand = () => {
      h ^= h << 13;
      h >>>= 0;
      h ^= h >>> 17;
      h ^= h << 5;
      h >>>= 0;
      return (h & 0xffff) / 0xffff;
    };
    const out = new Array(n);
    let prev = 0.28;
    for (let i = 0; i < n; i++) {
      const r = nextRand();
      const burst = nextRand() > 0.84 ? 0.34 * nextRand() : 0;
      prev = prev * 0.52 + (0.14 + r * 0.52 + burst) * 0.48;
      let amp = prev;
      if (duration > 0 && Array.isArray(moments) && moments.length) {
        const t = ((i + 0.5) / n) * duration;
        for (const m of moments) {
          const dist = Math.abs(t - (m.t || 0));
          if (dist < 1.8) {
            const boost = (1 - dist / 1.8) * Math.min(0.45, ((m.score || 3) / 6) * 0.42);
            amp = Math.max(amp, Math.min(0.98, amp + boost));
          }
        }
      }
      out[i] = Number(Math.min(0.98, Math.max(0.08, amp)).toFixed(3));
    }
    return out;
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
