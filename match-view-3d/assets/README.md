# match-view-3d — drop-in 3D match view

A module the career game calls when **Play** starts. The game keeps its own
simulation and its own result; this module draws a broadcast-style 3D scene of
the 22 players it is handed, and hands the game's result object straight back
when the match ends.

Nothing here decides a score. It never invents an outcome, never edits the
result, and never touches the game's save.

## Files

```
match-view-3d/
  match-view-3d.mjs        the API (import this one)
  renderer.mjs             scene, players, camera, animation (internal)
  assets/player.glb        1,410-triangle 23-bone player, atlas-textured (1.1 MB)
  vendor/three.module.min.js
  vendor/loaders/GLTFLoader.js
  vendor/utils/{SkeletonUtils,BufferGeometryUtils}.js
  vendor/THREE-LICENSE.txt
```

Plain ES modules, no build step, no bundler needed. Total ~2 MB. Serve the
folder as static files next to the game bundle; the player mesh is fetched
relative to `match-view-3d.mjs` unless you pass `assetUrl`.

## Call signature

```js
import { playMatch } from './match-view-3d/match-view-3d.mjs';

const view = await playMatch({
  mount,        // optional Element to fill; omit for a full-screen overlay
  match,        // optional initial state (same shape as update())
  quality,      // 'safe' (default) | 'balanced' | 'high' | {maxWidth,maxHeight,budgetMs}
  camera,       // 'follow' (default, tight broadcast) | 'tactical' (whole pitch, wide)
  assetUrl,     // optional override for assets/player.glb
  autoDegrade,  // default true: one probe, then step quality down if needed
});
```

`playMatch` resolves to a handle as soon as the scene is on screen:

| handle | meaning |
| --- | --- |
| `view.update(state, events?)` | push the next simulation snapshot (call it every tick or every 100 ms; both are fine) |
| `view.finish(gameResult)` | end the match: fades out, frees the GPU, removes its DOM, resolves `view.done` with **your** `gameResult` |
| `await view.done` | same result, if you prefer to await a promise instead of calling finish |
| `view.mode` | `'3d'` or `'flat'` |
| `view.status` | `{mode, quality, scale, probeMedianMs, reason}` for logging or a debug line |
| `view.benchmark(ms)` | optional; returns the same numbers the benchmark page reports |
| `view.dispose()` | tear down immediately without resolving `done` |

### Lifecycle the game implements

1. Player taps **Play**. Run the game's own pre-match logic as it does today.
2. `const view = await playMatch({ match: stateFromYourEngine })` — mounts and
   animates immediately. Pass `mount` if the 3D should sit inside your match
   screen; omit it for a full-screen takeover.
3. While the match runs, call `view.update(state)` whenever your engine's state
   changes (minute, player positions, ball, colours). If you never call it, the
   view keeps animating a neutral broadcast loop — it is decoration, not the
   simulation.
4. When your engine ends the match: `const result = await view.finish(result)`
   then show your existing post-match screen. `result` comes back unchanged, so
   `finish` can sit exactly where your current "show result" call is.
5. On navigation away, route teardown: `view.dispose()` if `finish` was not
   called.

### Match state shape

```js
{
  matchId: 'fixture-42',
  minute: 63, speed: 1, paused: false, modalOpen: false,
  formation: { home: '4-3-3', away: '4-4-2' },
  activePlayers: [
    { id: 'home-7', slot: 7, team: 'home', x: -12.4, z: 18.1, moving: true },
    // ... 22 entries, both teams
  ],
  teamColours: {
    home: { shirt: '#b31c43', shorts: '#ede4c8' },
    away: { shirt: '#4a92f0', shorts: '#142c4e' },
  },
  ball: { x: 29, z: 15, height: 0 },
}
```

`x`/`z` are pitch coordinates in the same units the renderer already uses
(half-length ~52, half-width ~34); out-of-range values simply place a player
off the visible pitch. Team colours are hex strings; the kit is re-tinted per
match without a rebuild.

## Camera: two framings

`camera: 'follow'` (default) is a tight broadcast-style camera that follows the
ball: about a 22 x 32 unit window of the pitch, ~41 degrees down, from the
touchline side. A player is roughly 8% of frame height, which is **11 px tall on
a 142 px panel and 22 px on the measured 272 px backing store** — kits, shorts,
socks and boots are readable at both. About 5 to 10 players are in frame at a
time, the way a broadcast crop shows the play and its neighbours.

