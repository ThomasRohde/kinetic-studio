# Architecture

Kinetic Studio ships as static assets. The browser does the modeling, rendering, storage and export. The only agent integration is the browser's site-tool registrar. The app has no inference service, account database, remote save endpoint or embedded chat.

## Flow of an edit

```mermaid
flowchart TD
  H[React inspector, timeline and gizmos] --> S[SceneStore]
  A[Host agent] --> R[WebMCP registrar] --> V[Validated tools] --> S
  H --> I1[Image import and material recipes]
  V --> I1
  I1 -->|manifest and edits| S
  I1 -->|verified original bytes| A1[Asset pool]
  A1 --> C
  S --> D[Validated candidate document]
  D --> C[Assembly.prepare]
  C -->|changed definitions| W[Sculta worker]
  W -->|transferable GLB and diagnostics| C
  C --> B{Still current and valid?}
  B -->|no| F[Dispose speculative resources]
  B -->|yes| P[Reconcile scene and publish snapshot]
  P --> E[Pure motion evaluator]
  P --> I[IndexedDB and history]
  P -->|explicit run| R1[Rapier worker]
  R1 -->|transient recording| E
  R1 -->|accepted bake| S
  E --> T[Three.js viewport]
  E --> X[Static and animated exports]
```

| Responsibility                                                 | Entry point                                                         |
| -------------------------------------------------------------- | ------------------------------------------------------------------- |
| App startup, layout, keyboard bindings                         | [main.tsx](../src/main.tsx)                                         |
| Project lifecycle, tool ports, notifications, UI commands      | [studio.ts](../src/studio.ts)                                       |
| Schemas, immutable snapshots, graph constraints, history       | [core](../src/core)                                                 |
| Procedural geometry, operations, inspection, transferable GLBs | [geometry](../src/geometry)                                         |
| Model ownership, camera, shaders, controls and exports         | [render](../src/render)                                             |
| Inspector, scene tree, timeline, dialogs                       | [ui](../src/ui)                                                     |
| Host registration, tool contracts, structured results          | [agent](../src/agent)                                               |
| Browser-local working copies and recovery                      | [projects/library.ts](../src/projects/library.ts)                   |
| Selection, pivots, spatial references                          | [selection.ts](../src/core/selection.ts)                            |
| Verified blobs, file validation, portable packages             | [assets](../src/assets)                                             |
| Authoring services, channel recipes and library                | [surface](../src/surface)                                           |
| Texture staging, projections and disposal                      | [surfaces](../src/render/surfaces)                                  |
| Simulation state, worker and cross-field validation            | [simulation.ts](../src/simulation.ts) and [physics](../src/physics) |
| Public command recipes                                         | [examples](../src/examples)                                         |

## Identity and concurrency

An immutable [v2 document](format.md) holds authoring state. Meshes, the playback clock, the undo stack and agent events are derived or session-local. A node ID remains stable when its name, procedural recipe, material or parent changes. Instances point to an owning solid and can keep their own material and motion. Assigning a parent keeps the local values. This makes deliberate local placement predictable and can change world position.

1. Both authors submit the same commands to [SceneStore](../src/core/store.ts). The outer tool schema stays compact. Full discriminated schemas, dependency checks and size budgets run before modeling. Intermediate references inside a batch may point forward if the final graph is valid.
2. The store captures a project ID, revision and internal epoch. The worker compiles missing geometry into a staging area. A cancel signal, kernel error, invalid topology, excessive size or rejected GLB leaves the visible model intact.
3. At commit the store checks the epoch again. When two edits overlap, the first valid commit wins. Stale calls get a structured failure. A retry should inspect the latest scene and reconcile intent first. Explicit camera edits conflict with concurrent navigation. Ordinary model updates preserve newer selection and orbit state.
4. Only then does the renderer synchronously swap changed assets. The store publishes a revision and records the previous snapshot. Undo and redo also advance the revision. The stack is bounded to 80 entries and 64 MiB combined, measured using snapshot JSON sizes. The user can undo either author's work. Agent undo and redo check the actor at the top.
5. The editor keeps up to 80 recent tool events. The activity panel and the global modeling indicator expose status and cancellation. The current view remains usable while a pending transaction runs.

Camera navigation, selection and playback are frequent view changes. Selecting and orbiting update the document without consuming model revisions. The playhead, speed and manual explosion override live in the viewport. Explicit camera commands, recorded camera keys, loop mode, duration and frame rate are document edits.

### Selection as a precondition

Every ordered selection change increments a session counter separate from the model revision. Selection-scoped calls supply `selectionRevision`. Both preflight and final commit check it. Selecting A, then B, then A again invalidates a command prepared for the first A. A saved set is project data and participates in normal revision checking. The multi-object controls transform only selected roots to avoid transforming a child twice. The material editor targets selected solids directly. A pin keeps the object ID, local point, local normal and the captured camera. A shape change marks dependent pins invalid.

### Images and physics across a transaction

