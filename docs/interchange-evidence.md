# Animated interchange measurements

## Field master, revision 44

On 21 December 2026 the full 78-second master exported directly at a requested 24 fps and 16 ÷ 9 aspect. The native runtime GLB reduced overview draws from **3,735 to 510**, a reduction of **86.35%**. The complete model retained all 3,735 solid owners, 640,486 source triangles, 17 finishes and 151 changing tracks. No project branch was removed or separately reassembled.

The input was an isolated copy with SHA-256 `8664a65aa3c14d778929ce01146a43a020c220de44f81a4d0723cab02c8f29ee`. The benchmark checks the hash again at the end. The externally grouped comparison was pinned to `d37b4990c07997f32b3f4d58def74be17b66faa12c4f538369ccd2039cd16328`. The master, derived models and comparison captures stay outside the source distribution.

### Workload and hardware

The machine ran Windows build 10.0.26300, an Intel Core Ultra 9 185H with 22 logical processors and an NVIDIA GeForce RTX 4060 Laptop GPU. The inspection harness used Headless Chrome 159.0.8154.110, ANGLE Direct3D 11, Three.js r187, WebGL antialiasing and a 1,920 × 1,080 canvas at device pixel ratio 1. Node v25.9.0 handled the additional reference round trips.

The 2.2 comparison uses the supplied original static and externally assembled animated GLBs in the **same** independent viewer. The original exporter guarded whole-scene animation by node samples. Even the requested uniform grid alone needs 1,873 × 3,996 entries. Existing authored keys and reversals raise the initial grid to 2,131 knots. Both exceed two million under whole-scene accounting.

The revised evaluator found 132 potentially animated local nodes, 3,600 inheriting motion and 264 stationary nodes. With the camera, 133 targets needed 152 evaluation nodes. The complete hierarchy still supplied all meshes, rest transforms and visible identifiers. The worker retained 4,413 rows after 17,577 evaluated probes, yielding 586,929 target samples and 45,122 fitted keys in the runtime take.

### Independent playback

For each asset the harness created a fresh Three.js scene from a local GLB, warmed up for 1.3 seconds and measured six seconds of playback starting at 50 seconds. Three passes used different asset orders. Each cell below is the median across those passes. Frame intervals come from animation frame timestamps. Submission includes mixer updates, scene traversal and CPU render submission. Load includes file read, parse, indexing and initial bounds. It excludes GPU warm-up. These rates reflect this particular inspection scene and host.

| Asset              | File bytes | Load ms | Draws | Triangles |   FPS | Frame p50 / p95 ms | Submission p50 / p95 ms |
| ------------------ | ---------: | ------: | ----: | --------: | ----: | -----------------: | ----------------------: |
| 2.2 parked         | 10,121,324 |   224.8 | 3,735 |   640,486 | 43.17 |        16.7 / 33.4 |             22.2 / 30.4 |
| External assembled | 11,653,032 |   267.5 | 3,735 |   640,486 | 32.41 |        33.3 / 33.5 |             30.0 / 34.9 |
| External grouped   | 15,394,584 |    37.2 |   565 |   640,486 | 60.00 |        16.7 / 16.8 |               2.3 / 4.1 |
| 2.3 articulated    | 12,196,160 |   178.7 | 3,735 |   640,486 | 42.66 |        16.7 / 33.4 |             22.0 / 31.8 |
| 2.3 real-time      | 15,100,468 |    46.7 |   510 |   640,486 | 60.00 |        16.7 / 16.8 |               2.3 / 3.1 |
| 2.3 medium         | 14,121,972 |    46.9 |   510 |   586,270 | 60.00 |        16.7 / 16.8 |               2.3 / 3.0 |
| 2.3 distant        | 12,397,640 |    49.8 |   510 |   477,340 | 60.00 |        16.7 / 16.8 |               2.7 / 5.1 |
| 2.3 collision      |  3,547,476 |    41.4 |   159 |    44,820 | 60.00 |        16.7 / 16.8 |               1.0 / 1.4 |