`camera: 'tactical'` keeps the old wide view: the whole 105 x 68 pitch, all 22
players, camera high behind the halfway line. It is the right view for studying
shape, and it is not legible as people: the same player is **2.4% of frame
height, about 3.4 px on a 142 px panel and 6.6 px on 272**. That is geometry,
not tuning: to make a player 12% of frame height you can only fit about a 15
unit tall window, which is under a fifth of the pitch depth, so 22 players
cannot all be legible at once at any resolution. Pick the crop or pick the
overview; the module gives you both and the game can switch per screen.

## Quality: one value

| `quality` | backing pixels | probe budget |
| --- | --- | --- |
| `'safe'` (default) | 390 × 272 | 18 ms |
| `'balanced'` | 560 × 390 | 20 ms |
| `'high'` | 780 × 545 | 26 ms |

`safe` is the setting measured on Mohamed's phone: **16.60 ms median draw,
33.30 ms p95, 53.28 fps at 390 × 272**. Raising the ceiling later is one
string, no rebuild: pass `'balanced'` or `'high'`, or a custom
`{maxWidth, maxHeight, budgetMs}`.

The pixel cap is applied to the canvas backing store, so a 3× DPR phone still
renders 390 × 272 pixels of scene, not 1170 × 816.

## How it degrades on a weak device

1. **No WebGL2**, context creation failure, or a lost context → flat 2D pitch
   with the same 22 dots and the same API. `view.mode === 'flat'`, the game
   flow is untouched.
2. **Slow first frames** → with `autoDegrade` (default), one short probe runs
   in the background after the scene is already visible. If the median frame is
   over budget it steps the internal scale 1 → 0.8 → 0.65 → 0.5 and re-probes.
3. **Still over 2× budget at the lowest scale** → flat 2D pitch.
4. **Any exception** during init or update → flat 2D pitch. `playMatch` never
   throws into the game, so a Play press always reaches the post-match screen.

`view.status` always says which path was taken and why, so the game can log it
or show it in a debug corner.

## What was verified

- 22 players rendering inside the real game page (captured copy of the live
  build v5.35): the 3D panel sits in the game's own layout with its HOME/AWAY
  score header, and `finish()` returns the game result and removes the canvas.
- The degrade ladder: on a software rasteriser the probe reported 33.3 ms at
  scale 0.5 and the view stayed in 3D; the flat path is exercised by the same
  code when WebGL2 is missing or the probe exceeds 2× budget.
- Kit colours per team, both sides, at broadcast scale.

## Licensing and provenance

- **Mesh, hair, kit geometry**: Quaternius "Universal Base Characters
  (Standard)", CC0 1.0 Universal (public domain). The pack's own license file
  states: "License: CC0 1.0 Universal (CC0 1.0) Public Domain Dedication ...
  Models by @Quaternius" (https://quaternius.com). Redistribution in a public
  build, sold or free, is allowed with no conditions.
- **Atlas texture**: baked in Blender from the model's own materials plus
  procedural kit colours. No third-party imagery.
- **Rig**: 23 bones authored for this module.
- **Scenery**: pitch, stands, sky and ball are procedural geometry and
  materials in `renderer.mjs`; there are no texture files.
- **three.js**: MIT, license text at `vendor/THREE-LICENSE.txt`.
- **Animation clips** (10): `CMU_Idle`, `CMU_Jog`, `CMU_RunTurnLeft`,
  `CMU_RunTurnRight`, `CMU_RunVeerLeft`, `CMU_RunVeerRight`, `CMU_Shot`,
  `CMU_SidestepLeft`, `CMU_SidestepRight`, `CMU_Sprint`, retargeted from the
  Carnegie Mellon University Graphics Lab Motion Capture Database.

  Terms read from http://mocap.cs.cmu.edu/ on 2026-12-12, quoted verbatim:

  > This dataset of motions is free for all uses.

  > This data is free for use in research projects. You may include this data
  > in commercially-sold products, but you may not resell this data directly,
  > even in converted form.

  What that permits here: the retargeted clips inside a hosted game, free or
  paid, are covered. What it forbids: selling the motion data itself, converted
  or not, which this module does not do. CMU asks for this acknowledgment and
  the game's about/credits screen carries it:

  > The data used in this project was obtained from mocap.cs.cmu.edu. The
  > database was created with funding from NSF EIA-0196217.

### Fallback if the mocap terms ever change

The clip set can be rebuilt from CC0 motion without touching the API or the
rig: Quaternius "Universal Animation Library" (CC0 1.0, https://quaternius.com)
is retargeted onto the same 23-bone rig and re-exported. Only the clip names in
`player.glb` change; `renderer.mjs` maps names to actions in one table. That
swap is deliberately not applied now, because real mocap reads better than a
stylised pack and the CMU terms allow this use.

## Not included

- No sound. The game owns its audio.
- No scoreline logic, no commentary, no events: those come from the game.
- One view at a time; call `finish`/`dispose` before opening another.
