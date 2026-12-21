# What changed on a 102-node rig?

Kinetic Studio 2.2 used **42–48% fewer authoring bytes** on this task, kept all 90 sound cues and returned four views without changing the project's camera. The amount saved depends on what the author already grouped in 2.1. Counting commands gives a smaller improvement of 13–15%. Both versions can apply the entire rig atomically.

[Reproduce the runs](#reproduction) · [Interactive results](#sharing-the-viewport) · [Host checks](validation.md#host-compatibility) · [Showcase](metamorphosis.md)

## Equivalent work

The 2.1 agent report predicted 40–60% less overhead. To test that prediction, the [comparison script](../scripts/articulation-benchmark.mjs) builds a fresh bank of twelve animated mechanisms using native WebMCP. We had the review and engineering handoff. The original model and its tool transcript were unavailable. Our fixture has 102 nodes and 82 solids with 12,324 triangles. The report described 12,312 triangles and eight revisions. The test deliberately constructs the whole fixture in one revision.

All sizes below are bytes. Commands are minified UTF-8 JSON for the command array, excluding the envelope, project stamp and transport. Discovery counts the entire returned list. Inspections count reserialized JSON over all pages. File size is the downloaded document. These measurements say nothing about model tokens, reasoning time or the time spent designing a mechanism.

| Equivalent operation | 2.1 inline | 2.1 grouped | 2.2 |
| --- | ---: | ---: | ---: |
| Commands in one `scene_apply` | 157 | 161 | 137 |
| Command bytes | 50,556 | 45,001 | 26,066 |
| Finish definitions, including repeats | 5,812 | 287 | 287 |
| Repeated finish definitions alone | 5,525 | 0 | 0 |
| Scalar / vector tracks | 41 / 0 | 41 / 0 | 5 / 12 |
| Authored keys | 410 | 410 | 85 |

2.1 already supported a `finish` command for a list of IDs. We applied and validated that alternative, undid it, then applied the inline version for the remaining measurements. 2.2 names four finishes, assigns them to six geometry owners and lets their instances inherit. The timeline moves for 4.6 s, holds for 2.8 s and reverses over 4.6 s. Vector positions and a return interval remove most of the repeated keys.

| Inspection or output | 2.1 | 2.2 | Change |
| --- | ---: | ---: | ---: |
| Default summary pages → compact tree | 12,630 in 4 calls | 5,879 in 1 | −53.5% |
| Summary with limit 100 → compact tree | 11,443 in 2 calls | 5,879 in 1 | −48.6% |
| Motion list → motion summary | 25,871 | 3,665 | −85.8% |
| Detailed sound sources → compact sources | 14,968 | 2,526 | −83.1% |
| Saved project | 56,793 | 35,517 | −37.5% |
| Discovery, 18 tools in each version | 19,543 | 22,603 | **+15.7%** |

The summary requests cover the same objects but intentionally omit detail. Full profiles and keys remain available on demand. 2.1 already abbreviated sufficiently long arrays. The ten keys per scalar lane here fell below that threshold. Changes to tool descriptions and input schemas cost 3,060 additional bytes per full discovery.

**Equivalence checks.** All 1,020 world matrices matched element for element at ten sample times including the hold, return and seam. All 90 trigger source IDs matched. The largest onset difference was under 2 × 10⁻¹⁵ s. The four per-channel RGB root-mean-square errors against the earlier views were 0.80, 0.63, 0.56 and 0.77 on a 0–255 scale. These are sample comparisons. They cannot establish that every pose or pixel matches.

## Seeing four sides

Chrome 159.0.8154.110 on Windows ran the [published 2.1 build](https://github.com/ThomasRohde/kinetic-studio/tree/5df2f22) and the local 2.2 production build with separate disposable profiles. We measured wall time from the test client through receipt of inline PNGs. Each cell was 384 pixels wide at t = 6 s. The sheet used two columns, matching the old lens, with fitting and labels off.

| Operation | 2.1 | 2.2 |
| --- | ---: | ---: |
| First picture, one cold observation | 44 ms | 314 ms |
| Warm single, median of five | 26 ms | 21 ms |
| Four views, calls / camera edits | 8 / 4 | 1 / 0 |
| Four views, median of five including edits | 210 ms | 31 ms |
| Four views, image calls alone, median of five | 116 ms | 31 ms |

The 2.1 sequence set the camera before each capture and ended at the left view. Restoring it would cost another edit. On 2.2 a cold request builds a separate renderer and copies a snapshot. Later views reuse the renderer, model and, at the same pose, shadow map. Latencies depend on drivers, scheduling and host transport.

## Sharing the viewport

**The largest interaction change was where the camera ended up.** In Ternlet, a drag that turned the view 51.73° alone turned it just 30.22° with concurrent tools in all nine 2.1 trials. In Chrome, 42.15° fell to 12.89–18.39°. With 2.2 all 18 concurrent drags matched their respective no-tool angles. The predicted rotations from the drag distance and CSS viewport height were 51.69° and 42.15°. Selection and document revisions held throughout.

In 2.1 timed snapshots wrote a temporary lens into the viewport and used synchronous PNG encoding. 2.2 keeps a separate [photographer](architecture.md#rendering-and-photography) and protects camera edits against live navigation. On a cold request during active movement Studio can postpone GPU startup for up to 1.5 s after taking the snapshot. A warm request skips that delay.

### Paired runs

The [drag journey](../tests/host/orbit.mjs) used Aria’s 631 nodes on the deployed 2.1 site and a local 2.2 production preview. Gesture measurement began after the instrument loaded and saved. Lazy resources such as the sound module could still incur network cost on 2.1. Each host got three fresh runs per build, alternating order within pairs (old first, new first, old first). Ternlet 1.23.2 had a 1020 × 785 viewport at device scale 1.5 in Edge WebView2 159. Headless Chrome 159.0.8154.110 used 1540 × 940 at scale 1. Timings are comparable within a host. Background load, compositor behavior and transport differ across hosts.

After 20 warm-up moves, each measured drag used 64 moves along a curved path ending 74 CSS pixels to one side. On move five, the concurrent pass started a world query for 100 nodes, scene validation, a 384-pixel capture at 1.55 s, a 28-tooth gear evaluation and a 40-event sound query. The first inline capture was cold. Sound-on passes used genuine enabled playback in a muted test environment.

Milliseconds, 2.1 → 2.2. Each cell is the median of three per-drag statistics. Frame gaps measure browser animation callbacks. Input delay measures the time from the pointer event's timestamp to its next animation callback. Both are proxies. Neither measures pixels reaching the display. Capture includes the host round trip and can finish after release.

| Host | Drag | Gap p95 | Input p95 | Worst gap | Capture |
| --- | --- | ---: | ---: | ---: | ---: |
| Ternlet | Paused | 19.5 → 17.2 | 13.9 → 12.0 | 27.9 → 17.9 | — |
| Ternlet | Paused + tools | 32.9 → 36.6 | 25.4 → 22.9 | 105.2 → 48.5 | 103 → 481 |
| Ternlet | Playing | 18.0 → 17.1 | 14.0 → 11.8 | 19.3 → 17.9 | — |
| Ternlet | Playing + tools | 29.0 → 27.9 | 24.2 → 13.3 | 84.2 → 53.1 | 110 → 91 |
| Ternlet | Sound on | 18.2 → 17.6 | 26.5 → 12.0 | 20.6 → 18.4 | — |
| Ternlet | Sound on + tools | 29.1 → 28.2 | 25.4 → 13.9 | 87.1 → 48.7 | 104 → 90 |
| Ternlet | Paused afterward | 17.7 → 17.6 | 12.7 → 12.5 | 25.6 → 18.3 | — |
| Chrome | Paused | 28.1 → 17.7 | 27.7 → 11.4 | 29.5 → 18.7 | — |
| Chrome | Paused + tools | 34.9 → 32.6 | 27.2 → 12.4 | 95.5 → 60.2 | 131 → 1,425 |
| Chrome | Playing | 18.2 → 17.9 | 12.6 → 11.0 | 19.5 → 18.7 | — |
| Chrome | Playing + tools | 29.2 → 30.0 | 26.1 → 21.0 | 74.4 → 54.2 | 154 → 135 |
| Chrome | Sound on | 18.7 → 17.4 | 28.7 → 11.0 | 36.6 → 18.5 | — |
| Chrome | Sound on + tools | 21.1 → 26.4 | 36.7 → 19.3 | 88.8 → 53.7 | 172 → 103 |
| Chrome | Paused afterward | 25.3 → 17.4 | 25.1 → 12.0 | 27.9 → 21.6 | — |

- Across all measured drags, main-thread long tasks fell from 9 to 1 in Ternlet and from 10 to 3 in Chrome. The worst single observed gaps changed from 112.4 to 74.1 ms and 103.9 to 63.8 ms respectively.
- The median cold worst gap fell in both hosts. Ternlet's cold p95 gap increased. Chrome's p95 gap increased in both warm concurrent playback passes. The application still shares a GPU with the new renderer.
- Cold capture latency was variable, especially in Ternlet (453–1,439 ms in 2.2). From mouse-up to completion of gesture recording and the entire cold tool sequence, median outstanding time was 7 → 9 ms in Ternlet and 7 → 583 ms in Chrome. This is a deliberate latency trade for a human drag.
- Median time from enabling sound to observing a ready mix changed from 1,514 to 1,535 ms in Ternlet and 1,832 to 1,530 ms in Chrome. The test polls every 120 ms. These small samples cannot diagnose another host or establish that intermittent lag has disappeared.

### Draws, sustained work and memory

A [separate instrumented run](../scripts/perception-load.mjs) counted main-document WebGL submissions on frames that drew something. Median draws per Aria frame fell from 1,806 to 358 during paused orbit and from 1,806 to 546 during playing orbit. The viewport reuses unchanged poses and shadows and batches compatible repeated opaque parts. The drawing counters themselves can slow a busy frame, so the timing table uses the uninstrumented renderer.

With the 404-node [showcase](metamorphosis.md) playing, each of six rounds read 300 tree rows and 100 world poses, searched the whole assembly for moving mesh pairs at one of four times and requested a 12-cell PNG. No edit was made. The session stayed in playback. We split the mesh checks by time to respect the box-test budget.

| Measured work | Result |
| --- | --- |
| Tree / world | 55–121 ms / 63–107 ms |
| Moving mesh check | 863–1,333 ms per pose |
| 3 views × 4 times at 340 × 264 per cell | 882 ms cold, 181–242 ms warm, 1,059,399 bytes per PNG |
| Callback gap | p95 16.8 ms each round, maximum 133.3 ms cold and 16.9 ms warm |
| Main JS heap after requested collection | 21.60 MB before, 22.55 MB after round one, 22.63 MB after round six |
| Main backing storage | 4.90 MB throughout, rounded to hundredths |

The photo worker retired after 45.0 s idle and the next capture returned an image. Heap numbers exclude other processes, worker heaps, native memory and GPU allocations. The short run tests reuse and retirement, with no claim about indefinite sessions.

**Sound profiling.** During development a controlled local comparison on the same early 22 s showcase score isolated a long tail of near-silent SDT surface voices. Synthesis took 24.93 s before and 6.42 s after the numerical change, including 19.09 → 2.54 s in the surface pass. Both mixed PCM channels matched sample for sample. This diagnostic observation used a development score and a local timing harness. Use the [repeatable end-to-end sound test](sound-performance.md) below for the finished project.

On the finished continuous-camera gallery project, the packaged audio test in Chrome 159 on a Core Ultra 9 185H rendered 1,056,000 stereo frames in 2.52 s with 27 peak voices, 371 triggers, 17 continuous sources and zero dropped events. Gesture to ready took 2.83 s. Muting released the audio worker and its 8,448,000-byte playback buffer. The WAV from a fresh file import matched a fresh WebMCP construction byte for byte. The nine-shot movie has its own moving listener and a different mix.

## Reproduction

Use [Node, Chrome and the pinned dependencies](development.md) on a machine with WebGL 2 and native browser WebMCP. Serve independent production directories built from the [2.1 tag](https://github.com/ThomasRohde/kinetic-studio/tree/v2.1.0) and the 2.2 checkout. For each, run `npm ci --ignore-scripts`, `npm run build` and `npm run preview -- --port 5201 --strictPort`, substituting port 5202 for 2.2. Keep both previews running. The recorded comparison used Pages for the 2.1 leg. Using a local build from the tag keeps that baseline available after the public site changes. Run the scripts below from 2.2, keeping the baseline and candidate fixture in the same output directory.

```powershell
$old = 'http://127.0.0.1:5201/kinetic-studio/'
$new = 'http://127.0.0.1:5202/kinetic-studio/'
$env:STUDIO_CHROME = 'chrome'
$env:STUDIO_OUT = '.test/comparison'
$env:STUDIO_URL = $old
node scripts/articulation-benchmark.mjs --legacy
$env:STUDIO_URL = $new
node scripts/articulation-benchmark.mjs

$env:STUDIO_OUT = '.test/load'
$env:STUDIO_URL = $old
node scripts/perception-load.mjs --legacy
$env:STUDIO_URL = $new
node scripts/perception-load.mjs --idle
node scripts/sound-performance.mjs --examples-only --package public/examples/metamorphosis.kinetic --out .test/sound-kestrel.json
```

The [Chrome orbit launcher](../scripts/orbit-benchmark.mjs) and the installed Windows Ternlet bridge can run the same read-only activity. Use separate runs and fresh output names. For the paired table repeat three times in the order above. Keep other GPU jobs idle. Run the Ternlet command only on a machine with Ternlet installed. It creates a separate profile and closes that test instance.

```powershell
$env:STUDIO_URL = $old
$env:STUDIO_OUT = '.test/old-1'
node scripts/orbit-benchmark.mjs
pwsh -File scripts/ternlet/host.ps1 -Url ($old + '?example=aria') -Journey tests/host/orbit.mjs

$env:STUDIO_URL = $new
$env:STUDIO_OUT = '.test/new-1'
node scripts/orbit-benchmark.mjs
pwsh -File scripts/ternlet/host.ps1 -Url ($new + '?example=aria') -Journey tests/host/orbit.mjs
```

Inspect `baseline.json`, `candidate.json`, the PNGs, `*-load.json` and each `orbit.json`. Results come from the tool layer the script exercises. They do not predict how any provider selects or calls tools.
