# Validation record

This page records observed runs. The [reproduction guide](development.md#test-matrix) separates the store, WebMCP adapter, browser client and desktop hosts.

## Local checks

- 78 Vitest checks passed on Windows. The suite includes real Sculta WASM, source round trips, graph and pose validation, transactions, cancellation, invalid builds, instance transforms, export decoding, concurrent edits during project switching, documentation fixtures and isolated adapter tests.
- The strict TypeScript and Vite production build passed. All 12 browser tests passed on the local production preview. These exercised the repository subpath and assets, including a separate WebMCP-disabled browser for direct controls, gizmos, profile edits, material and source workflows, driver links, keyframe dragging, save, recovery and portable import.
- Chrome's native WebMCP interface started from a blank document. [The acceptance journey](../tests/host/journey.mjs) built Atlas in labeled batches, operated the camera and selected the sun through the UI, inspected it through the tools, changed the bore while playing, rejected a stale edit and an invalid cut, undid an agent edit, saved, opened another project, reopened the original and checked the downloaded animated GLB. The production preview reported 41 nodes, 38 valid solids, 13 tracks, 128,248 triangles and five animated GLB channels.
- The video test cancelled an in-progress job and rendered one second. FFprobe decoded 12 H.264 frames at 640 × 444. FFmpeg frame hashes were all distinct. A separate full Tidal export yielded 240 distinct frames at 1280 × 720, 30 fps over eight seconds. Static GLB, project JSON, PNG and Sculta downloads also passed.
- Atlas's actual triangulated gear profiles were checked at 121 samples over a tooth period for each of the three planets. The [clearance test](../src/examples/planetary.test.ts) compares the minimum sample gaps to a bound on travel between samples. Tidal's [fit tests](../src/examples/wave.test.ts) check spacing, cyclic motion and strict solids. These checks cover specific models and do not certify manufacturing tolerances.

## Host evidence

The checks below used real host interfaces on Windows. The separate adapter tests exercise discovery, fallbacks and cancellation in isolation. See [image transport and setup](webmcp.md) and the [manual acceptance prompt](agent-guide.md#manual-host-check).

| Host                            | Observed                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ChatGPT desktop, in-app browser | Discovered all 12 tools on a local studio tab. Created [Cobalt](examples/Cobalt.kinetic.json) from blank in small batches using the host-issued WebMCP handles. Parsed the returned JSON string, decoded the PNG block from `scene_capture` and viewed assembled and exploded poses. A tab screenshot showed the controls as well.       |
| Ternlet 1.21.0                  | Installed executable, disposable WebView2 profile, MCP 2025-11-25 and native stdio bridge. The blank-to-GLB journey passed locally and on GitHub Pages. A separate local capture probe delivered the inline PNG as serialized JSON inside one MCP text block. Ternlet's own screenshot tool returned an MCP image block and saved a PNG. |
| Chrome 159                      | The 12 tools were available through Playwright's native WebMCP client with the feature enabled. The blank-to-GLB journey, UI workflows, storage, scale, exports and visual checks passed on the production preview and GitHub Pages.                                                                                                     |

### Cobalt in the in-app browser

After starting playback, the operator orbited the view and selected the sun in the viewport. The agent read that selection, tested an invalid cut, checked that the revision and volume stayed unchanged, then widened the bore during playback. Undo restored the brass finish after a trial change. A one-second interval gave 120° of sun travel, 30° at the carrier and −90° of local travel at each planet, with the ring fixed.

After a save, new project and reopen, the agent checked the hierarchy, materials, motion, selection and camera. A stale export request was rejected. With a fresh revision and UI download confirmation the session produced editable JSON and a 2,247,748-byte animated GLB with 29 meshes and five channels, each with 361 time samples. Chrome imported the JSON on the public site and validated 31 nodes, 29 solids, 12 tracks and 89,076 triangles with zero warnings. A [regression test](../tests/browser/cobalt.spec.mjs) repeats the import and exercises undo and redo with that same file.

![Assembled and exploded Cobalt, captured from the imported document](images/cobalt.png)

## Deployed build

The [Pages workflow](https://github.com/ThomasRohde/kinetic-studio/actions/workflows/pages.yml) runs tests and a strict build on Linux before deploying. Public checks included a fresh load at the repository subpath, the worker and its WASM payload, font and JavaScript chunks, example thumbnails, license texts and all four corresponding-source downloads. The WASM matched the built file byte for byte. The source page and studio archive identified the deployed commit.

## Scale sample

One Windows production-preview run in headless Chrome 159 created a parent and 400 cylinders with two distinct recipes, then regenerated one cylinder 104 times through native WebMCP while the parent rotated. Initial batch time was 583 ms. Median edit round trip was 144 ms and the 95th percentile was 257 ms. The two samples showed five GPU geometries, six textures, two active assets and one geometry worker at both ends. There were 106 total compiles, one worker start and zero queued jobs at the end. Undo history reached its 80-entry limit (6,213,683 logical bytes). The [geometry notes](geometry.md) include separate worker-only measurements.

A separate run against GitHub Pages took 717 ms for the batch, with 125 ms median and 236 ms at the 95th percentile for edits. Resource counts and the history limit matched the preview. Times include host communication and concurrent UI work. They vary with system load and graphics configuration. The counters track resource ownership and queue drainage. Total browser memory and driver allocations were outside this measurement.

## Scope and limitations

- The solver evaluates specified kinematics. It cannot infer centers, a meshing phase, all collisions, tooth tolerances or loads from a speed constraint.
- The orrery uses illustrative relative periods. The wave sculpture is a choreographed mechanism. Appearance and timing are artistic choices.
- Automatic browser storage can be evicted. Checkpoints, undo and recovery snapshots are local. Keep Kinetic JSON for portability and exact authoring data.
- Browser support for WebMCP and image block delivery varies. Manual modeling requires WebGL 2. Video needs an available WebCodecs encoder, is silent and has a 1,800-frame budget. Extremely fast rotations can alias in sampled formats.
- Source export combines visible scripts into a static snapshot. Explicit instance or transaction scripts may require separate extraction. The [geometry guide](geometry.md#source-export) documents these constraints.