The [Workshop](../src/surface/author.ts) accepts a browser file, bounded bytes or a fixed release sample. It validates images and retains their originals in a content-addressed pool. The scene and undo entries hold metadata. The pool binds image lifetimes to retained manifests. A failed stage releases decoded pixels, projections and textures. A successful stage adopts them with the same model commit. The [image lifecycle](assets.md#lifetime-and-recovery) includes the separate IndexedDB ownership rules.

[Simulation](../src/simulation.ts) prepares an immutable run request. A lazy, cancellable worker steps Rapier at a fixed rate while sampling authored drivers. Its result has a transient ID and supplies poses to playback, inspection, selection and capture. The editor checks that ID again when baking. A project change, cancellation or invalidating edit prevents a late result from replacing the current take. The [physics guide](physics.md) describes the authority and invalidation rules. Accepted motion lives in the document and can be evaluated without loading Rapier. A single time evaluator serves playback and export.

## Geometry pipeline

The [geometry guide](geometry.md) covers the pinned [Sculta API](https://github.com/wrong-nebula/sculta/tree/72f85d57e766fcaab7cf7d23e638c77cd653566a), recipe examples and timings. Sculta 0.4.7 has persistent sessions, strict evaluation, checkpoints, invariants, scene exports and binary buffers. The published interface does not expose a typed-array mesh view with the complete material and instance hierarchy. One transferable binary GLB per distinct new definition keeps that structure and avoids JSON triangle arrays and base64 on the geometry path.

The worker retains a WASM engine. Each uncached compile opens a fresh session and frees it in a finally block. This isolates scripts, symbols and rolled-back operations. The document owns transactional history across geometry and all the other project data. Stateful scripts with explicit instances receive a separate in-memory inspection pass. An active hard cancellation or 20-second job timeout terminates the worker. The queue retains unrelated work and a later request creates a fresh worker.

The [assembly](../src/render/assembly.ts) maps canonical source to live assets and stable IDs to transform groups. Shared geometry references are reused across instances. Material-only edits, playback and timeline changes do not recompile solids. The renderer disposes superseded material overrides, unreferenced assets, abandoned staging results and render targets it owns. The resource test in [scale.spec.mjs](../tests/browser/scale.spec.mjs) measures this through the visible About dialog.

## Motion and output

- [evaluate](../src/core/motion.ts) samples keyed channels in seconds, resolves drivers in dependency order and adds procedural offsets. A local transform is `T(position) T(pivot) Rxyz S T(-pivot)`. A separate world traversal composes parents. Drivers and parents each form acyclic graphs. Expressions are limited to the supported track kinds.
- [Authoring](../src/core/author.ts) maps gizmo deltas back through orbit rotations. A keyed axis inserts or updates a key before continuous and driven motion. Transform fields show authored values, so a spinning part's Z field can remain still while its rendered pose turns.
- The editor uses right-handed, Z-up millimetres. Sculta GLBs have their own transforms. An outer +90° X rotation and 1,000× scale converts the whole asset to editor coordinates. Nested translations, instance transforms and geometry pivots remain intact. GLB export wraps the scene with the inverse basis and camera conversion to Y-up metres.
- [The viewport](../src/render/viewport.ts) draws on demand when idle. Separate subscriptions drive the playhead. A depth-tested selection mask keeps the outline at a consistent display width. The lighting rig prefilters procedurally generated softboxes for PBR reflections and uses a variance shadow map. GLB carries [PBR channels and projected coordinates](mapping.md#export-and-limits). The stage and view-dependent polish are local shading.
- [GLB export](../src/render/glb.ts) snapshots geometry and materials, samples motion at project fps, normalizes quaternion continuity and drops constant channels. [Video export](../src/render/video.ts) draws a separate scene at fixed timestamps. [Mediabunny](https://mediabunny.dev/guide/writing-media-files) muxes the [WebCodecs](https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API) output in memory. Encoders vary by platform. Animated GLB is available independently.

## Audio

The [sound architecture](sound.md) follows the same transaction boundary. A physics run writes compact contact evidence beside dynamic poses. The optional sound worker plans discrete attacks and continuous motion, renders original voices or imported clips, and mixes against the camera. One stereo source follows the audio clock. Independent offline jobs deliver stereo PCM to WAV and [movie export](audio-export.md). The [acoustic material guide](acoustics.md) describes the user controls.

The asset manifest also owns recordings. Only original verified bytes persist. The pool bounds resampled mono data independently of textures and history. Acoustic properties, shared profiles and the mix live in the scene. The device context, permissions, meters, events, stems and export jobs stay outside it.

## Browser storage and trust

The project library holds a working copy, an explicit checkpoint and the previous autosave per project. Writes are serialized, and an IndexedDB transaction compares an opaque token before updating or deleting. A second tab with an outdated token must save its work under a new ID. A tab-local pointer remembers the last open project. On navigation the editor tries to retain a pending document in session storage. Image recovery requires an earlier durable write of the bytes. Recovery creates a new copy. Storage quotas, private browsing and an abrupt process exit can prevent this safeguard. Download a project file for durable backups.

Project strings are untrusted data rendered as text. Imports receive new IDs. A source policy blocks external file operations, the Sculta worker receives recipes, and site tools cannot execute scripts, read filesystem paths, select files or retrieve arbitrary URLs. A tool can open the image library, supply bounded image bytes or select the bundled walnut sample. Browser origin isolation, tool permissions and user consent remain important. IndexedDB and permissions can be shared by pages on the same origin. A repository subpath is not an origin boundary. Avoid sensitive projects on an origin shared with untrusted apps.

## Design references

The scene tree and transform inspector keep separate concerns visible, while the timeline uses a shared ruler and aligned property lanes. The approach draws on [Figma's layers and objects](https://help.figma.com/hc/en-us/articles/360039828614-Guide-to-layers-in-Figma), [Adobe's keyframe workflow](https://helpx.adobe.com/after-effects/using/setting-selecting-deleting-keyframes.html) and Three.js [TransformControls](https://threejs.org/docs/pages/TransformControls.html). The implementation and all demo recipes were written for Kinetic Studio.

The host boundary follows the observed document registrar in ChatGPT and Chromium, and keeps the [Community Group draft](https://webmachinelearning.github.io/webmcp/) behind [one adapter](../src/agent/bridge.ts). Existing Ternlet and RG Machines integrations informed the approach to discovery, permission scope and result inspection. Neither is a runtime dependency.
