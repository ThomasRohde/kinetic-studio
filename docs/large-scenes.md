# Editing large machines

Search the tree by object name or ID. On a project with more than 160 objects the parent, material, motion and sound source controls open a keyboard-searchable list. It shows both identifiers and names, with an exact ID sorted first. Use arrows, Page Up, Page Down, Enter or Escape. Above 120 rows the tree renders a moving window, as does the timeline above 60 tracks. The track count button switches between the whole score and the current selection. Sound, physics and animation share the same scrolling area.

## What changes during an edit

- A speculative change compiles missing geometry, resolves source and region materials and prepares any new maps. The store still checks the current project, revision, selection guards and deadline before committing.
- Repeating the same definition reuses the geometry and texture pools. Changes that preserve owner IDs, order, hierarchy, visibility, geometry, shared library, image assets and finish bindings can reuse the existing local snapshot. A rename updates the anchor at commit. Changing the transform still changes the world pose and stage bounds.
- Above 255 nodes the editor retains the parent-first order of the hierarchy and the fixed component-local matrices of imported meshes. It writes every live owner and pivot, including the hidden branches. The camera computes the nearest box from a visible mesh list built with the same bindings. Visibility and hierarchy edits rebuild those lists.
- The ordinary studio view can submit repeated opaque rigid parts as GPU instances. Large scenes use the resolved world matrices directly on the remaining meshes. The draw layer borrows buffers and materials only during rendering. Sheared, reflected or degenerate batches fall back to ordinary meshes. Picking, wireframes, export, the selection outline, measurements and physics retain the original graph. This is separate from persistent runtime batching in an exported asset.
- A stationary camera and paused machine need no per-frame draw. Live playback can lower the display pixel ratio and shadow quality on sustained slow frames. Stopping restores quality. This does not change the resolution of the film, still or inspection sheet.
- Use About to check visible triangles, distinct assets, GPU object counts, prepared maps, decoded sound bytes, undo storage and live workers. Counts of GPU objects are not byte estimates. Browser JS heap samples include uncollected allocations and exclude some worker, GPU and native memory.

## Measured editor costs

These are local observations on Windows build 10.0.26300, Core Ultra 9 185H, 33,752,997,888 bytes RAM, Chrome 159.0.8154.110 and ANGLE Direct3D 11 on a GeForce RTX 4060 Laptop GPU. Both production previews used a 1,680 × 990 CSS viewport and a 1,086 × 669 drawing buffer. The input is [R44](production-evidence.md), 3,996 nodes, 918 distinct geometry builds, 640,486 source triangles, six sound sources and Original lighting with bloom. The frozen 2.2 checkout was `7456b2e`. The measured 2.3 build was `9073b00`. Measurements use a new browser context per workload. The CPU sampling profiler was off.

All latency cells give nearest-rank p50 and p95 in milliseconds. In small sets p95 is the slowest observed run. Times include the WebMCP request and reply where appropriate. They do not measure host permission dialogs.

| Task                           |  Count |       2.2 p50 / p95 |       2.3 p50 / p95 |
| ------------------------------ | -----: | ------------------: | ------------------: |
| Import through saved indicator | 6 each | 2,265.96 / 2,592.90 | 2,274.16 / 2,951.81 |
| Replay an archived batch       |     43 |     550.69 / 883.81 |      98.57 / 258.50 |
| Select                         |     12 |     205.61 / 262.04 |      58.71 / 119.15 |
| Rename with inspector          |     12 |     193.10 / 218.30 |       69.75 / 83.86 |
| Rename with selection cleared  |     12 |     149.09 / 154.41 |       50.36 / 60.90 |
| Change position                |     12 |     160.01 / 170.08 |       55.27 / 62.54 |
| Change box dimensions          |      6 |     163.13 / 204.33 |      76.41 / 115.28 |
| Read tree page                 |     10 |       59.44 / 83.29 |       25.53 / 33.49 |
| Read world transforms          |      6 |       52.54 / 56.27 |       18.76 / 20.22 |
| Warm four-pose capture         |      8 |     227.79 / 293.17 |     134.46 / 151.21 |
| Edit through autosave          |      5 |   983.07 / 1,075.78 |     859.62 / 881.59 |

