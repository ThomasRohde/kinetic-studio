# Validation record

This page records observed runs. The [reproduction guide](development.md#test-matrix) separates the store, WebMCP adapter, browser client and desktop hosts.

## Local checks

- 70 Vitest checks passed on Windows. The suite includes real Sculta WASM, source round trips, graph and pose validation, transactions, cancellation, invalid builds, instance transforms, export decoding, documentation fixtures and isolated adapter tests.
- The strict TypeScript and Vite production build passed. The browser suite exercised the production subpath and assets, including a separate WebMCP-disabled browser for direct controls, gizmos, profile edits, material and source workflows, driver links, keyframe dragging, save, recovery and portable import.
- Chrome's native WebMCP interface started from a blank document. [The acceptance journey](../tests/host/journey.mjs) built Atlas in labeled batches, operated the camera and selected the sun through the UI, inspected it through the tools, changed the bore while playing, rejected a stale edit and an invalid cut, undid an agent edit, saved, opened another project, reopened the original and checked the downloaded animated GLB. The production preview reported 41 nodes, 38 valid solids, 13 tracks, 128,248 triangles and five animated GLB channels.
- The video test cancelled an in-progress job and rendered one second. FFprobe decoded 12 H.264 frames at 640 × 444. FFmpeg frame hashes were all distinct. Static GLB, project JSON, PNG and Sculta downloads also passed.
- Atlas's actual triangulated gear profiles were checked at 121 samples over a tooth period for each of the three planets. The [clearance test](../src/examples/planetary.test.ts) compares the minimum sample gaps to a bound on travel between samples. Tidal's [fit tests](../src/examples/wave.test.ts) check spacing, cyclic motion and strict solids. These checks cover specific models and do not certify manufacturing tolerances.

## Host evidence

| Surface           | Observed                                                                                                                                                                                                                                                                                                                     |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Isolated adapter  | Registration, cancellation, fallbacks and tool contracts tested independently of a desktop host.                                                                                                                                                                                                                             |
| Native Chrome 159 | 12 tools discovered. Blank-to-animated-GLB journey passed using Playwright's native WebMCP client. The tool result for inline capture contains a decodable PNG.                                                                                                                                                              |
| Ternlet 1.21.0    | Installed executable, disposable WebView2 profile, MCP 2025-11-25 and native stdio bridge. Local acceptance journey passed including the real GLB download. A separate capture probe found a 256 × 220 PNG wrapped as serialized JSON inside one MCP text block. Use a permitted host screenshot for reliable visual review. |

## Scale sample

One Windows production-preview run in headless Chrome 159 created a parent and 400 cylinders with two distinct recipes, then regenerated one cylinder 104 times through native WebMCP while the parent rotated. Initial batch time was 583 ms. Median edit round trip was 144 ms and the 95th percentile was 257 ms. The two samples showed five GPU geometries, six textures, two active assets and one geometry worker at both ends. There were 106 total compiles, one worker start and zero queued jobs at the end. Undo history reached its 80-entry limit (6,213,683 logical bytes). The [geometry notes](geometry.md) include separate worker-only measurements.

Times include host communication and concurrent UI work. They vary with system load and graphics configuration. This checks resource ownership and queue drainage, not total browser memory or a guaranteed frame rate.

## Scope and limitations

- The solver evaluates specified kinematics. It cannot infer centers, a meshing phase, all collisions, tooth tolerances or loads from a speed constraint.
- The orrery uses illustrative relative periods. The wave sculpture is a choreographed mechanism. Appearance and timing are artistic choices.
- Automatic browser storage can be evicted. Checkpoints, undo and recovery snapshots are local. Keep Kinetic JSON for portability and exact authoring data.
- Browser support for WebMCP and image block delivery varies. Manual modeling requires WebGL 2. Video needs an available WebCodecs encoder, is silent and has a 1,800-frame budget. Extremely fast rotations can alias in sampled formats.
- Source export combines visible scripts into a static snapshot. Explicit instance or transaction scripts may require separate extraction. The [geometry guide](geometry.md#source-export) documents these constraints.
