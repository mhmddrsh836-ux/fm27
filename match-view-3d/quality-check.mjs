/**
 * match-view-3d — drop-in 3D match view for the career game.
 *
 * The game owns the simulation and the result. This module only draws a
 * broadcast-style 3D scene of the 22 players it is given, and hands the game's
 * own result object back untouched when the match ends.
 *
 * Quick start (full-screen overlay, default quality):
 *
 *   import { playMatch } from './match-view-3d/match-view-3d.mjs';
 *   const view = await playMatch({ match: state });
 *   const result = await view.finish(gameResult);   // === gameResult
 *
 * Mount inside your own element instead:
 *
 *   const view = await playMatch({ mount: myElement, match: state, quality: 'balanced' });
 *
 * Never throws into the game: any failure (no WebGL2, context loss, a slow
 * device) degrades to a flat 2D pitch and the same API keeps working.
 */

import { createMatchRenderer } from './renderer.mjs';

/** Quality is a single value: 'safe' (default) | 'balanced' | 'high'. */
export const QUALITY = {
  // 'safe' is the setting measured on Mohamed's phone: 390x272 backing
  // pixels, 16.60 ms median draw, 33.30 ms p95, 53.28 fps.
  safe: { maxWidth: 390, maxHeight: 272, budgetMs: 18, probeMs: 1200 },
  balanced: { maxWidth: 560, maxHeight: 390, budgetMs: 20, probeMs: 1200 },
  high: { maxWidth: 780, maxHeight: 545, budgetMs: 26, probeMs: 1400 },
};

const SCALE_STEPS = [1, 0.8, 0.65, 0.5];

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function resolveQuality(quality) {
  if (quality && typeof quality === 'object') {
    return { maxWidth: 390, maxHeight: 272, budgetMs: 18, probeMs: 1200, ...quality };
  }
  return QUALITY[quality] || QUALITY.safe;
}

function makeRoot(mount) {
  if (mount) {
    const host = document.createElement('div');
    host.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden;background:#14272b';
    mount.appendChild(host);
    return { root: host, host, overlay: false };
  }
  const root = document.createElement('div');
  root.style.cssText =
    'position:fixed;inset:0;z-index:2147483000;background:#0d1b20;display:flex;align-items:center;justify-content:center;opacity:1;transition:opacity .28s ease';
  const host = document.createElement('div');
  host.style.cssText = 'position:relative;width:100%;height:100%';
  root.appendChild(host);
  document.body.appendChild(root);
  return { root, host, overlay: true };
}

/**
 * Flat fallback: a 2D pitch with 22 dots. Same player data, no WebGL.
 * Used when WebGL2 is unavailable, the context is lost, or the device cannot
 * hold the frame budget even at the lowest 3D scale.
 */
function createFlatView(host, state) {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
  host.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  let players = state?.activePlayers || [];
  let raf = 0;
  let t0 = performance.now();
  function resize() {
    const dpr = clamp(window.devicePixelRatio || 1, 0.55, 2);
    canvas.width = Math.max(1, Math.round(host.clientWidth * dpr));
    canvas.height = Math.max(1, Math.round(host.clientHeight * dpr));
  }
  function draw() {
    if (!ctx) return;
    const w = canvas.width, h = canvas.height;
    ctx.fillStyle = '#1c6b34';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,.35)';
    ctx.lineWidth = Math.max(1, w / 220);
    ctx.strokeRect(w * 0.05, h * 0.08, w * 0.9, h * 0.84);
    ctx.beginPath();
    ctx.moveTo(w * 0.5, h * 0.08);
    ctx.lineTo(w * 0.5, h * 0.92);
    ctx.stroke();
    const t = (performance.now() - t0) / 1000;
    for (const p of players) {
      const px = w * (0.5 + (p.x || 0) / 120);
      const pz = h * (0.5 + (p.z || 0) / 80);
      const wob = Math.sin(t * (p.moving ? 3 : 1) + (p.slot || 0)) * h * 0.01;
      ctx.beginPath();
      ctx.fillStyle = p.team === 'home' ? '#e8e2d0' : '#1d3557';
      ctx.arc(px, pz + wob, Math.max(2, w / 130), 0, Math.PI * 2);
      ctx.fill();
    }
    raf = requestAnimationFrame(draw);
  }
  resize();
  draw();
  const onResize = () => resize();
  window.addEventListener('resize', onResize);
  return {
    update(next) {
      if (next?.activePlayers) players = next.activePlayers;
    },
    dispose() {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      canvas.remove();
    },
  };
}

