# Release validation · Kinetic Studio 2.3.0

**Production & Precision** is a local release candidate on `codex/kinetic-studio-2.3`. The benchmark machine now goes from the editable file to a finished movie and a separately playable game package in Studio. The strongest evidence is the decoded media, the loaded meshes and the measurements recovered after cancellation. Normal use still depends on the browser, local storage and the graphics driver.

[Findings and tests](production-evidence.md) · [Reproduce the measurements](benchmarks.md) · [Engineering log](production-ledger.md) · [2.2 record](validation-2.2.md) · [Release notes](release-notes.md)

## Inputs and method

At intake the checkout, main, the [2.2.0 release](https://github.com/ThomasRohde/kinetic-studio/releases/tag/v2.2.0) and its tag agreed on `7456b2e`. I inspected the published application in the Codex in-app browser, then ran 2.2 and candidate production builds at separate loopback origins. The [paired workload](large-scenes.md) used the same Windows 10.0.26300 host, Core Ultra 9 185H, 33.75 GB RAM, Chrome 159.0.8154.110, RTX 4060 Laptop GPU and ANGLE D3D11. The editor measurements used 1,680 × 990 CSS pixels, the independent player 1,920 × 1,080. Software graphics, native host and CPU profiling measurements are separate.

- **Antigravity.** The detailed operator report gave the product 91/100 after a 60,176-triangle, 37-node, 23-solid build. I could inspect the report and reproductions. No editable character accompanied it. All new operator measurements belong to original models, including [FIELD UNIT](field-unit.md) and [FOUNDRY](foundry.md).
- **SALVAGE.** I reviewed the modelling and performance records, batches, validation inputs and results, gallery, film frames and the derived Three.js assets. Tests used independent hashed copies. The editable source was BWE-09 revision 44, format 3, with 3,996 nodes and 169 motion definitions. The clearance record was from revision 45 after a reopen. Its free camera differed. A new import creates its own identity and starts at revision zero. The [evidence matrix](production-evidence.md) records the source digests.
- Only the private copies entered the benchmark. Both originals stayed outside the test code and release package. Screenshots, studies, media and the [review page](#checks-and-reproducibility) with private comparisons stay in local ignored storage. The nine editable gallery projects can be opened without these inputs. The three new film renders are separate review deliverables. [Recipes](showcase.md) reproduce them from the included projects.

## What failed and what changed

| Finding | Interpretation and decision | Evidence |
| --- | --- | --- |
| Long wait during a 40-segment shell cut | The old worker had a timer. It began after dispatch. Queuing, successive compiles, staging and waiting for host review could extend the user's wait. The exact original cause remains unknown. Deadlines now include queuing and startup, with separate whole-batch and transaction budgets. | [Worker lifecycle](architecture.md), [limits](geometry.md), [real interruption](../tests/browser/source-23.spec.mjs). The similar shell finished in 40 ms. A heavier cut with a 30 ms deadline stopped at 31 ms, 56 ms round trip. A box succeeded on the replacement worker. |
| White helpers, faceting and unassigned materials | Unhidden boolean inputs can render. Uncolored parts are sometimes intentional. Expose both facts, keep the solid intact, compute display normals at the chosen crease and bind named finishes per region. | [Profiles](profiles.md), [surface accuracy](precision.md), [shared finishes](material-regions.md). FOUNDRY has 281 rendered regions in 58 solids. On the loft, mean display-channel error fell from 3.1290 to 0.4605 with identical positions. |
| Repeated source and manually solved mechanisms | These were authoring gaps. Linked masters expand with deterministic IDs. A graph of attachment frames, aims, two-bone chains, hydraulic links and routed cables evaluates at the requested time. | [Assemblies](assemblies.md), [mechanics](mechanics.md), [source corrections](field-unit.md). A 4,356-object bank propagated 144 indicators in 135 ms. The hoist test paid out 30 mm and turned the drum 143.23945°. |
| Slow edits with thousands of solids | Hierarchy traversal, repeated preparation and long lists were measurable costs. Reuse unchanged scene bindings, pool surfaces, bound rendered lists and draw eligible repeated rigid parts together. | [Paired runs](large-scenes.md). 43 batches, 4,614 commands, 21.546 → 5.593 s summed. Selection p50 206 → 59 ms. Warm sheet 228 → 134 ms. Median import stayed near 2.27 s and the high tail grew. |
| Interference ceiling and lost work | The cap bounded a foreground query. Crossed teeth, blocked shafts and misrouted lines were real modelling faults. Preserve witnesses, partition the heavy study and checkpoint its exact requested samples. | [22-request replay](benchmarks.md#editing-and-validation). Cancelled at 98 readings, reloaded and resumed. 5,557,429 solid comparisons in 170 chunks. 1,241 pair and 184 ground readings reproduced exactly in 40.019 s including reload. Minimum gap 1.999998 mm. No missing or unresolved samples. |
| Whole-rig sampling guard | The old cost model charged 3,996 nodes per knot. Only 132 local nodes and a camera needed sampling. Preserve descendants, reversals, signed angular travel and pivots, then fit and reload the tracks. | [Sparse animation](interchange-evidence.md). All 151 changing tracks survived. The test integrates rotations as well as comparing poses. |
| 1,800-frame ceiling and viewport-dependent composition | The frame cap was a safeguard. Deriving final composition from editor dimensions made the same authoring instructions produce different movies. Set a real output frame, stream encoded data and regulate encoder pressure. | [Camera comparison](../scripts/production/compare.mjs). A fixed width gave heights 788 and 1,236 in 2.2. Both 2.3 movies decoded to 1,280 × 720 with all twelve frames identical between runs. |
| Suspected sound threshold | 2.2 counted dry voice duration. Seven sources at 68 s fitted, seven at 69 s crossed 480 voice-seconds. The new mixer carries synthesis state, filter history and delays across blocks. | [Audio audit](audio-production.md). Six, eleven and sixteen voices completed, up to 2,496 voice-seconds. Different block sizes gave identical float channels and each source contributed. |
| Completed file not delivered | Application completion and browser download are separate events. The editor retains results and offers redelivery. A host timeout before invocation is outside the site. | [Jobs](production.md). Identical 113,084,264-byte master on retry. Interrupted save, project switch, stale result, expiry and release exercised separately. |

## Direct LEVIATHAN delivery

The editor read the hash-checked copy through a file chooser. At 1,630 × 1,010 the normal-profile production pass through the Export dialog recorded these local times. Wall time includes collecting the file. The times are observations of complete runs.

| Delivered by the editor | Bytes | Job | Through delivery |
| --- | ---: | ---: | ---: |
| 78 s, 1,920 × 1,080 MP4 at 24 fps with the six-source score | 113,084,264 | 28.965 s | 30.123 s |
| 9–11 s, 3,840 × 2,160 MP4 at 24 fps | 10,053,472 | 3.633 s | 3.903 s |
| 48 kHz stereo WAV | 14,976,044 | 4.988 s | 5.855 s |
| Full animated GLB, requested 24 fps | 12,196,176 | 2.148 s | 2.447 s |
| Game ZIP with levels, metadata and collision | 49,214,282 | 3.395 s | 3.941 s |

The movie used origin-private file storage and the shorter UHD cut used the memory path. FFmpeg and ffprobe decoded 1,872 and 48 frames respectively. The master had 12 picture cuts, no equal adjacent frames, a maximum timestamp rounding error below 0.000334 ms and 78.000 s of picture. AAC included 768 tail samples, ending at 78.016 s. The WAV contains 3,744,000 stereo frames. The original six-source PCM matched 2.2 byte for byte. Of 26 timing windows, two were silent and all 24 active windows measured zero lag. The movie measured −18.8 LUFS and −5.5 dBTP. I inspected decoded frames and listened from the silent lead-in through the tail.

The independently loaded runtime retained all 3,735 owners, 640,486 source triangles and 17 finishes. Full-detail overview draws fell from **3,735 to 510**. On the same player the supplied external grouping took 565. The native articulated version measured 42.66 fps and both grouped versions reached 60.00 fps on this host. The units matter. The optimized buffers grew from 8.13 to 13.57 MB in exchange for fewer submissions. Medium kept 586,270 triangles and Distant 477,340. The collision pass used 3,735 box proxies, including 3,494 moving. Use [the player](runtime.md) to select original parts, change level and inspect metadata.

The delivered rig and a separate motion take from a fresh import were compared at 447 times including authored keys, extrema, random seeks, returns and both boundaries. Worst world origin error was 0.011682 mm and rotation error 0.002500°. Across 890,736 vertices at four instants the maximum position difference was 0.027647 mm. The independent camera check measured 0.022388 mm and 0.000223°. See [budgets, signed turns and images](interchange-evidence.md#pose-and-mesh-parity). The external player rejected an unrelated rig, accepted the matching GLB and ZIP, retained part selection across level changes and played the separate take.

The clean excavator kept its original keyframes and finishes. A separate [weather study](benchmarks.md#separate-derivatives) changed 14 named surfaces with repeatable seeds and used six matching lenses at each of three ages. The solver comparison used a separate instrumented boom path. It retained the circular wrap and derived the moving lengths from the endpoints.

In **After the last shift**, I combined the abandoned finish with five more drives from the original history, keeping all six final sources intact. The second full movie used the registered export tools and the editor's download controls. The 1,872 frames retained the same 12 cuts. Decoded AAC and the independently delivered eleven-source WAV agreed at all 670 active timing checks with zero lag and no channel skew. The mix measured −18.4 LUFS and −5.0 dBTP. The extra voices are most distinct during spin-up. They blend into the sustained mechanical sound later in the film.

## Host compatibility

The Codex in-app browser supplied real tool inventories and real host-issued handles. I opened the published baseline and successive local builds, read the current schemas and fetched new inventories after navigation. In the authoring sessions I used only the 18 registered site tools and visible controls, including file pickers and downloads. Engineering fixtures separately import source and call test harnesses.

| Exercise | Observation |
| --- | --- |
| [FIELD UNIT](field-unit.md) from a blank document | Seven committed revisions, portable save, actual UI import into a second session, then sixteen more revisions under the new stamps. A duplicate definition failed with the previous revision intact. Eleven final scoped edits cleared 15 warnings with the triangle count unchanged. The shipped gallery project is the final download, SHA-256 `f8f7089d3998f08fdce76775ffa8f5435dc72e33dd46d22f6db5a1a52824e9f9`. |
| [Assembly recipe](assemblies.md) and moving hoist | Inspected master and occurrence, overrode and detached, then repaired an ambiguous source edit by scoping it to the right definition. A separate 106-object hoist reached [80, 0, 64] mm with zero reported endpoint residual. Export and fresh-context import retained motion. |
| [Pressure gauges](agent-guide.md#check-two-pressure-gauges) | Estimate and dry run kept revision 0. Six commands created revision 1. Inspection showed both bezels, a saved measurement returned 8.000001 mm twice and the job was released. |
| RIGGER in motion | Captured 61 dipper solids against 350 context solids at two angles and times. Ran a validation job, cancelled at 180 of 841, resumed the same job, retrieved a page and checked the delivered 841 readings. A separate 420-frame movie completed in the host. Playback and revision survived. |
| [Human edits](../tests/browser/collaboration-23.spec.mjs) | In Chrome, orbit, playhead, selection, material, assembly master, driven ratio and project switch each protected human intent against a stale operation. Playback ticks alone did not invalidate the interactive clock guard. |
| Timed geometry | A deliberately short 5 ms deadline gave a startup timeout at 14 ms, application completion at 16 ms and a 1,966 ms host round trip. A new box succeeded in 191 ms application time, 1,981 ms through the host. The site cannot time an approval it has yet to receive. |
| [Ternlet 1.26.3](../tests/host/production.mjs), disposable Windows profile | Native bridge listed 18 tools. Using read calls, verified the job example stamp, three robot assembly definitions, seven constraints and six canopy regions. The host supplied separate text and 720 × 640 PNG blocks. All 20 pair tests were clear and eight skid samples grounded. Gaps at 8.68 s were 0.020 mm for each pad and 0.020003 mm at the palm. The live clock advanced from 2.517 to 3.167 s. Project, camera and selection stayed intact. No external writes were requested. |

The editor works without site tools. Manual browser tests deliberately disable them. File delivery, sound activation and external agent approvals stay with the host and person. The Antigravity 45-minute grant expiry was not reproduced. Historical Ternlet and ChatGPT desktop results are in [2.2 host evidence](validation-2.2.md#host-compatibility). No test in this release grants write permissions to an external client on behalf of the user.

## Compatibility and sound

[Migration tests](../tests/browser/migration.spec.mjs) cover historical Cobalt, the original Aria media, the R44 field project, a procedural scene, malformed input and recovery after interruption. Merely viewing an existing record preserves its saved bytes and token. Opening a portable file creates a copy. Using production features promotes that copy to format 4 and retains the original. The field test preserved 3,996 nodes, 169 motion definitions, 17 finishes, six sources and 78 seconds across storage and portable round trips. Older readers cannot open v4. The [migration guide](migration.md) explains how to preserve a compatible copy.

I independently decoded the retained movies and a fresh set of 2.3 exports at 1,920 × 1,080 and 60 fps. All 281 timing windows in each set measured zero lag and zero channel skew. These are sample peaks on the film projects, distinct from the ordinary gallery listener position.

| Film | Frames | Windows | WAV peak | AAC peak |
| --- | ---: | ---: | ---: | ---: |
| [Aria](aria.md) | 1,440 | 76 | 0.857727 | 0.866845 |
| [Cascade](cascade.md) | 900 | 10 | 0.345947 | 0.341053 |
| [Metamorphosis](metamorphosis.md) | 1,320 | 195 | 0.734619 | 0.716510 |

Kestrel retained its motor-only score. Its WAV and Cascade's matched the earlier masters. The new Aria file differed from the archived 2.1 film WAV. A fresh export on frozen 2.2 matched 2.3, both SHA-256 `0d18adc4e4ad2446f2922c914a9989cbe0137d49655c1d2fce44bcde94abd88f`. The [independent SDT rebuild](sdt.md) with Zig 0.14.1 reproduced the 32,366-byte module, SHA-256 `56a2605bc3d93799a932c57dd018bdae8b2f46d9fad8992f156c2d9bd26c0676`.

The [new demonstration films](showcase.md) contributed 480 FIELD UNIT, 420 RIGGER and 600 FOUNDRY frames. All 96 trigger windows aligned with independent WAV exports at zero measured sample lag. I checked the compositions and listened to the mixes, raised two quiet scores and tied a friction source to the instrument needle. The [eight friction strokes](audio-production.md) were each auditioned separately. Output and monitor use the same material responses. The browser remains responsible for codec choice. The [Opus decoder comparison](audio-export.md#checking-a-finished-film) records the independent cross-check.

## Checks and reproducibility

The [reproduction guide](benchmarks.md) separates the public commands, private fixture switches, media verification and performance work. The original 2.2 checkout passed type check, production build, 257 tests and 44 installed-Chrome browser checks with independent decoding.

| Candidate run | Result |
| --- | --- |
| `npm run check` and `npm run build` | Passed. Production editor, worker chunks and independent runtime were built under `/kinetic-studio/`. |
| `npm test` | 500 passed, two opt-in cases skipped. With the private input and delivered files enabled, 502/502 in 68 files. |
| `npm run test:browser` with FFmpeg and the private migration | 73/73 on Chrome 159 in 6.7 min. 73/73 on the pinned Chromium headless shell in 11.2 min. |
| `npm run notices`, `npm run bundle:source` and [distribution verification](development.md#check-a-local-release) | Notices reproduced without drift. Eleven source archives including meshoptimizer, 106 static payloads compared via HTTP. Eleven Chrome downloads matched SHA256SUMS. The app archive matched the packaged commit. |

The initial local preview expanded a 10,339-byte source archive to 71,680 bytes because the server applied HTTP decoding. The preview now serves source as downloadable gzip files. The added check first failed on the old preview and passed on the same bundle served with the fix. CI checks the archive list, notices and digests before staging. Browser delivery on a published host still requires a separate check.

On the review machine, open `.test/p23/review.html` to play the five movies, inspect all nine sets of comparisons, listen to the different scores and follow the direct file links. The review test decoded 72 distinct images and loaded metadata for nine movie and audio players. It also played and sought in every movie and checked responsive views down to 320 CSS pixels. Private files are excluded from Git and from the static distribution.

The first candidate run on Chromium's software renderer passed 71 of 73 tests. Two inspection timeouts were real responsiveness failures. The [pacing change](large-scenes.md#slow-graphics) reduced FOUNDRY median query latency from 2,983 ms to 138 ms and retained exactly the same four PNG hashes across both builds. Individual timeouts, content and required interactions are unchanged. During the repeat on hardware the 78-second LEVIATHAN cycle averaged 51.43 callbacks/s at full buffer size. A first-cut pause is still sometimes visible in the editor. The full repeat on the pinned 161.0.8219.4 shell passed all 73 cases in 11.2 minutes with the private import and FFmpeg checks enabled.

## Five practical reviews

1. **Mechanical designer.** I propagated linked changes across 36 banks, reparented and mirrored nested parts and rechecked moving clearances. Fixes preserve the world rest pose on reparent, transform external targets correctly through reflections and bound nested expansion. Inspect occurrences and use the exact sampled witnesses before accepting an edit.
2. **Technical artist.** I examined the pyrometer's iris, the robot's badges and the three excavator surface ages. The cover label needed a readable orientation, stripe surfaces needed separation and the first curved hose tightened too far. The final robot solved 481 poses with at least 6.5818 mm sampled bend radius. Rechecking the actual pad vertices gave 0.0199999–0.0200003 mm. The independent loader now sees correct tangent orientation on mirrored surfaces.
3. **Game developer.** I loaded the GLB and ZIP, picked the original crawler, changed level, inspected collision and played a second take. A test exposed a compatibility check that rejected an unchanged rig after a shading-only document upgrade. The fix accepts that rig and continues to reject unrelated machines. The [loader example](runtime.md) needs no Studio renderer. Across all three new example GLBs the independent checks covered 425,208 part poses. All 446 normal-mapped surface instances had valid tangent frames. The Khronos validator reported no errors, warnings, hints or infos on those GLBs.
4. **Filmmaker.** I compared framing across windows, checked moving cuts, rebalanced the scores and collected real outputs. A thumbnail request could race a full still. Separate render contexts fixed that failure. A first private-window export hit a quota error near frame 1,111. Two storage probes each wrote 192 MiB and the same movie then completed in that mode. The cause was inconclusive. The editor now preserves the failing stage and encoded byte count. The regular-profile master and its second delivery matched byte for byte.
5. **Autonomous agent.** I used fresh inventories after imports, small source patches, recorded stamps and inline captures. Discovery now covers partial edits, mechanisms, surfaces, jobs and runtime production. Fixed an incorrect recovery topic for lighting, scoped ambiguous source patches and protected camera-dependent edits. The [short guide](agent-guide.md) uses the tested workflow. Large recordings and browser grants still need an appropriate host.

## Limits and further work

- Mechanical routes are geometric. Cable cross-sections use finite segments. Neither the solver nor selected clearance samples certify continuous contact, forces, compliance or structural safety. Tighter sampling near narrow gaps and swept checks are useful future work.
- The [game package](interchange.md) retains source identity through Studio tables and extensions. A generic player can ignore metadata, camera optics, collisions or separate clips. Distant levels sacrifice fine detail. The 60 fps result belongs to one GPU, lens and resolution. Merged objects also change culling and memory use.
- [Checkpoints](production.md#recovery-and-capacity) cover studies when local storage is available. Interrupted movie and model encodes restart. A browser can suspend work, evict private storage or deny downloads. Repeated software rendering remains slow even with pacing. A separate diagnostic found a similar first-cut callback gap in 2.2. The exact cause is still open.
- The 4K check covered two seconds. The full-duration test used 1080p24. No release has been deployed. Hosted CI, a live upgrade on the public origin, other GPUs and a cross-browser codec matrix remain unverified. The [source inventory](development.md#source-and-licenses) documents the upstream Rapier lockfile limitation.