A first single import took 2.417 s and 2.870 s respectively. Repeating six times per version in alternating order gave similar medians with a slower upper tail on 2.3. The first four-pose sheet took 481 and 483 ms. Production startup and cold capture still cost real work. The benefits appear in repeated interaction.

The 4,614 commands took 21.546 and 5.593 seconds summed across batches. The 712-command transaction took 318 and 93 ms. Its undo took 297 and 40 ms, redo 300 and 49 ms. Both replays produced identical nodes, motions, sound, timeline, materials and lighting, including the same 499 archived input differences. Both stored 31,272,853 bytes of replay history.

On a selected object, live DOM elements fell from 16,279 to 2,014, including a change from 7,770 to 41 option elements. At the end of replay, heap readings were 202.42 and 111.13 MB. After the separate editing and playback run they were 128.57 and 75.84 MB. Both freshly loaded projects reported 922 GPU geometries and 13 GPU textures. These point samples are useful for diagnosis. The browser decides when to collect garbage.

Three four-second playback samples yielded **20.75, 19.50, 18.67 fps** for 2.2 and **57.76, 59.00, 58.25 fps** for 2.3. The median of the three high-percentile frame times went from 66.7 to 16.8 ms. These are animation callbacks in the editor on this machine. See [loaded GLBs](interchange-evidence.md) for the separate real-time viewer.

In a fresh context, 2.3 mixed the soundtrack in 4.567 s before motion. The displayed clock then traveled from 0 to 78 with no reversals. Over 78.071 s the browser delivered 3,909 callbacks, averaging 50.07 fps with 16.7 ms median and 33.4 ms p95. The slowest interval was 183.4 ms around the first change from the wide shot to a close-up at 10 s. The independently encoded movie has its own regular clock.