/**
 * Open the match view.
 *
 * @param {Object}   opts
 * @param {Element}  [opts.mount]   Element to fill. Omit for a full-screen overlay.
 * @param {Object}   [opts.match]   Initial match state (same shape you pass to update()).
 * @param {string|Object} [opts.quality='safe'] 'safe' | 'balanced' | 'high' | {maxWidth,maxHeight,budgetMs}
 * @param {string}   [opts.assetUrl] Override the player mesh URL.
 * @param {boolean}  [opts.autoDegrade=true] Probe once and step quality down on a slow device.
 * @returns {Promise<MatchViewHandle>}
 */
export async function playMatch(opts = {}) {
  const { mount = null, match = null, quality = 'safe', assetUrl, autoDegrade = true, camera = 'follow' } = opts;
  const q = resolveQuality(quality);
  const { root, host, overlay } = makeRoot(mount);

  let renderer = null;
  let flat = null;
  let disposed = false;
  let lastState = match;
  let finishResolve;
  const done = new Promise((res) => (finishResolve = res));
  const status = { mode: '3d', quality: typeof quality === 'string' ? quality : 'custom', scale: 1, probeMedianMs: null, reason: null };

  function toFlat(reason) {
    if (disposed || flat) return;
    status.mode = 'flat';
    status.reason = reason;
    try {
      renderer?.dispose();
    } catch {}
    renderer = null;
    flat = createFlatView(host, lastState);
  }

  function pickPixelRatio() {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    return clamp(Math.min(q.maxWidth / w, q.maxHeight / h), 0.55, 4);
  }

  try {
    if (typeof WebGL2RenderingContext === 'undefined' || !document.createElement('canvas').getContext('webgl2')) {
      throw new Error('no-webgl2');
    }
    renderer = createMatchRenderer({
      maxDpr: pickPixelRatio(),
      camera,
      assetUrl: assetUrl || new URL('./assets/player.glb', import.meta.url).href,
    });
    await renderer.prepare();
    renderer.mount(host);
    if (lastState) renderer.update(lastState, []);
    host.addEventListener('webglcontextlost', () => toFlat('context-lost'));

    if (autoDegrade) {
      // One short probe, in the background, after the scene is already live.
      const probe = async () => {
        for (const scale of SCALE_STEPS) {
          renderer.setScale(scale);
          status.scale = scale;
          try {
            const r = await renderer.benchmark(q.probeMs);
            status.probeMedianMs = r?.medianMs ?? null;
            if (r?.medianMs && r.medianMs <= q.budgetMs) return;
          } catch {
            return;
          }
          if (disposed || flat) return;
        }
        // Stay in 3D at the lowest scale unless it is far off budget; a
        // coarse 3D pitch still beats a flat one for a match view.
        if (!(status.probeMedianMs > 0) || status.probeMedianMs > q.budgetMs * 2) toFlat('frame-budget');
      };
      probe().catch(() => {});
    }
  } catch (e) {
    toFlat(e?.message === 'no-webgl2' ? 'no-webgl2' : 'init-failed');
  }

  const handle = {
    /** '3d' or 'flat'. */
    get mode() {
      return status.mode;
    },
    /** {mode, quality, scale, probeMedianMs, reason} for logging. */
    get status() {
      return { ...status };
    },
    /** Resolves when the game calls finish(result); carries the game's own result. */
    done,
    /** Push new match state (same shape as the initial `match`). */
    update(state, events = []) {
      lastState = state;
      if (disposed) return;
      if (flat) flat.update(state);
      else if (renderer) {
        try {
          renderer.update(state, events);
        } catch (e) {
          toFlat('update-failed');
        }
      }
    },
    /** Optional: rAF-interval benchmark, the same numbers the benchmark page reports. */
    async benchmark(ms = 4000) {
      if (!renderer) throw new Error('not in 3D mode');
      return renderer.benchmark(ms);
    },
    /** Real draw cost: render one frame and wait for the GPU to finish, per sample. */
    async measureDraw(frames = 90) {
      if (!renderer) throw new Error('not in 3D mode');
      return renderer.measureDraw(frames);
    },
    /**
     * End the match. The module fades out, frees the GPU, removes its DOM, and
     * resolves `done` with the result you pass in.
     */
    async finish(result) {
      if (!disposed) {
        root.style.opacity = '0';
        await new Promise((r) => setTimeout(r, overlay ? 300 : 0));
        handle.dispose();
      }
      finishResolve(result);
      return result;
    },
    /** Tear down now, without resolving done(). */
    dispose() {
      if (disposed) return;
      disposed = true;
      try {
        flat?.dispose();
      } catch {}
      try {
        renderer?.dispose();
      } catch {}
      flat = null;
      renderer = null;
      try {
        root.remove();
      } catch {}
    },
  };

  return handle;
}


