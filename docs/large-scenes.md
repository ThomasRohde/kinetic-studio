# Editing large machines

Search the tree by object name or ID. On a project with more than 160 objects the parent, material, motion and sound source controls open a keyboard-searchable list. It shows both identifiers and names, with an exact ID sorted first. Use arrows, Page Up, Page Down, Enter or Escape. Above 120 rows the tree renders a moving window, as does the timeline above 60 tracks. The track count button switches between the whole score and the current selection. Sound, physics and animation share the same scrolling area.

## What changes during an edit

- A speculative change compiles missing geometry, resolves source and region materials and prepares any new maps. The store still checks the current project, revision, selection guards and deadline before committing.
- Repeating the same definition reuses the geometry and texture pools. Changes that preserve owner IDs, order, hierarchy, visibility, geometry, shared library, image assets and finish bindings can reuse the existing local snapshot. A rename updates the anchor at commit. Changing the transform still changes the world pose and stage bounds.
- Above 255 nodes the editor retains the parent-first order of the hierarchy and the fixed component-local matrices of imported meshes. It writes every live owner and pivot, including the hidden branches. The camera computes the nearest box from a visible mesh list built with the same bindings. Visibility and hierarchy edits rebuild those lists.
- The ordinary studio view can submit repeated opaque rigid parts as GPU instances. Large scenes use the resolved world matrices directly on the remaining meshes. The draw layer borrows buffers and materials only during rendering. Sheared, reflected or degenerate batches fall back to ordinary meshes. Picking, wireframes, export, the selection outline, measurements and physics retain the original graph. This is separate from persistent runtime batching in an exported asset.
- A stationary camera and paused machine need no per-frame draw. Live playback can lower the display pixel ratio and shadow quality on sustained slow frames. Stopping restores quality. This does not change the resolution of the film, still or inspection sheet.
- Use About to check visible triangles, distinct assets, GPU object counts, prepared maps, decoded sound bytes, undo storage and live workers. Counts of GPU objects are not byte estimates. Browser JS heap samples include uncollected allocations and exclude some worker, GPU and native memory.

## Reproduction

Use an untouched copy of the documented R44 portable file. To replay the command stream, also supply a copy of the original batch JSON. The files are private fixtures excluded from the distribution. The runner checks both inputs by SHA-256, imports through the file chooser in a fresh Chrome context, and speaks the registered WebMCP protocol. Each pass writes to its own OUT directory. Start a built preview on the same origin specified in STUDIO_URL.

```powershell
$env:STUDIO_URL = 'http://127.0.0.1:5343/kinetic-studio/'
$env:OUT = '.test/p23/scale'
$env:LEVIATHAN = '.test/p23/reference/kinetic/leviathan.kinetic.json'
$env:BATCHES = '.test/p23/reference/kinetic/webmcp-batches.json'
node scripts/production/profile.mjs replay import cycle
```

For diagnosis, run the script with only `profile` into another directory. It saves per-operation Chrome CPU profiles, with timing overhead. For the release comparison use the same local build configuration, hardware, browser, viewport, display scale and Original quality, with no simultaneous benchmarks. Repeat against a clean 2.2 distribution. Do not mix the separate profiling run into throughput results.

The replay checks each command group's node and motion counts, exercises undo and redo at the large 712-command transaction, then checks the downloaded document by field. The recorded batches and the archived saved file differ in 499 input floating point literals. Every difference must resolve to the original batch value under the same ID and field. Structural drift, different literals and unexpected numeric differences fail the check. The generated project ID, revision, name, live selection and interactive lens may change.

The import exercise includes 12 visible selections, 12 renames with the inspector open, 12 renames with no selection, 12 moves, 6 box edits, 10 compact tree reads, 6 world queries, a four-pose capture followed by 8 repeats, and 5 saves. The save interval includes the edit and debounce. The engine is sampled for three four-second windows starting from 41 s, after a one-second warmup per window. The separate cycle pass uses an untouched import, clicks Enable sound and Play, records requestAnimationFrame intervals against the displayed transport through the last frame and checks for reversals, stop position and project revision. The isolated browser mutes device output. See the [audio evidence](audio-production.md) for decoded file and listening checks.

See also the [engineering ledger](production-ledger.md) and [runtime and interchange tests](interchange-evidence.md).
