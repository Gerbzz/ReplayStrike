'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const RENDERER_DIR = path.join(ROOT, 'renderer');
const CAPTURE_DIR = process.env.REPLAYSTRIKE_CAPTURE_DIR ? path.resolve(process.env.REPLAYSTRIKE_CAPTURE_DIR) : null;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.wav': 'audio/wav',
};

function findBrowser() {
  const candidates = [
    process.env.REPLAYSTRIKE_BROWSER,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('No Chromium/Edge binary found for headless E2E smoke test.');
}

function runFfmpeg(args, opts = {}) {
  return execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
    ...opts,
  });
}

function runFfprobe(file) {
  const raw = execFileSync(
    'ffprobe',
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  );
  const info = JSON.parse(raw);
  const streams = info.streams || [];
  const video = streams.find((s) => s.codec_type === 'video') || {};
  const audioTracks = streams.filter((s) => s.codec_type === 'audio').length;
  const rate = String(video.avg_frame_rate || '60/1').split('/');
  const fps = Number(rate[1]) > 0 ? Math.round(Number(rate[0]) / Number(rate[1])) : 60;
  return {
    duration: Number(info.format && info.format.duration) || 0,
    width: Number(video.width) || 1280,
    height: Number(video.height) || 720,
    fps,
    codec: String(video.codec_name || 'h264'),
    audioTracks,
  };
}

function extractRealWaveform(file, audioTracks, bins = 180) {
  if (!audioTracks) return { peaks: [], audioTracks: 0, silent: true };
  const pcm = runFfmpeg(['-i', file, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1']);
  const samples = Math.floor(pcm.length / 2);
  if (samples === 0) return { peaks: [], audioTracks, silent: true };
  const raw = new Array(bins).fill(0);
  let maxVal = 0;
  for (let b = 0; b < bins; b++) {
    const start = Math.floor((b * samples) / bins);
    const end = Math.min(samples, Math.max(start + 1, Math.floor(((b + 1) * samples) / bins)));
    let sumSq = 0;
    let peak = 0;
    let count = 0;
    for (let i = start; i < end; i++) {
      const s = pcm.readInt16LE(i * 2) / 32768;
      const a = Math.abs(s);
      if (a > peak) peak = a;
      sumSq += s * s;
      count++;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, count));
    const blended = 0.62 * rms + 0.38 * peak;
    if (blended > maxVal) maxVal = blended;
    raw[b] = blended;
  }
  if (maxVal < 0.0005) return { peaks: [], audioTracks, silent: true };
  const norm = Math.max(0.05, maxVal);
  const peaks = raw.map((v) => {
    const r = Math.max(0, Math.min(1, v / norm));
    return Number((r <= 0.002 ? 0.02 : 0.04 + 0.96 * Math.pow(r, 0.62)).toFixed(3));
  });
  return { peaks, audioTracks, silent: false };
}

function createSyntheticMedia(workDir) {
  const clipsDir = path.join(workDir, 'clips');
  const thumbsDir = path.join(workDir, 'thumbs');
  const exportsDir = path.join(workDir, 'exports');
  fs.mkdirSync(clipsDir, { recursive: true });
  fs.mkdirSync(thumbsDir, { recursive: true });
  fs.mkdirSync(exportsDir, { recursive: true });

  const specs = [
    {
      game: 'Counter-Strike 2',
      name: 'B-Site Retake — Clutch',
      duration: 10,
      fps: 60,
      silent: false,
      color: '0x111a2c',
      accent: '0xf97316',
      hype: 2,
      analysis: {
        lines: [
          { from: 1.5, to: 3.4, text: 'Two pushing B main, hold the crossfire.' },
          { from: 4.0, to: 6.2, text: 'No way! Lets go, one tap on site!' },
          { from: 7.0, to: 8.8, text: 'Clutch headshot, bomb is down!' },
        ],
        moments: [
          { t: 5.0, score: 5.4, reason: 'No way! Lets go, one tap on site!', spoken: true },
          { t: 7.6, score: 4.5, reason: 'Clutch headshot, bomb is down!', spoken: true },
        ],
      },
    },
    {
      game: 'Rocket League',
      name: 'Overtime Aerial Goal',
      duration: 8,
      fps: 60,
      silent: false,
      color: '0x142038',
      accent: '0x38bdf8',
      hype: 0,
      analysis: null,
    },
    {
      game: 'Valorant',
      name: 'Silent Aim Lab Vod',
      duration: 7,
      fps: 30,
      silent: true,
      color: '0x1d1629',
      accent: '0xf59e0b',
      hype: 0,
      analysis: null,
    },
    {
      game: 'Apex Legends',
      name: 'Final Circle 1v3',
      duration: 9,
      fps: 60,
      silent: false,
      color: '0x1d1b18',
      accent: '0x22c55e',
      hype: 1,
      analysis: {
        lines: [{ from: 3.0, to: 5.5, text: 'Insane Kraber shot, last squad wiped!' }],
        moments: [{ t: 4.2, score: 5.1, reason: 'Insane Kraber shot, last squad wiped!', spoken: true }],
      },
    },
  ];

  const clips = [];
  const baseMtime = Date.now() - 3600_000;

  specs.forEach((spec, idx) => {
    const gameDir = path.join(clipsDir, spec.game);
    fs.mkdirSync(gameDir, { recursive: true });
    const file = path.join(gameDir, `${spec.name}.mp4`);
    // Stylized synthetic arena frame (grid + horizon + pulsing crosshair) with real dynamic audio spikes
    const vFilter = [
      `color=c=${spec.color}:s=960x540:r=${spec.fps}:d=${spec.duration}`,
      `drawgrid=w=64:h=64:t=1:c=white@0.08`,
      `drawbox=x=0:y=360:w=iw:h=180:c=black@0.35:t=fill`,
      `drawbox=x=320:y=170:w=320:h=160:c=${spec.accent}@0.22:t=fill`,
      `drawbox=x=472:y=248:w=16:h=4:c=${spec.accent}:t=fill`,
      `drawbox=x=478:y=242:w=4:h=16:c=${spec.accent}:t=fill`,
      `drawbox=x=36:y=32:w=220:h=18:c=white@0.12:t=fill`,
    ].join(',');

    const args = ['-f', 'lavfi', '-i', vFilter];
    if (!spec.silent) {
      // Dynamic amplitude envelope with real quiet ambient bed + distinct loud bursts
      const audioExpr = `'0.10*sin(2*PI*220*t)+0.72*sin(2*PI*540*t)*between(mod(t,3.0),1.4,1.9)'`;
      args.push('-f', 'lavfi', '-i', `aevalsrc=${audioExpr}:s=48000:d=${spec.duration}`);
      args.push('-map', '0:v:0', '-map', '1:a:0', '-c:a', 'aac', '-b:a', '128k');
    } else {
      args.push('-an');
    }
    args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-y', file);
    runFfmpeg(args);

    const key = crypto.createHash('sha256').update(file).digest('hex').slice(0, 16);
    const thumb = path.join(thumbsDir, `${key}.jpg`);
    runFfmpeg(['-ss', '1.5', '-i', file, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', '-y', thumb]);

    const strip = path.join(thumbsDir, `${key}-strip.jpg`);
    const fps = (8 / Math.max(1, spec.duration)).toFixed(4);
    runFfmpeg([
      '-i', file,
      '-frames:v', '1',
      '-vf', `fps=${fps},scale=160:90:force_original_aspect_ratio=increase,crop=160:90,tile=8x1`,
      '-q:v', '5',
      '-y', strip,
    ]);

    const meta = runFfprobe(file);
    const waveform = extractRealWaveform(file, meta.audioTracks, 180);
    const stat = fs.statSync(file);

    clips.push({
      path: file,
      name: spec.name,
      size: stat.size,
      mtime: baseMtime + (specs.length - idx) * 600_000,
      key,
      source: 'NVIDIA',
      game: spec.game,
      meta,
      thumbPath: thumb,
      stripPath: strip,
      waveform,
      analysis: spec.analysis,
      upload: idx === 1 ? { url: 'https://streamable.com/demo42', at: baseMtime } : null,
      edit: null,
      mine: false,
      kind: null,
      hype: spec.hype || null,
    });
  });

  // Real background music WAV track for live stage mix preview
  const musicPath = path.join(workDir, 'synth-bed.wav');
  runFfmpeg([
    '-f', 'lavfi',
    '-i', 'aevalsrc=0.25*sin(2*PI*330*t)+0.15*sin(2*PI*495*t):s=44100:d=6',
    '-y', musicPath,
  ]);

  return { clipsDir, thumbsDir, exportsDir, clips, musicPath };
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.events = new Map();
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else resolve(msg.result);
      } else if (msg.method) {
        const handlers = this.events.get(msg.method) || [];
        for (const fn of handlers) fn(msg.params);
      }
    });
  }

  on(method, fn) {
    if (!this.events.has(method)) this.events.set(method, []);
    this.events.get(method).push(fn);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      const detail = res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'JS error';
      throw new Error(`Page evaluation failed: ${detail}`);
    }
    return res.result ? res.result.value : undefined;
  }

  async setViewport(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
  }

  async screenshot(outFile) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, Buffer.from(data, 'base64'));
  }

  close() {
    if (this.ws) this.ws.close();
  }
}