Load time included source indexing and part metadata for native files. The full runtime asset used 55 fewer draws and 294,116 fewer file bytes than the external grouped reference. Batching increases geometry storage where separate nodes originally shared the same mesh. Counts below cover unique arrays after load, excluding JSON, runtime objects, driver allocation and staging copies. GPU geometry counts use `renderer.info.memory.geometries`. The renderer reported two textures throughout. These counters do not measure total VRAM.

| Asset                           | Unique geometry buffers, bytes | GPU geometries | Loaded scene nodes |
| ------------------------------- | -----------------------------: | -------------: | -----------------: |
| 2.2 parked / external assembled |                      8,129,760 |            918 |             19,201 |
| External grouped                |                     13,497,204 |            307 |                760 |
| 2.3 articulated                 |                      8,129,760 |            918 |             11,730 |
| 2.3 real-time                   |                     13,570,188 |            247 |                831 |
| 2.3 medium                      |                     12,591,708 |            247 |                831 |
| 2.3 distant                     |                     10,867,440 |            247 |                831 |
| 2.3 collision                   |                      1,493,640 |             35 |                480 |

In the same browser session the Studio parser took 185.5 ms and geometry preparation took 2,692.2 ms for 918 builds. An active worker cancellation completed, followed by two successful full exports. The direct animation took 1,830.2 ms and the runtime GLB took 1,683.8 ms. Across the two exports the foreground page received 211 frames with p50 16.7 ms, p95 16.8 ms and maximum 33.2 ms. This was an idle foreground harness, with no editor drawing loop. The bundle including JSON motion and four GLBs was 49,214,308 bytes. It contained 3,735 box proxies, including 3,494 moving shapes.

### Pose and mesh parity

The independent loader played the exported clips against the Studio evaluator at **447 unique times**. The set covers source knots, extrema and returns, 83 seeded random timestamps, both endpoints and nearby samples, historical checks and intermediate poses. At each time it compared the full set of 3,996 world transforms in each native GLB. The runtime lookup reconstructed batched origins from the retained frames and source table. For common external frames the test applies the negative pivot to the external anchor before comparison. Nine historical poses provide an additional set of 34 ground-truth matrices each.

| Comparison                               | Maximum displacement, mm | Maximum angular error, degrees |
| ---------------------------------------- | -----------------------: | -----------------------------: |
| Native articulated, all origins          |                 0.011682 |                       0.002500 |
| Native real-time, all origins            |                 0.011682 |                       0.002500 |
| Native real-time, common external frames |                 0.009986 |                       0.002500 |
| External grouped, common frames          |                 0.071520 |                       0.002952 |
| Native camera                            |                 0.022388 |                       0.000223 |
| External camera                          |                 0.022410 |                       0.000504 |
| Native vs historical poses               |                 0.002822 |                       0.000924 |

At 0, 41.5, 73.125 and 78 seconds the test compared all **890,736 vertex positions and normals** of the real-time variant with the transformed source arrays. Peak position error was 0.027647 mm. Peak normal error was 0.001843°. The checks use world units and include the large-model effect of float32 vertex storage and quantized animation times. The worst origin displacement occurred at 41.59375 seconds. The largest angular difference occurred on the idler line at 64.99167 seconds. Local adaptive fit tolerances apply before transform propagation and float32 conversion. The regression budgets for the field model are 1 mm and 0.01° for part and surface checks, 3 mm and 0.01° for camera pose.

The turn test integrates signed quaternion increments after reloading the runtime asset. Each consecutive pair also has a positive dot product. This checks travel across complete revolutions, which endpoint orientation alone cannot verify.

| Mechanism    | Authored turns | Recovered turns |
| ------------ | -------------: | --------------: |
| Rotor        |    1.242500000 |     1.242500005 |
| Idler line   |   82.767485380 |    82.767485387 |
| Tension roll |   92.504836601 |    92.504836601 |

A separate RIGGER export exercised 450 nodes, 411 solids, 18 attachment frames and 315 channels. The measured runtime export retained 5,558 sample rows and 141,878 fitted keys. Across nine poses the peak origin or attachment displacement was 0.009341 mm and the peak direction error was 0.000253°. The regression test also checks assembly and occurrence references after reload.

