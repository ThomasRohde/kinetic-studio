# Game Ready · 2.5.0 acceptance record

**23 December 2026 · Studio and Three.js adapter 2.5.0**

[Run Gantry](game-ready.md) · [Engineering ledger](game-ready-ledger.md) · [Release](https://github.com/ThomasRohde/kinetic-studio/releases/tag/v2.5.0) · [Source at release](https://github.com/ThomasRohde/kinetic-studio/tree/v2.5.0)

We used *The Last Shift* to test a complete game integration. The biggest change for this production was removing the game's own geometry merging, animation splitting and collider conversion. On-scene geometry buffers fell **57.10%**. The trade-off is more calls in several views, especially the breaker panel. The optimized 2.4.1 exporter already met the station draw-count goal.

## What was held constant

| Lane | Input | Interpretation |
| --- | --- | --- |
| A | Seven original 2.4.1 articulated GLBs, 24 fps | Archived delivery before any game code |
| B | Same editable sources in the pre-2.5 runtime exporter, full detail, 24 fps and protected owners | Existing batching with a single take and preserved frames |
| C | Original playable build served locally, including its own batching, placement, materials, animation and culling | Actual gameplay baseline |
| D | 2.5 full-detail runtime GLBs with B's protected IDs, balanced sharing and 27 named actions, plus the 2.5 adapter | Compare isolated models against A and B. Compare the migrated game against C. |

The Studio release tag `v2.4.1` is `3b03638`. The original source inventory referenced `a09733c`. We built B from pre-change main `510dd5c` (2.4.1). The old game receipts record the Studio version only. D uses the exporter from `e38c905` and the release adapter and application from `5fe62b4`. The final change protects a shared animation in the legacy player and compacts the native tool descriptions. We rebuilt the private consumer with that adapter. The adapter SHA-256 is `851fe4783dd6cab1c9c08ce054820e0215d6734c0407e2e0de9b1fa193833ac3`. The private manifest was checked before each production lane. All 30 served files in C were also compared with the original game. Only aggregate measurements and original Studio fixtures are shared here.

The viewer, lifecycle tests, matched images and 44 timing traces use the `e38c905` candidate archive (SHA-256 `20ba26f1b45c54f731a5b4c17b8fc00ef6c5fdc61ab7d8579b208831d516f338`). The only changed browser module in the private integration is `motion.js`, which now copies the legacy animation before binding it. The game uses named actions instead of that legacy player. We retained the original measurements and repeated the pose, collision, picking, controls and full campaign checks on the final package.

**Machine.** Windows 11 Home 10.0.26300, Balanced power profile, Intel Core Ultra 9 185H (16 cores, 22 logical processors), 33,752,997,888 bytes RAM, GeForce RTX 4060 Laptop GPU, NVIDIA driver 32.0.15.8157, hardware ANGLE D3D11. Chrome 159.0.8154.113, Three 0.187.0, Playwright 1.66.1, Node 25.9.0. Main measurements use 1280 × 720 drawing buffer, device pixel ratio 1, antialiasing on. The paired game uses its PCF shadows, 2,048 px shadow map, lights, weather, HUD, audio updates and gameplay effects. Software CI timing is excluded.

## Isolated viewer

[All 21 file measurements](game-ready/viewer.csv) · [Absolute and percentage changes](game-ready/viewer-deltas.csv) · [Export receipts by asset](game-ready/transfers.csv)

Each cell lists A → B → D. Counts are per full model, including repeated geometry. The three lanes retain the same 3,257 source entries, 342,299 reported vertices and 305,272 triangles across these seven files. A source entry can be a group or reusable master.

| Model | Draws | Encoded bytes | Unique geometry bytes | D instances |
| --- | ---: | ---: | ---: | ---: |
| Station | 1,649 → 155 → 160 | 1,643,028 → 2,459,152 → 1,961,120 | 485,976 → 2,028,840 → 1,522,328 | 575 |
| Machinery | 732 → 155 → 155 | 1,099,432 → 1,381,596 → 1,264,208 | 524,616 → 1,112,928 → 980,648 | 203 |
| Switchgear | 404 → 83 → 83 | 773,608 → 988,868 → 862,756 | 445,200 → 856,320 → 714,888 | 60 |
| Forest | 16 → 16 → 16 | 19,364,284 → 19,364,284 → 19,402,524 | 4,819,196 → 4,819,196 → 4,819,196 | 0 |
| Equipment | 123 → 28 → 28 | 665,812 → 1,123,176 → 872,376 | 551,592 → 1,071,024 → 817,256 | 14 |
| Actor path | 6 → 6 → 6 | 541,896 → 541,896 → 588,824 | 284,652 → 284,652 → 284,652 | 0 |
| Opponents and weapon | 276 → 103 → 103 | 729,436 → 1,129,540 → 897,232 | 498,432 → 1,000,320 → 750,864 | 93 |
| **Sum** | **3,206 → 546 → 551** | **24,817,496 → 26,988,512 → 25,849,040** | **7,609,664 → 11,173,280 → 9,889,832** | **945** |

D saves 1,139,472 encoded bytes (4.22%) and 1,283,448 geometry bytes (11.49%) versus B, adding five model draws (0.92%). Against A it adds 1,031,544 encoded bytes (4.16%) and 2,280,168 geometry bytes (29.96%) while removing 2,655 draws (82.81%). Merging can duplicate geometry. D's station meets the ≤330 goal, saves 506,512 geometry bytes versus B (24.97%) and costs five draws (3.23%). Machinery saves 132,280 bytes (11.89%) at the same draw count. The two actor files pay for indexed motion without buffer savings.

**A counterexample to using draws alone.** A tight station camera submits 71 calls and 5,916 triangles in A, 29 calls and 30,456 triangles in B, 31 calls and 27,916 triangles in D. Larger batches intersect the frustum even when most of their members would be culled. The near switchgear camera sees empty space in all three runs. Its zeros contribute no positive evidence. [The viewer](../scripts/game-ready/measure.mjs) uses a 52° camera, a hemisphere light and a far or near view at 2.6 or 0.31 bounding radii. The near target is offset −0.34 radii along X.

**Repeated lamps.** One hundred eligible lamps share one draw, 99% below 100 separate submissions. The full fixture adds a protected sign, glass and a mirrored object. Auto uses four draws, 1,236 triangles, 7,696 geometry bytes and 26,736 file bytes with `EXT_mesh_gpu_instancing`. Portable output uses three draws, 1,236 triangles, 66,096 geometry bytes and 86,816 file bytes without the extension. The unit test resolves each of the 100 owners before filtering and checks visibility changes. Choosing by extension support or memory can favor different files.

**Timing caveat.** Per-file export times are one producer reading each, including historical A receipts. B totals 1,822.2 ms and D 2,805.9 ms (+983.7 ms, +54.0%) with extra actions, planning and metadata. One isolated viewer sweep totals 205.7 → 184.8 ms to decode (−10.2%) and 405 → 467 ms through the first completed render (+15.3%). These sums are diagnostics. They do not model simultaneous game load or establish repeatable throughput changes.

## Gameplay timing

[All frame samples, gzip JSON](game-ready/frames.json.gz) · [Individual runs](game-ready/runs.csv) · [Medians and deltas for every metric](game-ready/comparisons.csv) · [Startup readings](game-ready/startup.csv) · [Resource lifetime](game-ready/lifetime.csv)

A deterministic comparison uses 52 fixed steps at 24 Hz, seed 20261222. Nine matched views cover the station, amber-lit cabinet, breaker labels, forest, crane, gate, carried weapon, sights and four opponents. The largest mean absolute RGB error is 0.423 on a 0–255 scale. At most 0.696% of pixels differ by more than 25 in any component. The review found no missing switch, detached load or sight misalignment. Small surface and shadow differences remain. Full-resolution game images and the ending stay with the owner. The [public images](game-ready.md) show the original Gantry fixture.

For timing, each real-time run follows the same camera and pose functions after resetting the scene. The harness pins quality and holds player health above zero to avoid an interrupted trace. It exercises the game update and rendering work for the selected encounter. Actual defeat and normal adaptive play are tested separately. Each run warms for 10 seconds, then records at least 30 seconds in the foreground without screenshots. C/D order alternates per pair. Every scene has three pairs. Station and the four-unit encounter have five because a pilot showed more variation. The two extra pairs are included irrespective of their outcome.

The raw array columns are frame interval ms, CPU time in the render call ms, total sampled CPU time ms, renderer calls and triangles. Render submission includes driver waits. There is no separate GPU timer or per-pass attribution. Calls include work counted by the game's renderer for the frame. The report uses sorted index floor(N × quantile), then takes the median of each run statistic. Long-frame counts use >33⅓ and >50 ms. Percentage change is relative to C, blank for a zero denominator.

All arrows run from C to D. Deltas are absolute and relative to C. Long-frame columns are counts per 30-second sample, using the median across repeats.

| View | Pairs | p50 ms | p95 ms | Δ p95 | p99 ms | Median calls | Δ calls | Median triangles |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Station | 5 | 16.7 → 16.7 | 17 → 16.8 | −0.2 (−1.18%) | 21.1 → 16.9 | 544 → 485 | −59 (−10.85%) | 2,774,002 → 2,732,586 |
| Breaker panel | 3 | 16.7 → 16.7 | 16.8 → 16.8 | 0 (0%) | 16.9 → 16.9 | 256 → 361 | +105 (+41.02%) | 2,438,632 → 2,438,428 |
| Forest approach | 3 | 16.7 → 16.7 | 16.8 → 16.8 | 0 (0%) | 16.9 → 16.9 | 215 → 159 | −56 (−26.05%) | 1,951,036 → 1,931,556 |
| Moving crane | 3 | 16.7 → 16.7 | 16.8 → 16.8 | 0 (0%) | 16.9 → 16.9 | 350 → 360 | +10 (+2.86%) | 2,369,290 → 2,326,026 |
| Weapon sights | 3 | 16.7 → 16.7 | 16.8 → 16.8 | 0 (0%) | 16.9 → 16.9 | 449 → 487 | +38 (+8.46%) | 2,655,288 → 2,651,422 |
| Four opponents | 5 | 16.7 → 16.7 | 16.8 → 16.8 | 0 (0%) | 18.6 → 16.9 | 514 → 560 | +46 (+8.95%) | 2,574,390 → 2,523,182 |

| View | Median submit ms | p95 submit ms | Median sampled CPU ms | Over 33⅓ ms | Over 50 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Station | 6.6 → 3.1 | 10.3 → 5 | 9.9 → 5.4 | 0 → 0 | 0 → 0 |
| Breaker panel | 3.8 → 2.5 | 5.3 → 3.6 | 4.2 → 2.9 | 0 → 0 | 0 → 0 |
| Forest approach | 4.1 → 1.8 | 7.1 → 2.7 | 6.3 → 2.9 | 0 → 0 | 0 → 0 |
| Moving crane | 3.9 → 2.5 | 5.8 → 3.9 | 4.3 → 2.9 | 0 → 0 | 0 → 0 |
| Weapon sights | 4.3 → 3.3 | 7.2 → 5.2 | 6.7 → 5.1 | 0 → 0 | 0 → 0 |
| Four opponents | 5.8 → 3.4 | 9.1 → 5.6 | 9.3 → 5.8 | 0 → 0 | 0 → 0 |

**Outcome.** The 44 timed samples contain 78,961 frames, 39,384 for C and 39,577 for D. Every scene met the p95 release gate of no repeatable regression over 10% and the 5% median target. Five medians were unchanged. The station median improved by 0.2 ms. The frame intervals cluster around 60 Hz. Treat lower CPU times as additional headroom on this machine. Median render submission at the station fell from 6.6 to 3.1 ms (−53.03%) and in the forest from 4.1 to 1.8 ms (−56.10%).

**Outliers.** D station run 5 reached p95 23.1 ms against its paired C run at 16.9 ms. This single run accounts for all nine D intervals above 33⅓ ms, including one at 51.6 ms. The other four D station runs stayed at 16.8 ms p95. C had 57 intervals above 33⅓ ms and three above 50 ms, with a 65.9 ms maximum. C four-opponent runs 4 and 5 reached 30 and 25.6 ms p95. The traces were retained in full. There is no evidence here assigning those spikes to a specific cause. No scene showed repeated D stalls. Peak sampled JS heaps were 183,643,471 bytes for C and 129,361,673 for D.

**Missed target.** The no-increase goal for visible calls was missed in four views. In particular, keeping a larger set of material and interaction owners distinct costs 105 calls (+41.02%) at the panel. The original game's custom geometry grouping was more aggressive. Median submitted triangles decreased in all six views. The forest saved 56 calls (26.05%), exceeding the heavy-scene improvement target. For a draw-limited target, compare a low-draw profile and narrow the protected set only where the consumer permits it.

Three fresh-page and same-context reload pairs produced medians of 1,912.7 → 1,601.8 ms (−310.9 ms, −16.25%) and 1,566.6 → 1,419.9 ms (−146.7 ms, −9.36%) through game initialization. This is a local server with cache prevention and separate browser contexts. C's first start took 5,638.3 ms and D's 2,587.9 ms. These are small samples with startup outliers.

Unique backing buffers on scene geometry, indices, instance matrices and colors fell from 23,483,852 to 10,074,428 bytes (−13,409,424, −57.10%). The four-byte texture source estimate stayed 144,236,544 bytes. These counts exclude off-scene sources, mip chains and driver allocation. They are **not VRAM measurements**. Browser heap peaks are sampled separately in the run data. In five 20-cycle sequences with four instances at a time, disposal returned the renderer to zero geometries and one texture each cycle. This covers the opponent, machinery ZIP, Gantry, repeated lamps and portable lamps.

## Correctness and production

- A separate reference reader used the original articulated GLBs, a standard GLTF loader and mixer. It checked the migrated poses against 3,257 owners at seven phases, 22,799 transforms, 2,800 proxy corners and 56 contact readings. Maximum observed errors were 0.000881 mm, 0.00000392° and 0.000000117 absolute scale against limits 1 mm, 0.1° and 0.0001. All 57 representative ray checks passed, including each interaction, filtered triangles, rigid batches and instances. The cabinet half extents are 0.790, 0.925 and 0.220 m.
- The independent source-evaluator test used 110 crane and gate pose combinations, an attachment, a separate lift clip and four alternating levels. Public tests add 100 loop boundaries, 100 seeded random seeks, overlap rejection, blending, reverse, forced and automatic detail, damaged ranges and incompatible rigs. Four production drones retained independent rotor, optic, lamp and visibility state after one was released.
- An independent glTF validator (2.0.0-dev.3.10) reported zero errors and zero warnings across 21 inputs. Its unsupported-extension information for GPU instancing limits that evidence. Browser rendering, picking and the portable fixture cover actual extension behavior. The 2.4.1 player played an explicitly legacy-compatible 210,385-byte Gantry ZIP. The current player loaded prior Marlow files, an independent clip and all four levels.
- The local game replaced per-owner track splitting, custom static merges, manual collider conversion and raw metadata traversal with the package. Across seven changed integration files the game shrank from 3,123 to 3,004 split lines. Guidance, combat, aim, puzzle rules, saved-state behavior and audio stayed with the game. It still chooses paint, LED states, accessible hit zones and procedural cable offsets. The browser imports 13 adapter modules, 90,700 bytes or 29,033 bytes summing individually gzipped files, reusing Three. The 73,448-byte install archive includes declarations, notices and matching source. No package registry publication.
- Both isolated builds completed the campaign. The final D pass finished four encounters, ten waves, 30 opponents, six repairs, three circuit boards, the ending and restart in 206 seconds using guidance, assisted fire and hints. This is an automated route time. A separate unassisted scoped shot reduced a moving target from five health to one. The harness tracked through the click to avoid a screenshot delay affecting aim. Mouse capture, both button release orders, reload, Escape, blur, refusal, cursor mode, settings, defeat, retry, map, direct breaker operation, optional hints and checkpoint reload passed.
- Additional probes at 1280 × 720 and 1920 × 1080 checked normal and reduced-motion entry, a manual approach from a seeded checkpoint, rejection of 29 A and 13 A, acceptance of 24 A and a genuine checkpoint reload. With separate seeded states the walker stopped at the closed gate and passed the open gate. The full route separately covered the valve, nested crane, generator, transformer replay and wrong attempt, final shield encounter, exit and restart. Full-detail gameplay and switching on the isolated bundle are distinct tests. No audio waveform parity or independent human playtest is claimed.

## Native tools and transfer

[Prompts, discovered descriptions, operations, warnings and redacted results](game-ready/native.json) · [Native journey](../tests/host/game-ready.mjs) · [Collector checks](../scripts/game-ready/native.mjs)

The public production build ran seven separate Chrome contexts with native WebMCP, the existing host driver and 18 registered tools. Each started with an untouched Gantry example. These are scripted tests of ordinary-language scenarios. They measure discoverability of the advertised contract and whether a consumer can execute it. They do not measure an unaided model's choices.

| Request | Revision | Outcome |
| --- | --- | --- |
| Move the trolley and raise the load | 1 | 224,951-byte ZIP. At 0.60 and 0.25, origin [0.632, 1.7625, 0] m, operator [−2.24, 1.20, 0.95] m. The actions section has one row per binding. |
| Lower yard cost while retaining switches and a sign | 1 → 2 | Three trees and 100 beacons. Off → auto changed the GLB from 3,001,332 to 2,941,796 bytes, 28 → 29 draws with 108 instances. Five switches and the sign retained their owners. A memory saving with an extra draw. |
| Check cabinet dimensions | 1 | 224,951 bytes. Center [−1.73, 1.145, 0.85] m matches the visual origin. Dimensions [1.58, 1.85, 0.44] m. |
| Four rotor phases and one independently colored lamp | 1 → 2 | A minimal rotor and LED fixture, 65,052 bytes, four distinct poses and a protected LED. Four actual production instances and material isolation were checked separately. |
| Rebuild without permission, refuse, change revision | 1, 1, 1 → 2 | 224,951-byte results. No bytes returned. The refusal case declines before requesting a range. The scoped collector checks stale access separately. |

The default warning covers viewer lighting and shadows. The yard adds plant, wind and environmental presentation guidance. The Codex in-app browser independently discovered 18 native tools on an earlier local production build before the description compaction. It obtained the project, assets and reusable definitions, estimated and produced a 224,951-byte two-action ZIP, inspected its posed owner, operator point and cabinet, observed denial of a read without authorization and released the job. A Ternlet executable was unavailable. No native Ternlet result is claimed for this release.

The trusted collector ran seven isolated native contexts and 24 checks. Rebuilding the three-action release fixture delivered 230,895 bytes in five chunks with SHA-256 `bad7dc6cfe594bcaa07748cf0eda7bded1e726ea5af21494ddcac34b4fca5bfd`. The receipt is for this artifact. Rebuilding a project in a new session can yield a different identity. A pinned clip, editable file and WAV were separately authorized. Negative cases include missing grant, wrong recipient, changed job or result, offsets and lengths, stale revision, quota, cancellation, corrupted bytes, existing destination, release and lost tab. Expiration, project switches, rights and revocation also have local contract coverage. The bootstrap is compiled only in collector mode.

All seven production GLBs, the machinery ZIP (4,096,369 bytes) and separate lift (114,548 bytes) matched their declared size and SHA-256 without a download event or file dialog. The 19,402,524-byte forest file took 395 chunks. A deliberately lost response resumed at byte 7,618,560 and matched an uninterrupted second collection from that job. Receiver RSS grew at most 7,278,592 bytes over the sampled start, JS heap by 12,658,464 bytes. They are separate measurements. The browser hashes the whole capped Blob. The supported read ceiling is 128 MiB. Resume only works for the same retained result and grant.

## Repeat the checks

Use a clean checkout of the tag, Node 25.9.0 for the local reference setup, installed Chrome, WebGL 2 and FFmpeg. Use PowerShell from the checkout root. An empty npm cache needs `$env:KINETIC_INSTALL_ONLINE = "1"` for the temporary consumer if dependency downloads are permitted. Tests that need native WebMCP require a compatible host. Run the preview in a separate terminal with `npm run preview -- --port 4173 --strictPort` after building.

```powershell
npm ci --ignore-scripts
$env:KINETIC_GANTRY = "1"
$env:STUDIO_CHROME = "chrome"
$env:CHECK_FFMPEG = "1"
npm run check
npm test
npm run build
npm run adapter:pack
npm run adapter:verify -- .test/adapter/gantry.zip --physics
npm run adapter:measure -- .test/adapter/views.json .test/adapter/gantry.zip .test/adapter/lamps.glb .test/adapter/portable.glb
npm run test:game-metrics
npm run build:collector
npm run test:collector
$env:STUDIO_URL = "http://127.0.0.1:4173/kinetic-studio/"
npm run test:browser
npm run test:game-host -- $env:STUDIO_URL
npm run notices
npm run bundle:source
node scripts/verify-distribution.mjs --served --browser
```

Use `npm run test:browser -- tests/browser/game-ready.spec.mjs` for just the inspector. Use `npm run test:game-legacy -- PATH_TO_OLD_DIST` with a trusted built 2.4.1 directory. Follow [the grant examples](game-ready.md#3--collect-the-approved-job) for an explicit CLI denial and a verified collection. `npm run test:game-metrics` recomputes the public run and comparison CSVs under `.test/adapter/stats` from the sanitized raw gzip. CI uses the public examples. The [earlier large assembly procedure](interchange-evidence.md) needs its own pinned input, hardware and output directory.

To verify a private production supply `LAST_SHIFT_ROOT` and `GAME_REFERENCE` to `node scripts/game-ready/reference.mjs`. It exits 2 when unconfigured. The owner's separate recipe uses `pwsh -File .test/gr/repeat.ps1 -Stage prepare` in a new checkout. Run stages `baseline` and `build` with explicit local authorization, start the two local copies and run `verify`, `play` and `measure`. The recipe and its input manifest stay outside Git. The public data allows recalculation without the private game. An unconfigured run cannot establish production success.