/* ------------------------------------------------------------------------- *
 * Paired quality measurement, one tap, one screen.
 *
 * Runs Safe and Balanced back to back in the same session on the same scene,
 * then draws one compact result panel. Draw cost (frame step, GPU forced to
 * finish) is reported separately from display frame rate (rAF interval), so a
 * 30 Hz or 60 Hz display cap cannot be mistaken for render cost.
 * ------------------------------------------------------------------------- */

const FRAME_BUDGET_MS = 33.3; // 30 fps
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function defaultSnapshot() {
  const formation = [[-46,0],[-32,-23],[-34,-7],[-34,7],[-32,23],[-16,-15],[-18,0],[-16,15],[2,-23],[6,0],[2,23]];
  const activePlayers = [];
  for (const [team, m] of [['home', 1], ['away', -1]]) {
    for (let i = 0; i < 11; i++) {
      const o = formation[i];
      activePlayers.push({ id: team + '-' + i, slot: i, team, x: o[0] * m, z: o[1] * m, moving: i !== 0 });
    }
  }
  return {
    matchId: 'quality-check', minute: 45, speed: 0, paused: true, modalOpen: false,
    formation: { home: '4-3-3', away: '4-3-3' },
    activePlayers,
    teamColours: { home: { shirt: '#b31c43', shorts: '#ede4c8' }, away: { shirt: '#4a92f0', shorts: '#142c4e' } },
    ball: { x: 0, z: 0, height: 0 },
  };
}

function sampleDisplay(ms = 1200) {
  return new Promise((res) => {
    const gaps = [];
    let last = performance.now();
    const end = last + ms;
    const tick = (now) => {
      const gap = now - last;
      if (gap > 0) gaps.push(gap);
      last = now;
      if (now < end) requestAnimationFrame(tick);
      else {
        const sorted = gaps.slice().sort((a, b) => a - b);
        const med = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
        res({ displayMedianMs: med, displayFps: med ? 1000 / med : null, samples: sorted.length });
      }
    };
    requestAnimationFrame(tick);
  });
}

function reportPanel(container, report) {
  const box = document.createElement('div');
  box.style.cssText =
    'width:min(100%,420px);font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;direction:ltr;text-align:left;background:#0f212b;color:#e9f2ea;border:1px solid #527062;border-radius:10px;padding:12px 14px';
  const row = (label, value, strong) =>
    '<div style="display:flex;gap:8px"><span style="opacity:.6;width:64px;flex:0 0 64px">' + label + '</span><span style="' + (strong ? 'font-weight:800' : '') + '">' + value + '</span></div>';
  const block = (r) =>
    '<div style="margin-top:10px;padding-top:8px;border-top:1px solid #223b39">' +
    '<div style="display:flex;justify-content:space-between;font-weight:800;letter-spacing:.04em">' +
    '<span>' + r.quality.toUpperCase() + '</span><span style="opacity:.8">' + r.width + 'x' + r.height + '</span></div>' +
    row('DRAW', Number(r.drawMedianMs).toFixed(1) + ' ms median · ' + Number(r.drawP95Ms).toFixed(1) + ' ms p95', true) +
    row('DISPLAY', (r.displayMedianMs == null ? '—' : Number(r.displayMedianMs).toFixed(1) + ' ms interval · ' + Number(r.displayFps).toFixed(1) + ' fps' + (Math.abs(r.displayMedianMs - 16.7) < 1.6 || Math.abs(r.displayMedianMs - 33.3) < 1.6 ? ' · capped' : ''))) +
    row('scene', r.triangles + ' tris · ' + r.drawCalls + ' calls') +
    '</div>';
  box.innerHTML =
    '<div style="font-weight:800;font-size:14px">QUALITY CHECK · one session</div>' +
    '<div style="opacity:.7;margin-top:2px">panel ' + report.device.width + 'x' + report.device.height + ' · DPR ' + report.device.dpr.toFixed(2) + ' · budget ' + FRAME_BUDGET_MS + ' ms</div>' +
    report.rows.map(block).join('') +
    '<div style="margin-top:12px;padding-top:10px;border-top:1px solid #2f4a44;font-weight:800">' + report.verdict + '</div>' +
    '<div style="opacity:.65;margin-top:6px">DRAW = one frame rendered and the GPU forced to finish, timed on its own. DISPLAY = the gap between animation frames, which includes the screen refresh cap, so it is not a render cost.</div>';
  container.appendChild(box);
  return box;
}

/**
 * Run Safe and Balanced back to back on an identical scene and show one screen.
 *
 * @param {Object} opts
 * @param {Object} [opts.match]    Snapshot to render. Defaults to a fixed static
 *                                 twenty-two-player frame, identical for both presets.
 * @param {string[]} [opts.presets] Default ['safe','balanced'].
 * @param {number} [opts.frames]   Draw samples per preset, default 90.
 * @param {number} [opts.displayMs] Display sampling window per preset, default 1200.
 * @param {string} [opts.camera]   Default 'follow'.
 * @param {string} [opts.assetUrl] Forwarded to playMatch, for blob or absolute mesh URLs.
 * @returns {Promise<Object>} report {device, rows, verdict, text}, also drawn on screen.
 */