The field test compares all 17 shared finish names after reloading each full-detail GLB. It also checks that every source range carries a region. A separate two-region regression test checks roughness, metallic, clearcoat, transmission and refractive index. The geometry test splits a reflected, sheared box under a 256-vertex batch cap and checks every UV, winding, tangent sign, position and normal against the source. These checks complement the visual comparisons.

### Framing and detail

The harness produced 24 PNGs spanning the full view, animated camera and the wheel and crawler in isolation. Source and optimized views use the same camera and playback time. The table gives mean absolute differences per RGB channel in the 0–255 output range against native articulated renders. The percentage is the fraction of all pixels whose mean channel difference exceeded 16. It includes the background. Small image differences can mask isolated local errors, so the mesh and pose comparisons remain separate.

| View                      |     Real-time |        Medium |       Distant |
| ------------------------- | ------------: | ------------: | ------------: |
| Overview at 52 s          | 0.154 / 0.37% | 0.165 / 0.40% | 0.230 / 0.53% |
| Exported camera at 41.5 s | 0.291 / 0.69% | 0.493 / 1.04% | 1.364 / 2.22% |
| Wheel at 52 s             | 0.082 / 0.21% | 0.104 / 0.25% | 0.219 / 0.47% |
| Crawler at 29 s           | 0.059 / 0.14% | 0.095 / 0.21% | 0.380 / 0.68% |

At full detail, wheel draws fell from 432 to 8, preserving 75,092 triangles. Crawler draws fell from 176 to 11, preserving 31,756 triangles. In the exported camera view, larger culling volumes admitted 121,810 triangles in 48 draws, compared with 97,098 in 396 draws on the articulated file. This is a real cost of batching. Changes in draw order and float32 transformation can also affect edges and coincident surfaces.

The medium and distant runs retained all source IDs. Conservative topology and seam protection limited reduction. The worst estimated simplification metrics were 140.01 and 529.49 mm on this very large machine, corresponding to approximately 247 and 935 m for one pixel on a 1,080-pixel short axis. For close shots, use full detail or protect the relevant subtrees and request a tighter error budget. The [runtime example](runtime.md) demonstrates authored suppression, where distant detail also drops from 118 to 70 visible solid owners.

### Independent host check

A second Chrome run saved the actual worker files and compared them directly with the verified Node exports. Binary positions, indices, animation samplers, time buffers and every other non-normal buffer matched byte for byte. The articulated file was 12,196,176 bytes. Decimal serialization of 60 quaternion components differed by at most 1.12 × 10⁻¹⁶. The batched file had two quaternion differences up to 5.56 × 10⁻¹⁷ and 344 normal components differed by at most 2.43 × 10⁻¹⁶. This accounts for tiny host differences without altering the measured animation.

Khronos glTF Validator 2.0.0-dev.3.10 reported zero errors, warnings, hints or informational findings on the final five field GLBs and all four example GLBs. It was run separately on the generated files. The source distribution does not require the validator.

## Evidence matrix

| Report finding                                     | Implemented capability                                            | Test                                           | Measured result                                         | Status                             |
| -------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------- | ---------------------------------- |
| Whole-scene sample budget blocked the master       | Sparse writers and adaptive refinement                            | Field round trip                               | 78 s, 24 fps requested, 586,929 retained target samples | Passed                             |
| External animation assembly was required           | Full hierarchy and camera exported together                       | Recorded poses and independent Three.js reload | 447 times, maximum origin displacement 0.011682 mm      | Passed                             |
| Fast mechanisms risk losing turns                  | Angular travel checks and quaternion fitting                      | Integrated signed increments                   | Three mechanisms within 0.000000007 turn                | Passed                             |
| Full detail incurred thousands of draws            | Rigid batches and source ranges                                   | Three overview runs, mixed-draw ray test       | 510 draws, 640,486 triangles, 3,735 owners              | Passed                             |
| Large components need more than one detail setting | Per-primitive simplification, protected groups, explicit omission | Wheel and crawler captures, Marlow recipe      | Field distant 477,340 faces, Marlow distant 9,776       | Passed with conservative reduction |
| Runtime needs collision and interaction            | Local proxy records, sockets and optional Rapier adapter          | Playwright and Rapier round trips              | 3,735 field boxes, six shape kinds tested in Rapier     | Passed                             |
| Long export can block authoring                    | Cancellable isolated worker                                       | Cancel, retry, heartbeat                       | 211 foreground frames during two successful encodes     | Passed on this host                |

