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
    /** Optional: same numbers the benchmark page reports. */
    async benchmark(ms = 4000) {
      if (!renderer) throw new Error('not in 3D mode');
      return renderer.benchmark(ms);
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

export default playMatch;