A full repeat after the change to [slow-render pacing](#slow-graphics) recorded 4,012 callbacks at 1,086 × 669 over 78.004 s, averaging 51.43 fps. Every callback retained the original drawing buffer. The editor did not enter the reduced-resolution path on this run. Sound preparation took 4.034 s. Median and p95 stayed at 16.7 and 33.4 ms, with a longest gap of 166.7 ms. The transport reached 78 with no backward movement.

In a separate diagnostic run, `node scripts/production/profile.mjs cuts profile sound` played from zero and then crossed the first cut twice more from 8 seconds. Chrome reported a 141.1 ms long animation frame on the first pass, 16.7 ms of recorded scripting and zero blocking duration. The CPU profile shows mostly idle time across the gap. There was another 83.3 ms callback gap on the second pass and no gap above 60 ms from 9 to 12 seconds on the third. The frozen 2.2 site also showed a 150 ms first-pass gap with `cuts sound`. The cause remains unresolved. Measure exported motion and film timestamps independently of display cadence.

## Slow graphics

The 2.3 inspection tests exposed a separate issue on the Windows Chromium headless shell. While FOUNDRY was moving, controls, tool calls and redraws could queue behind long software draws. Two of the three tests exceeded their 110 s limits. Traces showed the cost across many actions, including a 19.8 s capture. The test workloads, timeouts and renders stayed the same.

Studio now limits pending work when playback has already fallen below full resolution. It checks a single WebGL 2 fence on subsequent animation frames with a [zero-timeout poll](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices). The transport continues and the next draw uses the current pose. A slow draw over 150 ms leaves another 20% of that interval, capped at 64 ms, for input and compositing. A fence is retired after three seconds or on reset. At half scale, two consecutive stalls over 150 ms with the last over 250 ms can lower the live buffer to one third per axis. The shadow map drops to 256 px and glass transmission runs at half of that viewport's resolution. Fast frames gradually restore detail. Stop playback to restore full detail immediately. Only the live editor has these additional limits.

Repeat with [responsiveness.mjs](../scripts/production/responsiveness.mjs) and the [benchmark instructions](benchmarks.md). Same Windows machine, FOUNDRY r7, 1480 × 940 CSS and 910 × 632 initial buffer. Select the focus assembly, play from 1 s, query the scene 18 times at 240 ms intervals after each reply, capture the isolated optics twice at 4.7 s, pause and verify the buffer. Durations start before navigation. The p95 is the slowest of the 18 reads.

| Browser and renderer | Read p50 / p95 | First / second 846 × 610 PNG | Total |
| --- | ---: | ---: | ---: |
| Chromium 161.0.8219.4 SwiftShader, before pacing (`cd2fde6`) | 2,983 / 5,234 ms | 16,053 / 4,085 ms | 84.86 s |
| Same software renderer, with pacing | 138 / 3,201 ms | 2,788 / 965 ms | 26.40 s |
| Chrome 159.0.8154.110 RTX 4060, with pacing | 18 / 31 ms | 1,103 / 59 ms | 12.23 s |

All four software-rendered PNGs shared SHA-256 `92da34c8b37c2b6ff30915efc70c2575d9f079beea8617e3d0f7a7bf91bb8951`. The live width reached 303 px on software and remained 910 px on hardware. The software renderer can still take seconds to respond during startup or shader compilation. This benchmark measures interactivity. Animation callbacks during deferred rendering can outnumber submitted frames.

## Reproduction

Use an untouched copy of the documented R44 portable file. To replay the command stream, also supply a copy of the original batch JSON. The files are private fixtures excluded from the distribution. The runner checks both inputs by SHA-256, imports through the file chooser in a fresh Chrome context, and speaks the registered WebMCP protocol. Each pass writes to its own OUT directory. Start a built preview on the same origin specified in STUDIO_URL.

```powershell
$env:STUDIO_URL = 'http://127.0.0.1:5343/kinetic-studio/'
$env:OUT = '.test/p23/scale'
$env:LEVIATHAN = '.test/p23/reference/kinetic/leviathan.kinetic.json'
$env:BATCHES = '.test/p23/reference/kinetic/webmcp-batches.json'
node scripts/production/profile.mjs replay import cycle

# Supply the address of a frozen 2.2 site as well for six alternating pairs.
$env:BASELINE_URL = 'http://127.0.0.1:5323/kinetic-studio/'
$env:OUT = '.test/p23/paired'
node scripts/production/profile.mjs loads
```

For diagnosis, run the script with only `profile` into another directory. It saves per-operation Chrome CPU profiles, with timing overhead. For the release comparison use the same local build configuration, hardware, browser, viewport, display scale and Original quality, with no simultaneous benchmarks. Repeat against a clean 2.2 distribution. Do not mix the separate profiling run into throughput results.

The replay checks each command group's node and motion counts, exercises undo and redo at the large 712-command transaction, then checks the downloaded document by field. The recorded batches and the archived saved file differ in 499 input floating point literals. Every difference must resolve to the original batch value under the same ID and field. Structural drift, different literals and unexpected numeric differences fail the check. The generated project ID, revision, name, live selection and interactive lens may change.

The import exercise includes 12 visible selections, 12 renames with the inspector open, 12 renames with no selection, 12 moves, 6 box edits, 10 compact tree reads, 6 world queries, a four-pose capture followed by 8 repeats, and 5 saves. The save interval includes the edit and debounce. The engine is sampled for three four-second windows starting from 41 s, after a one-second warmup per window. The separate cycle pass uses an untouched import, clicks Enable sound and Play, records requestAnimationFrame intervals against the displayed transport through the last frame and checks for reversals, stop position and project revision. The isolated browser mutes device output. See the [audio evidence](audio-production.md) for decoded file and listening checks.

See also the [engineering ledger](production-ledger.md) and [runtime and interchange tests](interchange-evidence.md).