### Delivered files and a second take

A separate acceptance exercise imported the unchanged project through the file chooser in a clean Chrome profile. The editor downloaded a 12,196,176-byte animated GLB and a 49,214,282-byte runtime ZIP. The job clock measured 2.148 and 3.395 s. Wall times through file capture were 2.447 and 3.941 s. These are separate from the direct writer measurements above. Local project identity, revision and export names are part of each file.

After another fresh import, WebMCP exported **Second shift** as a standalone 4,042,815-byte Kinetic clip with 151 channels in 1.409 s of job time. Human delivery used **Jobs → Download**. The player rejected this take on the unrelated Marlow press. It accepted the take on both previously downloaded models and held the shot at 41.50 s when switching to medium, distant, collision and back to full detail. Searching for `trackAS12` selected the original crawler frame and allowed isolation.

The independent numeric check repeated all 447 times for the downloaded files with embedded animation, then again with the separate clip. Both passes reached the same maximum world origin error, 0.011682 mm and 0.002500°. Camera peaks were 0.022388 mm for embedded playback and 0.019294 mm for the separate take, both within 0.000223°. The Khronos validator reported zero errors, warnings, hints or infos on all five downloaded GLBs. The test saves file digests and both sets of comparisons in `delivered.json`.

## Reproduce

Run the public tests first. The opt-in field steps require a private, unchanged copy and a Chrome installation with WebGL 2. Keep the recorded model under `kinetic/leviathan.kinetic.json`, archived poses under `reports/studio-poses.json` and the supplied static, animated and grouped references under their original `exports/master` and `exports/runtime` paths. The benchmark never writes to those inputs.

```powershell
npm test -- src/render/glb.test.ts tests/interchange.test.ts tests/interchange-demo.test.ts
$env:KINETIC_REFERENCE = '.test/p23/reference'
npm test -- tests/interchange.benchmark.test.ts
$env:KINETIC_BENCH_FILES = '1'
node scripts/interchange-benchmark.mjs
Remove-Item Env:KINETIC_BENCH_FILES
node scripts/interchange-benchmark.mjs
```

Outputs default to `.test/p23/interchange/benchmark`. To preserve an existing run, set `KINETIC_BENCH_RUN` to a new short name such as `game-ready-25` before both the test and browser commands. This replaces the `p23` folder name in the output path. Keep the input paths unchanged. The base measurements include maximum errors, times, source counts and turn integrals. The `worker` subdirectory contains real browser outputs and host comparisons. The `live` subdirectory contains individual samples, medians, input hashes, pixel differences and captures. The viewer is served on loopback port 5297 by default. Override `KINETIC_BENCH_PORT` or `STUDIO_CHROME` as needed. Set `KINETIC_BENCH_QUICK=1` for a short diagnostic run in `trial`. Leave it unset for measured results. Reruns replace only the corresponding ignored benchmark outputs.

The optional independent validator uses Node's built-in TypeScript stripping to read the ZIP reader. The following commands were tested with Node 25.9.0. With `KINETIC_REFERENCE` unset the script checks just the shipped example. With it set the script also reads the five generated field files.

```powershell
npm install --prefix .test/p23/interchange/validator --ignore-scripts --no-save --package-lock=false gltf-validator@2.0.0-dev.3.10
node scripts/interchange-validate.mjs
```

For the delivered-files exercise, use the same reference directory and set `STUDIO_URL` to your running local preview. The editor and player scripts require the private master, Chrome and WebMCP. Start with a new output directory. Set `LEVIATHAN` if your local copy is elsewhere.

```powershell
$env:OUT = '.test/p23/films/review'
node scripts/production/reel.mjs motion game
node scripts/production/runtime.mjs --clip
$env:KINETIC_DELIVERY = $env:OUT
npm test -- tests/interchange.benchmark.test.ts
node scripts/interchange-validate.mjs "$env:OUT/leviathan.glb" "$env:OUT/runtime.zip"
```