async function waitUntil(fn, timeoutMs = 10000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

test('ReplayStrike full interactive E2E smoke suite (real FFmpeg + real Chromium/Edge)', { timeout: 120_000 }, async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'replaystrike-e2e-'));
  const media = createSyntheticMedia(workDir);
  const browserBin = findBrowser();

  // In-memory state mirroring Rust AppState, backed by REAL FFmpeg exports
  const editsStore = new Map();
  const activeChildren = new Map();
  let streamableEmail = '';
  let streamablePassword = '';
  let exportDir = media.exportsDir;

  const sources = [
    { label: 'NVIDIA', path: 'C:\\Users\\Player\\Videos\\NVIDIA', kind: 'auto', exists: true, count: media.clips.length },
    { label: 'Xbox Game Bar', path: 'C:\\Users\\Player\\Videos\\Captures', kind: 'auto', exists: false, count: 0 },
    { label: 'AMD ReLive', path: 'C:\\Users\\Player\\Videos\\Radeon ReLive', kind: 'auto', exists: false, count: 0 },
    { label: 'Medal', path: 'C:\\Users\\Player\\Videos\\Medal', kind: 'auto', exists: false, count: 0 },
  ];

  // Serve renderer + real synthetic media + real FFmpeg bridge endpoints
  const fileIndex = new Map();
  const registerFile = (absPath) => {
    const id = crypto.createHash('sha1').update(absPath).digest('hex').slice(0, 12);
    fileIndex.set(id, absPath);
    return `/media/${id}${path.extname(absPath)}`;
  };
  for (const c of media.clips) {
    c.mediaUrl = registerFile(c.path);
    c.thumbUrl = registerFile(c.thumbPath);
    c.stripUrl = registerFile(c.stripPath);
  }
  const musicUrl = registerFile(media.musicPath);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');

    if (url.pathname.startsWith('/media/')) {
      const id = path.basename(url.pathname, path.extname(url.pathname));
      const target = fileIndex.get(id);
      if (!target || !fs.existsSync(target)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const stat = fs.statSync(target);
      const mime = MIME[path.extname(target).toLowerCase()] || 'application/octet-stream';
      const range = req.headers.range;
      if (range) {
        const m = range.match(/bytes=(\d+)-(\d*)/);
        const start = m ? Number(m[1]) : 0;
        const end = m && m[2] ? Math.min(stat.size - 1, Number(m[2])) : stat.size - 1;
        res.writeHead(206, {
          'Content-Type': mime,
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Content-Length': end - start + 1,
        });
        fs.createReadStream(target, { start, end }).pipe(res);
      } else {
        res.writeHead(200, { 'Content-Type': mime, 'Content-Length': stat.size, 'Accept-Ranges': 'bytes' });
        fs.createReadStream(target).pipe(res);
      }
      return;
    }

    if (url.pathname === '/api/rpc' && req.method === 'POST') {
      const chunks = [];
      for await (const ch of req) chunks.push(ch);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const sendJson = (obj, code = 200) => {
        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      try {
        const { cmd, args } = body;
        if (cmd === 'scan') {
          const clipsOut = media.clips.map((c) => ({
            path: c.path,
            name: c.name,
            size: c.size,
            mtime: c.mtime,
            key: c.key,
            source: c.source,
            game: c.game,
            meta: c.meta,
            thumb: c.thumbUrl,
            upload: c.upload,
            edit: editsStore.get(c.path.toLowerCase()) || null,
            mine: c.mine,
            kind: c.kind,
            hype: c.hype,
          }));
          return sendJson({ ok: true, data: { sources, clips: clipsOut } });
        }
        if (cmd === 'getWaveform') {
          const c = media.clips.find((x) => x.path === args.file);
          return sendJson({ ok: true, data: c ? c.waveform : { peaks: [], audioTracks: 0, silent: true } });
        }
        if (cmd === 'getFilmstrip') {
          const c = media.clips.find((x) => x.path === args.file);
          return sendJson({ ok: true, data: c ? c.stripUrl : null });
        }
        if (cmd === 'getSettings') {
          return sendJson({
            ok: true,
            data: {
              email: streamableEmail,
              hasPassword: Boolean(streamablePassword),
              canSavePassword: true,
              exportDir: 'C:\\Users\\Player\\Videos\\ReplayStrike',
              limitMB: 250,
              limitSeconds: 600,
              reelSeconds: 15,
            },
          });
        }
        if (cmd === 'setSettings') {
          const em = String(args.email || '').trim();
          const pw = String(args.password || '');
          if (!em || !em.includes('@') || !em.includes('.')) {
            return sendJson({ ok: false, error: 'Enter a valid Streamable email address.' });
          }
          if (!pw && !streamablePassword) {
            return sendJson({ ok: false, error: 'Enter your Streamable password before saving.' });
          }
          streamableEmail = em;
          if (pw) streamablePassword = pw;
          return sendJson({ ok: true, data: true });
        }
        if (cmd === 'forgetLogin') {
          streamableEmail = '';
          streamablePassword = '';
          return sendJson({ ok: true, data: true });
        }
        if (cmd === 'saveEdit') {
          const id = String(args.edit.file || '').toLowerCase();
          const e = args.edit;
          const hasAny =
            Boolean(e.trim) ||
            e.moment != null ||
            (e.style && e.style !== 'none') ||
            (e.format && e.format !== 'original') ||
            Boolean(e.title && e.title.trim()) ||
            Boolean(e.fades) ||
            Boolean(e.music && e.music.path) ||
            (typeof e.gameVol === 'number' && Math.abs(e.gameVol - 1) > 0.005);
          if (hasAny) editsStore.set(id, { ...e });
          else editsStore.delete(id);
          return sendJson({ ok: true, data: true });
        }
        if (cmd === 'pickMusic') {
          return sendJson({ ok: true, data: { path: media.musicPath, name: 'synth-bed.wav' } });
        }
        if (cmd === 'hypeStatus') {
          return sendJson({ ok: true, data: { engine: true, model: true, modelMB: 141 } });
        }
        if (cmd === 'getAnalysis') {
          const c = media.clips.find((x) => x.path === args.file);
          return sendJson({ ok: true, data: c ? c.analysis : null });
        }
        if (cmd === 'analyze') {
          const c = media.clips.find((x) => x.path === args.job.file);
          const result = (c && c.analysis) || {
            lines: [{ from: 2.0, to: 4.5, text: 'Nice shot! Lets go!' }],
            moments: [{ t: 3.1, score: 4.9, reason: 'Nice shot! Lets go!', spoken: true }],
          };
          if (c) {
            c.analysis = result;
            c.hype = result.moments.length;
          }
          return sendJson({ ok: true, data: result });
        }
        if (cmd === 'cancelJob') {
          const job = activeChildren.get(args.jobId);
          if (job) {
            job.cancelled = true;
            if (job.child) job.child.kill('SIGKILL');
            return sendJson({ ok: true, data: true });
          }
          return sendJson({ ok: true, data: false });
        }
        if (cmd === 'exportClip') {
          const job = args.job;
          const outName = `export-${Date.now()}-${job.targetMB ? `${job.targetMB}MB` : 'edit'}.mp4`;
          const outPath = path.join(exportDir, outName);
          const dur = Math.max(0.5, (job.end || 4) - (job.start || 0));
          const record = { cancelled: false, child: null };
          activeChildren.set(job.jobId, record);

          // If this is a deliberate slow-test job, add a slight filter delay so cancel can be exercised deterministically
          const ffArgs = [
            '-hide_banner', '-loglevel', 'error',
            '-ss', String(job.start || 0),
            '-t', String(dur.toFixed(2)),
            '-i', job.file,
            '-c:v', 'libx264', '-preset', job.targetMB === 500 ? 'slow' : 'ultrafast',
            '-pix_fmt', 'yuv420p',
            '-c:a', 'aac', '-b:a', '128k',
            '-movflags', '+faststart', '-y', outPath,
          ];
          await new Promise((resolve, reject) => {
            const child = spawn('ffmpeg', ffArgs, { stdio: 'ignore' });
            record.child = child;
            child.on('exit', (code) => {
              activeChildren.delete(job.jobId);
              if (record.cancelled) {
                if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
                return reject(new Error('CANCELLED'));
              }
              if (code === 0) resolve();
              else reject(new Error(`ffmpeg exited ${code}`));
            });
          });

          const outMeta = runFfprobe(outPath);
          const outStat = fs.statSync(outPath);
          const key = crypto.createHash('sha256').update(outPath).digest('hex').slice(0, 16);
          const thumb = path.join(media.thumbsDir, `${key}.jpg`);
          runFfmpeg(['-ss', '0.5', '-i', outPath, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', '-y', thumb]);
          const exportedClip = {
            path: outPath,
            name: path.basename(outPath, '.mp4'),
            size: outStat.size,
            mtime: Date.now(),
            key,
            source: 'Exports',
            game: 'Counter-Strike 2',
            meta: outMeta,
            thumbPath: thumb,
            stripPath: thumb,
            mediaUrl: registerFile(outPath),
            thumbUrl: registerFile(thumb),
            stripUrl: registerFile(thumb),
            waveform: extractRealWaveform(outPath, outMeta.audioTracks, 120),
            analysis: null,
            upload: null,
            edit: null,
            mine: true,
            kind: job.targetMB ? `Discord ${job.targetMB} MB` : 'Edit',
            hype: null,
          };
          media.clips.unshift(exportedClip);
          return sendJson({ ok: true, data: { path: outPath, size: outStat.size, reencoded: true, duration: outMeta.duration } });
        }
        if (cmd === 'makeReel') {
          const job = args.job;
          const outPath = path.join(exportDir, `Highlight Reel ${Date.now()}.mp4`);
          const stamp = Date.now();
          const listName = `reel-${stamp}.txt`;
          const segNames = [];
          for (let i = 0; i < job.files.length; i++) {
            const segName = `seg-${stamp}-${i}.mp4`;
            runFfmpeg([
              '-ss', '0', '-t', '2.0', '-i', job.files[i],
              '-f', 'lavfi', '-t', '2.0', '-i', 'anullsrc=r=48000:cl=stereo',
              '-vf', 'scale=960:540,fps=60',
              '-map', '0:v:0', '-map', '1:a:0',
              '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
              '-c:a', 'aac', '-shortest', '-y', path.join(workDir, segName),
            ]);
            segNames.push(segName);
          }
          fs.writeFileSync(path.join(workDir, listName), segNames.map((n) => `file '${n}'`).join('\n'));
          runFfmpeg(['-f', 'concat', '-safe', '0', '-i', listName, '-c', 'copy', '-movflags', '+faststart', '-y', outPath], { cwd: workDir });
          const outMeta = runFfprobe(outPath);
          const outStat = fs.statSync(outPath);
          const key = crypto.createHash('sha256').update(outPath).digest('hex').slice(0, 16);
          const thumb = path.join(media.thumbsDir, `${key}.jpg`);
          runFfmpeg(['-ss', '0.5', '-i', outPath, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', '-y', thumb]);
          media.clips.unshift({
            path: outPath,
            name: path.basename(outPath, '.mp4'),
            size: outStat.size,
            mtime: Date.now(),
            key,
            source: 'Exports',
            game: 'My edits',
            meta: outMeta,
            thumbPath: thumb,
            stripPath: thumb,
            mediaUrl: registerFile(outPath),
            thumbUrl: registerFile(thumb),
            stripUrl: registerFile(thumb),
            waveform: { peaks: [], audioTracks: 1, silent: true },
            analysis: null,
            upload: null,
            edit: null,
            mine: true,
            kind: 'Reel',
            hype: null,
          });
          return sendJson({ ok: true, data: { path: outPath, size: outStat.size, reencoded: true, duration: outMeta.duration } });
        }
        if (cmd === 'mediaUrl') {
          const found = media.clips.find((c) => c.path === args.file);
          if (found) return sendJson({ ok: true, data: found.mediaUrl });
          if (args.file === media.musicPath) return sendJson({ ok: true, data: musicUrl });
          return sendJson({ ok: true, data: '' });
        }
        return sendJson({ ok: true, data: true });
      } catch (err) {
        return sendJson({ ok: false, error: String(err.message || err) });
      }
    }

    // Serve renderer static assets; inject real-FFmpeg RPC bridge into index.html
    let rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
    const full = path.join(RENDERER_DIR, rel);
    if (!full.startsWith(RENDERER_DIR) || !fs.existsSync(full)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    if (rel === 'index.html') {
      const rawHtml = fs.readFileSync(full, 'utf8');
      const mediaMap = Object.fromEntries(media.clips.map((c) => [c.path, c.mediaUrl]));
      mediaMap[media.musicPath] = musicUrl;
      const injectedBridge = `<script>
        (() => {
          const mediaMap = ${JSON.stringify(mediaMap)};
          const rpc = async (cmd, args = {}) => {
            const r = await fetch('/api/rpc', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ cmd, args }),
            });
            const j = await r.json();
            if (!j.ok) throw new Error(j.error || 'RPC error');
            return j.data;
          };
          const listeners = { clip: [], lib: [], prog: [], drop: [] };
          window.__e2eEmitProgress = (p) => listeners.prog.forEach((fn) => fn(p));
          window.replaystrike = {
            fileUrl: (file) => mediaMap[file] || '',
            scan: async () => {
              const res = await rpc('scan');
              for (const c of res.clips) {
                if (!mediaMap[c.path]) {
                  mediaMap[c.path] = await rpc('mediaUrl', { file: c.path });
                }
              }
              return res;
            },
            getWaveform: (file) => rpc('getWaveform', { file }),
            getFilmstrip: (file) => rpc('getFilmstrip', { file }),
            addFolder: () => rpc('addFolder'),
            removeFolder: (folder) => rpc('removeFolder', { folder }),
            importDroppedFiles: (paths) => rpc('importDroppedFiles', { paths }),
            pickExportDir: () => Promise.resolve(null),
            pickMusic: () => rpc('pickMusic'),
            getSettings: () => rpc('getSettings'),
            setSettings: (s) => rpc('setSettings', s),
            forgetLogin: () => rpc('forgetLogin'),
            saveEdit: (edit) => rpc('saveEdit', { edit }),
            cancelJob: (jobId) => rpc('cancelJob', { jobId }),
            reveal: () => Promise.resolve(),
            copyFile: () => Promise.resolve(),
            trash: () => Promise.resolve(true),
            copyText: (text) => { window.__lastCopiedText = text; return Promise.resolve(); },
            openLink: () => Promise.resolve(true),
            confirm: () => Promise.resolve(false),
            exportClip: (job) => rpc('exportClip', { job }),
            uploadStreamable: () => Promise.reject(new Error('NEEDS_LOGIN')),
            uploadYouTube: () => Promise.resolve({ path: '' }),
            makeReel: (job) => rpc('makeReel', { job }),
            hypeStatus: () => rpc('hypeStatus'),
            getAnalysis: (file) => rpc('getAnalysis', { file }),
            analyze: (job) => rpc('analyze', { job }),
            makeMontage: (job) => rpc('makeReel', { job }),
            minimize: () => Promise.resolve(),
            toggleMaximize: () => Promise.resolve(),
            close: () => Promise.resolve(),
            onClipUpdate: (fn) => listeners.clip.push(fn),
            onLibraryChanged: (fn) => listeners.lib.push(fn),
            onJobProgress: (fn) => listeners.prog.push(fn),
            onDragDrop: (fn) => listeners.drop.push(fn),
          };
        })();
      </script>`;
      const outHtml = rawHtml.replace('<script src="bridge.js"></script>', `${injectedBridge}\n  <script src="bridge.js"></script>`);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(outHtml);
      return;
    }

    const mime = MIME[path.extname(full).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': mime });
    fs.createReadStream(full).pipe(res);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}/`;

  const userDataDir = path.join(workDir, 'browser-profile');
  const browser = spawn(
    browserBin,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--autoplay-policy=no-user-gesture-required',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      '--window-size=1400,880',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let wsEndpoint = null;
  let browserErr = '';
  browser.stderr.on('data', (d) => {
    const text = d.toString('utf8');
    browserErr += text;
    const m = text.match(/DevTools listening on (ws:\/\/[^\s]+)/);
    if (m) wsEndpoint = m[1];
  });

  const cdpCleanup = async () => {
    await new Promise((resolve) => {
      if (browser.exitCode !== null) return resolve();
      browser.once('exit', resolve);
      browser.kill('SIGKILL');
      setTimeout(resolve, 1500);
    });
    server.close();
    try {
      fs.rmSync(workDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 120 });
    } catch {
      // Ignore transient Windows browser profile lock during teardown
    }
  };

  try {
    await waitUntil(() => wsEndpoint, 15000, 'DevTools websocket endpoint');
    const debugPort = new URL(wsEndpoint).port;
    const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
    const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
    assert.ok(pageTarget && pageTarget.webSocketDebuggerUrl, 'No page target found in headless browser');

    const cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.setViewport(1400, 880);

    const consoleErrors = [];
    const pageErrors = [];
    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') {
        consoleErrors.push((p.args || []).map((a) => a.value || a.description || '').join(' '));
      }
    });
    cdp.on('Runtime.exceptionThrown', (p) => {
      pageErrors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'Uncaught exception');
    });

    await cdp.send('Page.navigate', { url: baseUrl });

    // 1. Clean boot + Real FFmpeg hydration + Real PCM waveform verification
    await waitUntil(
      () => cdp.eval(`document.querySelectorAll('#grid .card').length === 4 && document.getElementById('waveformMeta').textContent.includes('Real PCM')`),
      12000,
      '4 synthetic clips + real PCM waveform hydration'
    );

    const bootState = await cdp.eval(`(() => {
      const ctx = document.getElementById('trimCanvas').getContext('2d');
      const img = ctx.getImageData(0, 0, document.getElementById('trimCanvas').width, document.getElementById('trimCanvas').height).data;
      let orangePixels = 0;
      for (let i = 0; i < img.length; i += 4) {
        if (img[i] > 190 && img[i + 1] > 80 && img[i + 2] < 60) orangePixels++;
      }
      const apexBtn = [...document.querySelectorAll('#games .game')].find(b => b.textContent.includes('Apex Legends'));
      const apexLh = apexBtn ? parseFloat(getComputedStyle(apexBtn).lineHeight) / parseFloat(getComputedStyle(apexBtn).fontSize) : 0;
      const inspScroll = document.querySelector('.insp-scroll');
      const inspOverflow = inspScroll ? inspScroll.scrollWidth - inspScroll.clientWidth : 0;
      const leftRect = document.querySelector('.transport-left').getBoundingClientRect();
      const centerRect = document.querySelector('.transport-center').getBoundingClientRect();
      const rightRect = document.querySelector('.transport-right').getBoundingClientRect();
      const transportOverlap = leftRect.right > centerRect.left + 1 || centerRect.right > rightRect.left + 1;
      return {
        cards: document.querySelectorAll('#grid .card').length,
        waveMeta: document.getElementById('waveformMeta').textContent,
        orangePixels,
        apexLh,
        inspOverflow,
        transportOverlap,
        colorScheme: getComputedStyle(document.documentElement).colorScheme,
        discordPrimary: document.getElementById('discord').classList.contains('primary'),
        streamablePrimary: document.getElementById('upStreamable').classList.contains('primary'),
        h1Size: parseFloat(getComputedStyle(document.getElementById('heading')).fontSize),
        bodySize: parseFloat(getComputedStyle(document.body).fontSize),
      };
    })()`);

    assert.equal(bootState.cards, 4);
    assert.ok(bootState.orangePixels > 40, `Expected real PCM orange waveform bars, got ${bootState.orangePixels} px`);
    assert.ok(bootState.apexLh >= 1.35, `Apex Legends line-height ratio ${bootState.apexLh.toFixed(2)} must be >= 1.35`);
    assert.ok(bootState.inspOverflow <= 1, `Inspector must have zero horizontal overflow (got ${bootState.inspOverflow}px)`);
    assert.equal(bootState.transportOverlap, false, 'Transport bar groups must never overlap at 1400x880');
    assert.equal(bootState.colorScheme, 'dark');
    assert.equal(bootState.discordPrimary, true, 'Copy for Discord must be primary CTA when Streamable unconfigured');
    assert.equal(bootState.streamablePrimary, false);
    assert.ok(bootState.h1Size >= 17, `h1 font size (${bootState.h1Size}px) should establish clear scale over body (${bootState.bodySize}px)`);

    // 2. Verify silent clip renders ZERO fake orange waveform bars
    await cdp.eval(`(() => {
      const silentCard = [...document.querySelectorAll('#grid .card')].find(c => c.textContent.includes('Silent Aim Lab Vod'));
      silentCard.click();
    })()`);
    await waitUntil(
      () => cdp.eval(`document.getElementById('waveformMeta').textContent === 'No audio track'`),
      6000,
      'silent clip waveform state'
    );
    const silentOrangePx = await cdp.eval(`(() => {
      const c = document.getElementById('trimCanvas');
      const img = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < img.length; i += 4) {
        if (img[i] > 190 && img[i + 1] > 80 && img[i + 2] < 60) n++;
      }
      return n;
    })()`);
    assert.equal(silentOrangePx, 0, 'Silent clips must render ZERO fake orange waveform bars');

    // Return to Clip 1 for full editing, live previews, persistence & undo/redo
    await cdp.eval(`(() => {
      const c1 = [...document.querySelectorAll('#grid .card')].find(c => c.textContent.includes('B-Site Retake'));
      c1.click();
    })()`);
    await waitUntil(
      () => cdp.eval(`document.getElementById('clipTitle').textContent.includes('B-Site Retake') && document.getElementById('waveformMeta').textContent === 'Real PCM · 1 track'`),
      6000,
      'clip 1 restored with consistent cached Real PCM track label'
    );

    // 3. Full FX editing + Live previews (9:16 Blur fit, Smooth Fades, 0-3.1s Title + Sanitization, Synced Music, Slow-mo toggle)
    await cdp.eval(`(async () => {
      // Set trim 1.0s..8.0s and slow-mo at 4.5s
      seekPlayhead(1.0);
      document.getElementById('setStart').click();
      seekPlayhead(8.0);
      document.getElementById('setEnd').click();
      seekPlayhead(4.5);
      document.getElementById('fxMomentQuick').click();
      // Pick Cinematic + 9:16 Blur fit
      document.querySelector('#styleChips [data-value="cinematic"]').click();
      document.querySelector('#formatChips [data-value="vertical-fit"]').click();
      // Enable fades and type intro title with unsupported chars
      const fades = document.getElementById('fxFades');
      fades.checked = true;
      fades.dispatchEvent(new Event('change'));
      const titleInput = document.getElementById('fxTitle');
      titleInput.value = "OVERDRIVE: it's (1v3)";
      titleInput.dispatchEvent(new Event('input'));
      titleInput.dispatchEvent(new Event('change'));
      // Pick background music track
      document.getElementById('fxMusic').click();
    })()`);
    await waitUntil(
      () => cdp.eval(`!document.getElementById('musicPreviewBadge').hidden && document.getElementById('musicAudio').src.includes('/media/')`),
      6000,
      'live music preview wired'
    );

    // Verify 9:16 Blur fit + Sanitization + 0..3.1s title window + live fade curtain
    const previewChecks = await cdp.eval(`(() => {
      const blur = document.getElementById('blurBackdrop');
      const blurRect = blur.getBoundingClientRect();
      const titleSanitized = document.getElementById('titlePreview').textContent;
      const titleWarn = document.getElementById('titleHint').textContent;

      // Scrub to trim start (1.0s -> rel 0.0s): fade curtain should darken frame!
      seekPlayhead(1.0);
      const fadeAtStart = parseFloat(document.getElementById('fadeCurtain').style.opacity || '0');

      // Scrub to 2.0s (rel 1.0s): fade is clear (0), title is fully visible (1)
      seekPlayhead(2.0);
      const fadeAtMid = parseFloat(document.getElementById('fadeCurtain').style.opacity || '0');
      const titleAt1s = parseFloat(document.getElementById('titlePreview').style.opacity || '0');

      // Expire active typing hold & scrub to 5.5s (rel 4.5s > 3.1s): title must fade out to 0!
      titleEditingUntil = 0;
      seekPlayhead(5.5);
      const titleAt45s = parseFloat(document.getElementById('titlePreview').style.opacity || '0');

      return {
        blurVisible: !blur.hidden && blurRect.width > 40 && blurRect.height > 80,
        videoScaled: document.getElementById('video').style.transform.includes('scale('),
        titleSanitized,
        titleWarnHasUnsupported: titleWarn.includes('Unsupported characters'),
        fadeAtStart,
        fadeAtMid,
        titleAt1s,
        titleAt45s,
        slowBarVisible: !document.getElementById('slowActiveBar').hidden,
        slowNotTruncated: document.getElementById('slowActiveText').scrollWidth <= document.getElementById('slowActiveText').clientWidth + 1,
        exportSummaryNotTruncated: document.getElementById('exportSummaryTag').scrollWidth <= document.getElementById('exportSummaryTag').clientWidth + 1,
        musicSrc: document.getElementById('musicAudio').src,
      };
    })()`);

    assert.equal(previewChecks.blurVisible, true, '9:16 Blur fit must render live blurred vertical canvas');
    assert.equal(previewChecks.videoScaled, true, '9:16 Blur fit must scale 16:9 video inside 9:16 frame');
    assert.equal(previewChecks.titleSanitized, 'OVERDRIVE its 1v3');
    assert.equal(previewChecks.titleWarnHasUnsupported, true);
    assert.ok(previewChecks.fadeAtStart > 0.85, `Expected fade curtain at trim start > 0.85, got ${previewChecks.fadeAtStart}`);
    assert.equal(previewChecks.fadeAtMid, 0);
    assert.equal(previewChecks.titleAt1s, 1);
    assert.equal(previewChecks.titleAt45s, 0, 'Intro title must fade out after 3.1s from trim In');
    assert.equal(previewChecks.slowBarVisible, true);
    assert.equal(previewChecks.slowNotTruncated, true, 'Slow-mo active bar text must not truncate at 1400x880');
    assert.equal(previewChecks.exportSummaryNotTruncated, true, 'Share & export summary tag must not truncate at 1400x880');
    assert.ok(previewChecks.musicSrc.includes('/media/'));

    // Capture flagship Studio screenshot (with original framing + clean intro title visible at 2.0s!)
    if (CAPTURE_DIR) {
      await cdp.eval(`(() => {
        document.querySelector('#formatChips [data-value="original"]').click();
        const titleInput = document.getElementById('fxTitle');
        titleInput.value = 'OVERDRIVE CLUTCH';
        titleInput.dispatchEvent(new Event('input'));
        seekPlayhead(2.2);
      })()`);
      await new Promise((r) => setTimeout(r, 150));
      await cdp.screenshot(path.join(CAPTURE_DIR, 'replaystrike-studio.png'));

      // Switch to 9:16 Blur fit in Theater mode for Framing capture
      await cdp.eval(`(() => {
        document.querySelector('#formatChips [data-value="vertical-fit"]').click();
        setWorkspaceMode('theater');
        seekPlayhead(4.5);
      })()`);
      await new Promise((r) => setTimeout(r, 150));
      await cdp.screenshot(path.join(CAPTURE_DIR, 'replaystrike-framing.png'));

      // Return to Studio + restore vertical-fit state for persistence check
      await cdp.eval(`(() => {
        setWorkspaceMode('studio');
      })()`);
    }

    // 4. Verify Per-Clip FX Persistence across clip switches + Ctrl+Z / Ctrl+Y Undo/Redo
    await cdp.eval(`(() => {
      document.querySelector('#formatChips [data-value="vertical-fit"]').click();
      document.querySelector('#styleChips [data-value="cinematic"]').click();
      const c2 = [...document.querySelectorAll('#grid .card')].find(c => c.textContent.includes('Overtime Aerial'));
      c2.click();
    })()`);
    await waitUntil(() => cdp.eval(`document.getElementById('clipTitle').textContent.includes('Overtime Aerial')`), 5000, 'switch to clip 2');

    await cdp.eval(`(() => {
      const c1 = [...document.querySelectorAll('#grid .card')].find(c => c.textContent.includes('B-Site Retake'));
      c1.click();
    })()`);
    await waitUntil(() => cdp.eval(`document.getElementById('clipTitle').textContent.includes('B-Site Retake')`), 5000, 'switch back to clip 1');

    const persisted = await cdp.eval(`(() => ({
      style: state.fx.style,
      format: state.fx.format,
      fades: state.fx.fades,
      hasMusic: Boolean(state.fx.music && state.fx.music.path),
      moment: state.fx.moment,
      canUndo: !document.getElementById('btnUndo').disabled,
    }))()`);
    assert.equal(persisted.style, 'cinematic', 'Style must persist across clip switch');
    assert.equal(persisted.format, 'vertical-fit', 'Aspect framing must persist across clip switch');
    assert.equal(persisted.fades, true, 'Fades checkbox must persist across clip switch');
    assert.equal(persisted.hasMusic, true, 'Music track must persist across clip switch');
    assert.ok(persisted.moment != null, 'Slow-mo peak must persist across clip switch');
    assert.equal(persisted.canUndo, true, 'Undo button must be enabled after edits');

    // Exercise Ctrl+Z Undo & Ctrl+Y Redo
    const undoRedo = await cdp.eval(`(() => {
      document.querySelector('#styleChips [data-value="noir"]').click();
      const beforeUndo = state.fx.style;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
      const afterUndo = state.fx.style;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true }));
      const afterRedo = state.fx.style;
      // Restore cinematic
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
      return { beforeUndo, afterUndo, afterRedo };
    })()`);
    assert.equal(undoRedo.beforeUndo, 'noir');
    assert.equal(undoRedo.afterUndo, 'cinematic');
    assert.equal(undoRedo.afterRedo, 'noir');

    // 5. Real FFmpeg Export (Save edited copy & Copy for Discord) + Job Cancellation
    await cdp.eval(`document.getElementById('quickSaveEdit').click()`);
    await waitUntil(
      () => cdp.eval(`document.getElementById('status').classList.contains('done') && document.getElementById('statusText').textContent.includes('Saved')`),
      20000,
      'real FFmpeg Save edited copy'
    );
    const exportFiles = fs.readdirSync(media.exportsDir).filter((f) => f.endsWith('.mp4'));
    assert.ok(exportFiles.length >= 1, 'Expected real exported MP4 in exportsDir');
    assert.ok(fs.statSync(path.join(media.exportsDir, exportFiles[0])).size > 1000, 'Exported MP4 must be non-empty');

    // Verify real cancellation of an in-flight job
    await cdp.eval(`(() => {
      document.getElementById('discordSize').value = '500';
      document.getElementById('discord').click();
    })()`);
    await waitUntil(() => cdp.eval(`!document.getElementById('cancelJobBtn').hidden`), 3000, 'cancel button visible during job');
    await cdp.eval(`document.getElementById('cancelJobBtn').click()`);
    await waitUntil(() => cdp.eval(`!state.busy && document.getElementById('cancelJobBtn').hidden`), 8000, 'job cancelled and UI unlocked');

    // 6. Hype detection, percentage strength, transcript search/copy, and Re-analyze
    await cdp.eval(`document.getElementById('tabHype').click()`);
    const hypeCheck = await cdp.eval(`(() => {
      const scores = [...document.querySelectorAll('#hypeList .hype-score')].map(el => el.textContent);
      const reanalyzeVisible = !document.getElementById('hypeReanalyze').hidden;
      const search = document.getElementById('transcriptSearch');
      search.value = 'headshot';
      search.dispatchEvent(new Event('input'));
      const filteredLines = document.querySelectorAll('#transcriptLines .transcript-line').length;
      search.value = '';
      search.dispatchEvent(new Event('input'));
      document.getElementById('copyTranscript').click();
      return { scores, reanalyzeVisible, filteredLines, copied: window.__lastCopiedText || '' };
    })()`);
    assert.ok(hypeCheck.scores.length === 2 && hypeCheck.scores.every((s) => s.endsWith('%')), 'Hype scores should display clear % strength');
    assert.equal(hypeCheck.reanalyzeVisible, true, 'Re-analyze button must be visible after cached analysis');
    assert.equal(hypeCheck.filteredLines, 1, 'Transcript search must filter lines');
    assert.ok(hypeCheck.copied.includes('Clutch headshot'), 'Copy transcript must copy timestamped lines');

    if (CAPTURE_DIR) {
      await cdp.eval(`(() => {
        document.getElementById('toasts').replaceChildren();
        document.querySelector('#formatChips [data-value="original"]').click();
        seekPlayhead(5.0);
      })()`);
      await new Promise((r) => setTimeout(r, 120));
      await cdp.screenshot(path.join(CAPTURE_DIR, 'replaystrike-hype.png'));
    }

    // 7. Multi-clip selection + Highlight Reel modal + Real FFmpeg 60fps Reel build
    await cdp.eval(`(() => {
      document.getElementById('tabFx').click();
      const picks = document.querySelectorAll('#grid .card .pick');
      picks[0].click();
      picks[1].click();
      document.getElementById('makeReel').click();
    })()`);
    await waitUntil(() => cdp.eval(`document.getElementById('reel').open`), 4000, 'Highlight reel dialog open');

    const reelModalCheck = await cdp.eval(`(() => {
      const reorderSvgs = document.querySelectorAll('#reelList .reel-item-actions svg').length;
      const hasUnicodeArrows = /[↑↓]/.test(document.getElementById('reelList').textContent);
      const rt = document.getElementById('reelTitle');
      rt.value = "WEEKEND: (BEST)";
      rt.dispatchEvent(new Event('input'));
      const reelWarnShown = !document.getElementById('reelTitleHint').hidden;
      rt.value = 'WEEKEND HIGHLIGHTS';
      rt.dispatchEvent(new Event('input'));
      const reelWarnCleared = document.getElementById('reelTitleHint').hidden;
      return { reorderSvgs, hasUnicodeArrows, reelWarnShown, reelWarnCleared };
    })()`);
    assert.ok(reelModalCheck.reorderSvgs >= 4, 'Highlight reel reorder buttons must use crisp SVG icons');
    assert.equal(reelModalCheck.hasUnicodeArrows, false, 'Zero raw Unicode arrow glyphs in reel modal');
    assert.equal(reelModalCheck.reelWarnShown, true, 'Highlight reel title must warn on unsupported punctuation');
    assert.equal(reelModalCheck.reelWarnCleared, true);

    if (CAPTURE_DIR) {
      await cdp.eval(`(() => {
        document.getElementById('toasts').replaceChildren();
        document.getElementById('reelTitle').value = 'WEEKEND HIGHLIGHTS';
      })()`);
      await cdp.screenshot(path.join(CAPTURE_DIR, 'replaystrike-reel.png'));
    }

    const busyLockCheck = await cdp.eval(`(() => {
      document.getElementById('reelGo').click();
      return {
        closeDisabled: document.getElementById('closeReel').disabled,
        cancelDisabled: document.getElementById('cancelReel').disabled,
      };
    })()`);
    assert.equal(busyLockCheck.closeDisabled, true, '#closeReel must be disabled while rendering');
    assert.equal(busyLockCheck.cancelDisabled, true, '#cancelReel must be disabled while rendering');
    await waitUntil(() => cdp.eval(`!document.getElementById('reel').open && state.view === 'edits'`), 25000, 'Highlight reel built and opened in My edits');

    // Switch back to All clips
    await cdp.eval(`document.querySelector('#navViews [data-view="all"]').click()`);

    // 8. Settings modal: collapsed absent recorders + strict Streamable credential validation + Done button
    await cdp.eval(`document.getElementById('topSettings').click()`);
    await waitUntil(() => cdp.eval(`document.getElementById('settings').open`), 4000, 'Settings dialog open');

    const settingsValidation = await cdp.eval(`(async () => {
      const absentCollapsed = !document.getElementById('absentSourcesDetails').open && !document.getElementById('absentSourcesDetails').hidden;
      const doneBtnExists = Boolean(document.getElementById('doneSettings'));
      const forgetDisabledWhenEmpty = document.getElementById('forgetLogin').disabled;
      // Attempt blank credential save -> MUST reject and stay open!
      document.getElementById('stEmail').value = '';
      document.getElementById('stPass').value = '';
      document.getElementById('saveLogin').click();
      await new Promise(r => setTimeout(r, 80));
      const stillOpenAfterBlank = document.getElementById('settings').open;
      const blankError = document.getElementById('loginNotice').textContent;
      return { absentCollapsed, doneBtnExists, forgetDisabledWhenEmpty, stillOpenAfterBlank, blankError };
    })()`);

    assert.equal(settingsValidation.absentCollapsed, true, 'Absent auto-recorders must be collapsed in a disclosure row');
    assert.equal(settingsValidation.doneBtnExists, true, 'Settings modal must have consistent footer Done button');
    assert.equal(settingsValidation.forgetDisabledWhenEmpty, true, '#forgetLogin must be disabled when no login is saved');
    assert.equal(settingsValidation.stillOpenAfterBlank, true, 'Empty credentials must NOT close modal');
    assert.ok(settingsValidation.blankError.includes('valid Streamable email'), 'Empty credentials must display inline validation error');

    if (CAPTURE_DIR) {
      await cdp.eval(`(() => {
        document.getElementById('loginNotice').hidden = true;
        document.getElementById('stEmail').value = 'player@example.com';
      })()`);
      await cdp.screenshot(path.join(CAPTURE_DIR, 'replaystrike-settings.png'));
    }

    // Save valid credentials -> closes modal + updates Share CTA hierarchy
    await cdp.eval(`(() => {
      document.getElementById('stEmail').value = 'player@example.com';
      document.getElementById('stPass').value = 'demo-secret-pass';
      document.getElementById('saveLogin').click();
    })()`);
    await waitUntil(() => cdp.eval(`!document.getElementById('settings').open`), 4000, 'Settings closed after valid login');

    // 9. WAI-ARIA non-nested sliders, non-nested summary button, tablist arrows & context menu keyboard nav
    const a11yChecks = await cdp.eval(`(() => {
      // Zero nested interactive controls inside role="slider" or <summary>
      const trimRole = document.getElementById('trim').getAttribute('role');
      const nestedButtonInSummary = Boolean(document.querySelector('summary button'));

      // Tablist ArrowRight on inspector tabs
      const tabFx = document.getElementById('tabFx');
      tabFx.focus();
      tabFx.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      const tabSwitchedToHype = document.getElementById('tabHype').getAttribute('aria-selected') === 'true';
      document.getElementById('tabHype').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));

      // Playhead slider (#trimHead) ArrowRight scrubbing
      const head = document.getElementById('trimHead');
      const prevHead = state.playhead;
      head.focus();
      head.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      const headAdvanced = state.playhead > prevHead;

      // Trim In handle ArrowRight nudging
      const handleIn = document.getElementById('trimStart');
      const prevIn = state.trim[0];
      handleIn.focus();
      handleIn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      const handleMoved = state.trim[0] > prevIn;

      // Right-click context menu: dynamic Discord size label + ArrowDown nav + Escape focus return
      const firstCard = document.querySelector('#grid .card');
      firstCard.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 400, clientY: 540 }));
      const ctxOpened = !document.getElementById('clipContextMenu').hidden;
      const ctxDiscordText = document.querySelector('#clipContextMenu [data-ctx="discord"]').textContent;
      document.getElementById('clipContextMenu').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      const arrowMovedFocus = document.activeElement && document.activeElement.dataset.ctx === 'discord';
      document.getElementById('clipContextMenu').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      const ctxClosed = document.getElementById('clipContextMenu').hidden;
      const focusReturnedToCard = document.activeElement === firstCard;

      return { trimRole, nestedButtonInSummary, tabSwitchedToHype, headAdvanced, handleMoved, ctxOpened, ctxDiscordText, arrowMovedFocus, ctxClosed, focusReturnedToCard };
    })()`);

    assert.equal(a11yChecks.trimRole, 'group', 'Outer #trim must be role="group" (no nested interactive inside slider)');
    assert.equal(a11yChecks.nestedButtonInSummary, false, 'Zero <button> nested inside <summary>');
    assert.equal(a11yChecks.tabSwitchedToHype, true, 'Inspector tablist must support ArrowRight keyboard navigation');
    assert.equal(a11yChecks.headAdvanced, true, 'Playhead #trimHead slider must scrub on ArrowRight');
    assert.equal(a11yChecks.handleMoved, true, 'Trim handle #trimStart must nudge on ArrowRight');
    assert.equal(a11yChecks.ctxOpened, true, 'Right-click on clip card must open context menu');
    assert.equal(a11yChecks.ctxDiscordText, 'Copy for Discord (500 MB)', 'Context menu Discord label must reflect selected #discordSize');
    assert.equal(a11yChecks.arrowMovedFocus, true, 'Context menu must support ArrowDown keyboard navigation');
    assert.equal(a11yChecks.ctxClosed, true, 'Escape must dismiss clip context menu');
    assert.equal(a11yChecks.focusReturnedToCard, true, 'Escape on context menu must restore focus to triggering clip card');

    // 10. Minimum Viewport 980x640 Responsive Layout Verification (Quick Filter Dropdown + Uncrushed Bin!)
    await cdp.setViewport(980, 640);
    await cdp.eval(`window.dispatchEvent(new Event('resize'))`);
    await new Promise((r) => setTimeout(r, 150));

    const compactChecks = await cdp.eval(`(() => {
      document.getElementById('toasts').replaceChildren();
      const sel = document.getElementById('quickFilterSelect');
      const selStyle = getComputedStyle(sel);
      const binRect = document.getElementById('binPane').getBoundingClientRect();
      const stageRect = document.getElementById('stagePane').getBoundingClientRect();
      const selRect = sel.getBoundingClientRect();
      const selectBtnRect = document.getElementById('selectAllBtn').getBoundingClientRect();
      const sameRow = Math.abs(selRect.top - selectBtnRect.top) < 12;
      const binBarOverlap = sameRow && selRect.right > selectBtnRect.left + 1;
      const densityRect = document.querySelector('.density-toggle').getBoundingClientRect();
      const binBarRect = document.querySelector('.bin-bar').getBoundingClientRect();
      const densityClipped = densityRect.right > binBarRect.right + 1;
      const transportHeight = Math.round(document.querySelector('.transport-bar').getBoundingClientRect().height);
      const centerWidth = Math.round(document.getElementById('centerCol').getBoundingClientRect().width);
      const rulerLabels = [...document.querySelectorAll('#trimRuler span')].map(s => s.textContent);
      const duplicateRulerLabels = rulerLabels.length !== new Set(rulerLabels).size;
      // Filter via compact select dropdown!
      sel.value = 'fps60';
      sel.dispatchEvent(new Event('change'));
      const fps60Cards = document.querySelectorAll('#grid .card').length;
      sel.value = 'all';
      sel.dispatchEvent(new Event('change'));
      return {
        filterSelectVisible: selStyle.display !== 'none' && selRect.width > 40,
        binHeight: Math.round(binRect.height),
        stageHeight: Math.round(stageRect.height),
        transportHeight,
        centerWidth,
        duplicateRulerLabels,
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
        binBarOverlap,
        densityClipped,
        fps60Cards,
      };
    })()`);

    assert.equal(compactChecks.filterSelectVisible, true, 'Compact quick-filter select MUST remain visible at 980x640');
    assert.ok(compactChecks.binHeight >= 180, `Bin pane must not be crushed at 980x640 (got ${compactChecks.binHeight}px)`);
    assert.ok(compactChecks.centerWidth >= 455, `Center stage column must stay >=455px at 980x640 (got ${compactChecks.centerWidth}px)`);
    assert.ok(compactChecks.transportHeight <= 80, `Transport bar must stay a clean 2-row grid <=80px at 980x640 (got ${compactChecks.transportHeight}px)`);
    assert.equal(compactChecks.duplicateRulerLabels, false, 'Timeline ruler must never display duplicate tick labels');
    assert.ok(compactChecks.overflowX <= 1, `Zero horizontal overflow at 980x640 (got ${compactChecks.overflowX}px)`);
    assert.equal(compactChecks.binBarOverlap, false, 'Quick filter select must not overlap Select visible at 980x640');
    assert.equal(compactChecks.densityClipped, false, 'Grid/List density toggle must not clip at 980x640');
    assert.equal(compactChecks.fps60Cards, 3, '60fps+ quick filter dropdown must filter clips cleanly');

    if (CAPTURE_DIR) {
      await cdp.screenshot(path.join(CAPTURE_DIR, 'replaystrike-compact-980x640.png'));
    }

    // Assert ZERO runtime console errors & ZERO uncaught page exceptions across the ENTIRE E2E run!
    assert.deepEqual(consoleErrors, [], `Expected zero console errors, got: ${consoleErrors.join('; ')}`);
    assert.deepEqual(pageErrors, [], `Expected zero uncaught page errors, got: ${pageErrors.join('; ')}`);

    cdp.close();
  } finally {
    await cdpCleanup();
  }
});