export async function measureQualityLadder(opts = {}) {
  const {
    match = null, presets = ['safe', 'balanced'], frames = 90, displayMs = 1200,
    camera = 'follow', assetUrl = undefined,
  } = opts;
  const snapshot = match || defaultSnapshot();

  const root = document.createElement('div');
  root.style.cssText =
    'position:fixed;inset:0;z-index:2147483000;background:#0b171c;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:14px;overflow:auto;color:#e9f2ea';
  document.body.appendChild(root);

  // The measurement surface keeps the preset's aspect ratio, so the backing
  // store really is the preset's size instead of whatever the phone viewport is.
  const box = document.createElement('div');
  box.style.cssText = 'position:relative;width:min(100%,390px);aspect-ratio:390/272;border-radius:10px;overflow:hidden;background:#14272b;flex:0 0 auto';
  root.appendChild(box);
  const statusLine = document.createElement('div');
  statusLine.style.cssText = 'font:12px ui-monospace,monospace;color:#d4efb1;min-height:16px';
  root.appendChild(statusLine);

  const report = { device: { width: box.clientWidth, height: box.clientHeight, dpr: window.devicePixelRatio || 1 }, rows: [], verdict: '' };

  try {
    for (const preset of presets) {
      statusLine.textContent = 'measuring ' + preset + ' ...';
      const view = await playMatch({ mount: box, match: snapshot, quality: preset, camera, autoDegrade: false, assetUrl });
      await sleep(700); // let the first frames settle
      const row = { quality: preset, width: 0, height: 0, drawMedianMs: NaN, drawP95Ms: NaN, displayMedianMs: null, displayFps: null, triangles: 0, drawCalls: 0, mode: view.mode };
      try {
        const d = await view.measureDraw(frames);
        Object.assign(row, {
          width: d.width, height: d.height, drawMedianMs: d.drawMedianMs, drawP95Ms: d.drawP95Ms,
          triangles: d.triangles, drawCalls: d.drawCalls,
        });
        const disp = await sampleDisplay(displayMs);
        row.displayMedianMs = disp.displayMedianMs;
        row.displayFps = disp.displayFps;
      } catch (e) {
        row.error = String(e);
      }
      report.rows.push(row);
      await view.finish(null);
      await sleep(250);
    }
  } finally {
    statusLine.textContent = '';
    box.style.display = 'none';
  }

  const safe = report.rows.find((r) => r.quality === 'safe');
  const bal = report.rows.find((r) => r.quality === 'balanced');
  if (!safe || !bal || !Number.isFinite(safe.drawMedianMs) || !Number.isFinite(bal.drawMedianMs)) {
    report.verdict = 'INCONCLUSIVE · a preset did not report a draw cost';
  } else if (bal.mode === 'flat' || safe.mode === 'flat') {
    report.verdict = 'INCONCLUSIVE · fell back to the flat view, 3D not measured';
  } else if (bal.drawMedianMs <= FRAME_BUDGET_MS * 0.8) {
    report.verdict = 'BALANCED CLEARS · ' + bal.drawMedianMs.toFixed(1) + ' ms draw vs ' + FRAME_BUDGET_MS + ' ms budget (20%+ headroom)';
  } else if (bal.drawMedianMs <= FRAME_BUDGET_MS) {
    report.verdict = 'BALANCED MARGINAL · ' + bal.drawMedianMs.toFixed(1) + ' ms draw vs ' + FRAME_BUDGET_MS + ' ms budget, under 20% headroom';
  } else {
    report.verdict = 'BALANCED MISSES · ' + bal.drawMedianMs.toFixed(1) + ' ms draw vs ' + FRAME_BUDGET_MS + ' ms budget';
  }
  report.text =
    report.rows
      .map((r) => r.quality + ': ' + r.width + 'x' + r.height + ' DRAW ' + Number(r.drawMedianMs).toFixed(1) + '/' + Number(r.drawP95Ms).toFixed(1) + ' ms; DISPLAY ' + (r.displayMedianMs == null ? '-' : Number(r.displayMedianMs).toFixed(1) + ' ms (' + Number(r.displayFps).toFixed(1) + ' fps)') + '; ' + r.triangles + ' tris ' + r.drawCalls + ' calls')
      .join(' | ') + ' || ' + report.verdict;
  report.panel = reportPanel(root, report);
  report.close = () => root.remove();
  return report;
}

export default playMatch;
