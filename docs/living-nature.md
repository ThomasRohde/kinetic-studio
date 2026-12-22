# Living Worlds · vegetation, terrain and wildlife

Start with [the crossing](#stage-a-crossing) or [a forest](#shape-the-forest). See [contact and trajectory comparisons](#read-the-herd-diagnostics), [simulation and delivery](#simulation-and-delivery), [correctness checks](#reproduce-the-engineering-checks), [geometry costs](#cost-of-a-crossing) and [browser measurements](#browser-workload-ladder).

## Stage a crossing

1. Open **Living Worlds → Generate**. Place **Autumn crossing**, then **Migrating herd**. Keep the two origins, orientations and scales aligned. The 24 deer take a 36-second route through the meadow.
2. Select the herd and open **Direct a member**. Choose a member. Set the offset, stride phase, species or scale. **Promote to hero** keeps that member at high detail through camera cuts, retaining its ID and pose. **Distance-based response** spreads the attention cue from the front of the formation.
3. In **Formation route**, drag the points or enter X and Y in millimetres. Green marks the start and blue marks the destination. The rectangle bounds the support, the disc marks the boulder. **Use generated route** restores the original avoidance curve. A custom curve can cross an obstacle. Check the outside members around bends and at both ends.
4. Scrub the first four seconds to see grazing give way to attention. Watch the front of the group reach the rock and the outside lanes open up. The walking footfalls change to diagonal pairs before the group slows. For an isolated performer, place **Red deer**, **Elk** or **Raven** and open **Animal route** or **Flight path**.
5. Turn on the trail and contact guides. Green indicates a planted sole, amber a swing and red a support or reach problem. Open **Measurements** for the hero, gait, speed, nearest pair and worst contact. Restore hoof offset to zero after testing a deliberate gap. Remove the guides before a clean render.
6. If you reshape a hill, select the herd again and use **Match terrain**. This copies only the ground recipe, so planting edits do not affect the route. Match again after changing the slope, seed, obstacle or landforms. The sampled support exists even if you hide the landscape.

## Shape the forest

**Scandinavian woodland** starts with a 450 × 330 m industrial landscape. **Silver birch**, **Scots pine** and **English oak** are independent generators. **Field grass**, **Juniper** and **Glacial boulder** use the same local terrain convention. +Y is forward and +Z is up.

- Change the crown width independently of the seed. In **Branches**, pick one arm, then adjust its elevation, azimuth or reach. A zero reach prunes only that arm. Under **Stem profile**, insert points and edit their local position and radius. A zero radius closes the tip. **Surface colour** can override season-specific colours.
- On a landscape, open **Species mix and ranges**. The first three weights govern adult birch, pine and oak. Spacing applies to their centres. Density is controlled by the population counts for the selected dimensions. Saturated plots report missing placements.
- Open **Local planting → Species styling** and choose silver birch, Scots pine or English oak. Adjust the mature trunk, crown, leaf shape, foliage amount or colours. **Separate shape seed** starts with the existing shape. Change this seed to grow new forms at the same sites. Under **Shared branches**, switch the diagram between the three variants. Pruning branch 4 affects branch 4 in each, while the other branches retain their individual variation. **Reset** on a colour restores the seasonal palette. The family reset restores all inherited settings.
- Choose **Thin** to keep a fraction of a layer. For a graduated forest edge, choose **Trees**, set a 6,000 mm radius, **Retain** to 30% and **Falloff** to 50%. Click for a circle or drag a path. The inner 3,000 mm aims to retain 30% of sites and the outer 3,000 mm gradually returns to full density. Gold dots preview removals, sampled for very large edits. The count is exact. Use **Apply thinning** to commit or **Remove last thinning stroke** to undo a complete path.
- On the map choose **Clear** and set a layer. Click for a circle or drag a corridor. Review the candidate count before **Apply clearing**. **Replant patch** tries new positions, orientation and variants within the same marked area. It respects paths, masks, pinned specimens and adult tree spacing. A crowded patch can retain some original sites. The limit is 512 sparse adjustments across the landscape, including earlier edits.
- **Adjust** selects a specimen by click or ID. Move it, alter its scale or heading, then **Pin plant**. A pin keeps its site, species, variant, scale and heading through thinning and population reductions. Reducing the terrain dimensions can leave a pin outside the ground. It remains saved, hidden and reported until the ground expands or you restore the generated site. Pinned adults follow shared species styling. Changing the landscape seed can still change their tint and any shape that uses that seed. **Promote to editable object** removes a site from the batch and makes an independent recipe with its original transform and tint. This is the way to freeze the seed and edit a single crown.
- **Shape** adds a hill with a positive height and a hollow with a negative one. A level pad can be displaced by these changes. Recheck the tracks, feet and rims against the surface after an edit.
- The focused map accepts arrow keys, Shift for larger steps, + and − to zoom, Home to fit, Enter to apply and Escape to reset the preview. X and Y fields provide exact placement.

### Reuse a species recipe

To reuse a style in another landscape, copy its `speciesStyles` entry in **Recipe**. This optional fragment edits all adult birches while leaving the other species alone. Its shape seed is independent of the landscape seed. Each instance retains its placement, scale, tilt and local tint.

```json
{
  "speciesStyles": {
    "birch": {
      "seed": 136,
      "bark": "#d7d2c7",
      "foliage": "#7a7c39",
      "crown": 1.15,
      "branchEdits": [{ "index": 4, "length": 0 }]
    }
  }
}
```

Industrial track saplings inherit birch colours only. Their reserved growth profile fits between the paired tracks. Large crowns can reach beyond a tree's centre exclusion. Review the resulting clearance before rendering.

The optional `densityMasks` array stores paths in local X and Y millimetres. Each entry has `path`, `radius`, `layer`, `retain` and `falloff`. Both fractions run from zero to one. Each site has a stable sample from its ID, layer and landscape seed. The lowest local retention target wins wherever strokes overlap, so retracing cannot double the effect. Small patches can differ from the requested percentage. A click uses one segment and a path uses one per adjacent pair of points, up to 64 segments across the landscape. Removing a stroke restores suppressed sites unless another mask or adjustment still affects them.

### Matched views

These renders use original generator geometry and procedural materials. The first two studies keep birch seed 27 and a 12 m design height. The age factors are 0.18, 0.39, 0.66 and 1. Seasonal variants run from spring to winter.

![Four growth stages of a silver birch](images/living-growth.png)

![Silver birch in spring, summer, autumn and winter](images/living-seasons.png)

The three-family study uses seeds 27–29, 11.7 m design heights and a 36° lens looking slightly upward from 1.6 m above grade. A single time and wind speed hold the silhouettes in place. Compare the [backlit view](images/living-backlit.png), [overcast view](images/living-overcast.png), [dusk view](images/living-dusk.png) and [shadow-free control](images/living-no-shadows.png). These are isolated lighting studies. The films use Studio’s production renderer.

![Birch, pine and oak from the same ground-level camera](images/living-daylight.png)

## Read the herd diagnostics

These are 800 × 450 PNGs from Studio’s `scene_capture` tool in a disposable Chrome session. The comparison uses the staged herd project. `scene_apply` changes only the herd controls in the temporary copy. These images document the renderer and the public tools. The in-app browser review is a separate run.

| Synchronized control, 10.5 s                                                           | Staged movement, same time and camera                          |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| ![Deer advancing with synchronized forelegs](images/living-herd-synchronized-trot.png) | ![Deer alternating their strides](images/living-herd-10.5.png) |

Look at the forelegs and the interval between the stag and nearest hind. The control gives the population a common gait phase. Reinstating individual timing also changes the measured positions on the slope.

| Deliberate 42 mm sole lift, 8 s                                                | Hoof offset restored to zero                                                       |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| ![Red support warnings beneath elevated hooves](images/living-herd-lifted.png) | ![Green stance and amber swing in the repaired shot](images/living-herd-soles.png) |

At 18.5 s, the trace ribbons show the opening of the lanes around the boulder. In the closer 19.5167 s view, `member-15` and `member-16` form the closest centre pair of the sweep. The large white ribbons are guides. They do not represent body width.

| Path clearance                                                             | Closest pair                                                                          |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| ![Plan view of the turn around the boulder](images/living-herd-tracks.png) | ![Two separately supported deer on adjacent paths](images/living-herd-separation.png) |

At the [55 m high inspection lens](images/living-herd-distance.png), all ordinary members use their distant mesh. The nominated hero keeps its detailed silhouette. Every actor still evaluates its own gait.

## Simulation and delivery

The trunk and twig generators parallel-transport a local frame through successive sections. They collapse repeated points, cap recursion through fixed levels and share normals across duplicated UV seams. The cervid uses a continuous haunch-to-nape loft and blends limb shading against nearby trunk samples. Its antlers, ears, eyelids, jaw, tail and cloven feet move on the 25-joint skeleton. The 10-joint raven articulates both wing and wrist pairs, its tail fan, beak and feet. These are stylized skinned surfaces. The coat is vertex colour, the crest uses overlapping feather geometry and a two-sided cutout atlas supplies the leaf sprays. Inspect joins in extreme poses. The surfaces carry no watertightness or manufacturing guarantee.

**Living Worlds → Wind & atmosphere** controls speed, direction, gusts and keys. Wind bearings run clockwise from +Y and describe where the wind comes from. A southwest wind at 225° moves foliage toward +X and +Y. The shared clock samples a long travelling gust, a second spatial frequency and a short leaf flutter. Stems resist motion near the base, grass bends from its roots and small tips move more than mature branches. The per-plant response scales the wind before a cap at 18 m/s. Phase is computed from resting world position and absolute time.

Keep the editable project for plant, land, species, path, rig and scatter parameters. Export a static GLB for a mesh snapshot or an articulated take for animation channels. A stock viewer displays the vegetation at rest. The independent Three.js player can restore the wind from `_FLEX`, mesh metadata and climate keys using [the runtime adapter](../runtime/livingWind.ts). It expects the Studio GLB coordinate conversion intact. Bind once after loading, call `seek(seconds)` for each requested frame and `dispose()` before disposing the GLB. The adapter reuses textures and restores the original materials on release.

The terrain uses a 32–304 cell grid per axis. `groundAt(options,x,y)` returns the triangle height, normal and an inside flag. Values outside are clamped at the edge for display. Verify `inside` before treating a point as a support. Feet use the same planes as the rendered triangles. A measured-arc-length path, per-member speed profile, stance anchors, three-link reach limits and bounded trunk compression determine each pose. Custom paths retain formation offsets. The generated meadow steers the group around the nominated boulder. Other obstacles and arbitrary member overrides require review. The group model does not resolve full-body collisions against arbitrary meshes.

The scene uses shared geometry and a small set of coats, one skinned draw per animal and one pose per member. All joints continue to evaluate off camera. Spatially grouped vegetation instances share geometry at three distances. The closest standalone tree can use a fourth detail level. Geometry levels switch discretely and can be visible at a threshold. The camera culls conservative bounds expanded by the maximum wind displacement. A terrain generation job runs in a cancellable browser worker, while a photo, movie or export worker generates its own buffers directly to support offline production.

## Reproduce the engineering checks

Run the following PowerShell commands in a dependency-installed checkout. Each `NATURE` line carries machine-readable measurements. The full audit includes two endpoints and the intervening 60 Hz samples.

```powershell
$env:KINETIC_LIVING_AUDIT = '1'
$env:KINETIC_LIVING_COSTS = '1'
npm test -- src/living/nature --maxWorkers=1 --reporter=verbose
```

### Planting and wind

The [landscape tests](../src/living/nature/landscape.test.ts) compare unstyled output against a digest recorded before family styles and thinning were introduced. Coverage includes four serialized terrain settings, the six plant types at all four recipe indices and a 2,240-site batch fixture with IDs, matrices and colour buffers. Edited fixtures exercise all three terrain detail levels, wind bounds, branch changes, overlap order, exact removal previews, sparse promotion limits, scale retention and recovery of off-plot pins.

The industrial recipe at seed 516 produced 55,840 placements. This includes 1,050 adult trees, eight additional birch saplings, 53,453 tufts (512 in narrow track gaps), 659 shrubs and 670 rocks. The 550,725 adult pairs had a minimum centre distance of 4,201.320 mm against 4,200 requested. Float32 instance translations differed from the local double-precision sites by at most 0.0111 mm. A fresh seed replay and JSON round trip reproduced the SHA-256 digest `ac23965147d94bdf75d1cb5edd6f6e741c676f3861aab53e1df26287ccda9146` over the placement records.

An all-layer clearing at X 21,000, Y −23,500 with radius 4,400 mm removed 1,759 sites. All 54,081 outside records stayed identical and zero centres violated the clearing. Replanting tests preserve manual pins and check spacing against unchanged neighbours. An independent near-track test checks every transformed geometry sphere against eight truck boxes and a conservative wheel cylinder. At four camera distances the narrow phase checked 35,623, 140,562, 8,572 and 8,572 vertices respectively, allowing the maximum wind margin. No tested vertex entered a protected zone. This covers the prescribed envelopes and camera detail levels. It does not certify triangle intersections, all equipment parts or arbitrary overrides.

The 30-second wind reference tested four points, including a fixed root, over 1,801 frames, two evaluations and 20 shuffled seeks. Maximum component displacement was 106.9893 mm. Maximum repeated component error was zero. Temporal cache size was zero bytes. For 21 batches of 100 reconstructions of the 20-seek sequence, median CPU time was 0.0347 ms, p95 0.0692 ms, peak 0.0728 ms. These timings cover just the analytic displacement function. Wind is a prescribed deformation and has no collision or stretch constraints. The separate textile solver has its own controls and measurements.

### Shared wind in a GLB

Run `node src/living/nature/references.mjs` with Chrome installed to regenerate the growth, seasons, lighting and wind references. The script bundles [the test scene](../src/living/nature/referenceScene.ts) in memory. It writes the PNGs and a numerical report under `.test/living/foliage`. The comparison checks conversion, wind movement, shuffled seeks and material restoration.

The matched views show a separate browser test of a generated 34 m square plot (seed 541, 12 trees, 1,000 ground-cover sites and 25 rocks) and one autumn oak (seed 25, height 11.3 m). The left column uses generator geometry. The right column uses `GLTFExporter`, `GLTFLoader` and the independent wind adapter. The upper pair uses wind of 8.5 m/s from 225° at 3.1 s. The lower pair is calm at the same time. The wind response factors are 1.75 for the plot and 1 for the oak. The 2,277,244-byte file bound 19 wind meshes.

![Generated and GLB foliage in wind and at rest](images/living-parity.png)

At 960 × 540, moving foliage had a mean absolute difference of 0.2884 per RGB channel on the 0–255 scale between source and replay. The maximum was 81, with 4,596 of 1,555,200 channels differing by more than eight. In calm air the mean was 0.2924, maximum 84 and 4,698 channels above eight. Wind versus calm in the loaded file changed channels by 15.497 on average. Restoring wind after calm reproduced the moving frame exactly. A second check compared 20 sequential samples over 30 s with a shuffled order at 240 × 135. The largest repeated channel error was zero. The viewer comparison therefore identifies small differences after conversion, with exact repeatability on the tested viewer. This test exercises Three.js on both sides. Cross-engine acceptance is separate.

### Stance and separation

The 36-second, 24-member seed 742 crossing yielded 207,456 hoof anchor samples. Forward composition of the three solved leg segments and toe offset gave a maximum target residual below 10⁻⁹ mm, with zero unsupported anchors. Maximum continuous planted drift was 0.3071 mm on member 22’s left forefoot at 5.3833 s. Across 2,748,792 deformed sole vertex samples the deepest penetration was 1.5667 mm on member 4, vertex 2,168 at 18.3333 s. No sample exceeded 5 mm. The independent shuffled hero-sole check covered 121 poses. The complete contact event schedule had 4,390 onsets.

The closest two centres were members 15 and 16 at 19.5167 s, 1,360.69 mm apart. The closest centre cleared the nominated boulder radius by 1,570.52 mm. In 596,436 pair checks, plan-view torso capsules with a 250 mm radius scaled per actor had 732.27 mm minimum clearance and zero overlaps. The capsules omit antlers, swinging limbs and necks. A separate 100-member pose at 13 s from [0, −1,800, 1,200] evaluated 2,500 bones across 247,148 animal triangles. The 61 distant, 38 middle and one hero assignments describe this particular camera.

### Deer GLB replay

`roundtrip.test.ts` exports the hero stag through the articulated exporter at a large-scene offset [86,400, −5,800, 14,433] mm and 31° yaw. Three.js GLTFLoader and AnimationMixer reconstruct the exported bytes. Every rate tested 121 shuffled keys, 3,025 joint samples and 33,759 deformed vertex samples. Across all exported keys, maxima stayed below 0.006 mm, 0.00051° and 0.006 mm. The table gives **between-key** maxima over 160 random times, 15 transition points and every frame midpoint.

| Sample rate | GLB bytes | Poses | Joint position | Joint angle | Deformed vertex |
| ----------- | --------: | ----: | -------------: | ----------: | --------------: |
| 24 Hz       |   629,172 | 1,039 |      30.298 mm |      4.395° |       30.737 mm |
| 120 Hz      | 2,094,588 | 4,495 |       1.417 mm |      0.208° |        1.408 mm |
| 240 Hz      | 3,926,288 | 8,815 |      0.3582 mm |     0.0531° |       0.3636 mm |

For subframe accuracy only the 240 Hz take met all three targets of 1 mm, 0.25° and 2 mm on this actor. Its worst position was the left front cannon at 23.25625 s, worst angle the right front upper joint at 24.33125 s, and worst vertex 1,716 at 23.25625 s. A lower delivery rate is useful at exact keys but visibly changes fast leg reversals between keys. Choose the rate with the intended playback and file budget in mind.

## Cost of a crossing

Run this CPU workload independently of the browser measurements below.

```powershell
$env:KINETIC_LIVING_COSTS='1'
node_modules/.bin/vitest.cmd run src/living/nature/costs.test.ts --reporter=verbose
```

### Draw and memory accounting

The comparison uses the same camera and actors for each row. Plant rows include one terrain mesh. “Near” counts each mesh at the highest detail used by a terrain or herd batch. “Selected” applies the normal camera levels. “In frustum” accepts whole visible batches, with conservative bounds. Calls exclude shadow, depth and editor passes. Geometry bytes include the active vertex attributes and indices. The unshared column sums what separate copies of the selected meshes would occupy. The shared column counts unique attached meshes. Both omit instance matrices, skinning palettes, textures and any other cached levels.

| Subject, time    | Individual draws | Batched draws | In-frustum draws | Near triangles | Selected triangles | In-frustum triangles | Unshared bytes | Shared bytes |
| ---------------- | ---------------: | ------------: | ---------------: | -------------: | -----------------: | -------------------: | -------------: | -----------: |
| Meadow, 18.5 s   |           39,562 |           202 |              129 |      5,228,417 |          1,240,670 |              604,659 |    117,572,820 |    6,874,644 |
| Woodland, 41 s   |           55,841 |           288 |              104 |     13,406,739 |          1,043,874 |              578,010 |     96,178,040 |    7,386,848 |
| 24 deer, 18.5 s  |               24 |            24 |               24 |        109,488 |             75,477 |               75,477 |      3,600,514 |      547,752 |
| 100 deer, 18.5 s |              100 |           100 |               55 |        460,904 |            299,629 |              172,631 |     14,391,578 |      753,960 |

Grouping by Morton order, then subdividing broad groups across gaps, reduced mean submitted meadow triangles over 11 fixed lenses from 1,892,798 to 1,147,675 during development. The price was 77.5 to 102.3 mean draws. Five woodland lenses moved from 1,038,067 to 878,515 triangles, with 114.2 to 144.4 draws. The later addition of track-gap grasses and close birch detail brought the woodland average to 898,345 triangles and 148.2 draws. The current benchmark stores all 16 lenses. Frustum selection and LOD changes took a median 0.116 ms for the meadow and 0.128 ms for the woodland on the measured cost run after generation and warm-up.

### Animation work

Every member retains its own response time, stance anchors, bone palette and gait. Members share rest geometry, anatomical lengths and the normalized bone directions. Each gait stores its travel schedule once and reuses the adjacent contact pair. A request at the same time with a different camera can change mesh detail without evaluating the pose again.

One untimed pass precedes three passes of 240 timestamps per population. Timing includes scene matrices and bone updates. SHA-256 over every eighth palette sample matched across passes and all three implementations. These are development measurements in milliseconds on the machine described below, under varying CPU load.

| Population | Initial median / p95 | Shared rest data and cached stance, median / p95 | Final run median / p95 | Final maximum |
| ---------- | -------------------: | -----------------------------------------------: | ---------------------: | ------------: |
| 24         |        0.676 / 1.237 |                                    0.312 / 0.678 |          0.453 / 0.893 |         1.516 |
| 100        |        3.326 / 4.828 |                                    1.655 / 2.923 |          2.607 / 5.502 |         8.797 |

The stress case is sensitive to competing CPU work. Its p95 exceeded the initial p95 in this run despite the median improvement. A repeat with the same final code in the combined audit measured 0.395 / 0.827 ms for 24 and 1.723 / 3.104 ms for 100. Both palette digests matched their earlier runs. The browser test measures the total impact of these poses alongside lighting, shadows, vegetation and editing.

## Browser workload ladder

### Reproduction

Use an installed Chrome with WebGL 2 and native WebMCP, a production build of Studio and the editable projects for the films. The input folder holds `operator.kinetic.json`, `field.kinetic.json` and `herd.kinetic.json`. The industrial test requires a locally authorized machine project and is optional when that input is unavailable. Its source, scene and images stay outside the public test files.

The [workload script](../src/living/nature/ladder.mjs) launches a disposable browser and routes Studio requests to the local build. Its normal route accepts a local Studio server via `STUDIO_URL` instead of `STATIC`. It uses the project import picker, editor, public WebMCP tools and export dialog. No privileged handle to Studio state is used. It reads the opt-in frame and census events from `?measure=1`. Profile sampling, asset capture and timer queries are separate from regular playback timing.

```powershell
$env:STATIC = 'dist'
$env:KINETIC_PROJECTS = '.test/living/projects'
$env:KINETIC_REPORTS = '.test/living/ladder'
$env:KINETIC_BUILD = (git rev-parse --short HEAD)
$env:KINETIC_POWER = 'Balanced'
$env:KINETIC_LOAD = 'Describe other work running on the machine'
$scenes = 'operator','field','woodland','herd','stress'
$ladder = 'src/living/nature/ladder.mjs'
node $ladder @scenes
node $ladder @scenes --gpu
node $ladder @scenes --tasks
node $ladder @scenes --cycles
node $ladder herd --witness
node $ladder operator field --replay
node $ladder herd --retention
node src/living/nature/living-report.mjs
```

To add the mixed case, set `KINETIC_MIXED` to the authorized local project and add `'mixed'` to `$scenes` before running. For a private comparison image, also set `KINETIC_PRIVATE_PREVIEWS` to a private directory. Use a fresh results directory after any input or build change. The summary rejects incomplete passes, changed fixtures, invalid transforms and browser errors. `--quick` creates a separate smoke-test record. `--profile` appends a five-second CPU sample after timed repetitions.

### Camera routes and method

| Workload | Playback interval | Contents                                                                                 |
| -------- | ----------------- | ---------------------------------------------------------------------------------------- |
| Operator | 14–19 s           | One dressed performer during valve work. Additional censuses at 4 and 30 s.              |
| Field    | 8–13 s            | Three dressed performers and the working hoist during transfer.                          |
| Woodland | 4–9 s             | The industrial planting recipe alone. A close grass-level move gives way to a high view. |
| Herd     | 13–18 s           | The staged 24-member crossing, including the cut to the elevated lens.                   |
| Stress   | 13–18 s           | Same project and shot times with count raised to 100.                                    |
| Mixed    | 44–49 s           | The full machine, weathered materials, wind, forest, flying bird and stag.               |

Each playback row has its own new browser context, one warm-up and three timed passes. Frame rate is the median of the three submission rates. Frame intervals and CPU callback durations pool the measured frames. No gap crosses a replay boundary. A stall is a submission gap over 50 ms. The callback includes application and rendering work on the main thread. The disjoint WebGL timer measures elapsed time from the first draw through the last submission, so GPU results may include gaps waiting for the CPU. Draw calls and submitted triangles include secondary passes, shadows, contacts and overlays. They can exceed geometric inventory.

**Full** locks the physical buffer at 1,920 × 1,080. **Automatic** allows Studio’s default playback adaptation and lists every buffer size observed. **Economy** explicitly reduces playback to 960 × 540 and uses draft lighting. Paused frames return to full size. None of these modes changes the requested member count.

### An isolated mixed-scene bottleneck

Two development builds played the **same 3,999-node input bytes** over the same 44–49 s window. Both ran at native resolution on the same laptop with shadows enabled. The figures below describe that earlier camera route. The final tracked route has separate results.

| Implementation               | Submission fps | Frame interval median / p95 | CPU callback median / p95 | Stalls over 50 ms | Typical draw calls |
| ---------------------------- | -------------: | --------------------------: | ------------------------: | ----------------: | -----------------: |
| Original hierarchy traversal |          20.50 |              48.5 / 54.2 ms |            44.8 / 50.5 ms |                94 |              1,796 |
| Evaluated drawing layer      |          46.88 |              21.6 / 30.3 ms |            16.0 / 23.2 ms |                 0 |              1,796 |

The slowest of the three optimized repetitions ran at 36.59 fps and the fastest at 49.21 fps. An independent five-second CPU profile of the earlier implementation found 1,648 of 7,888 samples in Three.js visible traversal, 1,515 in rendering traversal and 1,029 in world-matrix updates. Several passes were walking thousands of nested groups to reach relatively few visible meshes. The [drawing layer](../src/render/batches.ts) reuses the evaluated world matrices for compatible rigid parts and retains the real animated occurrences for rendering. The editable hierarchy remains available for selection and inspection. The improvement came from reducing repeated work. Both builds still submitted about 2.49 million triangles per frame.

### Interaction and lifetime method

The open clock begins when the native picker receives the local project. “Visible” is the first animation callback following a submitted 1080p frame with the expected cast count. This approximates the first displayed image without claiming physical scan-out time. “Editable” requires the load overlay to disappear and a successful public scene inspection. The warm trial creates a blank project and reimports the original ten times, waiting for local save each time. That exercises full replacement, including preparation and teardown. It does not measure OS cold boot or a network download.

Seek times measure public transport requests through the next drawn frame. Selection alternates selection and deselection and waits for the inspector. Editing moves the first unlinked occurrence, or the herd if present, by 5 mm along X and returns it to its original position. Both operations wait a further two animation callbacks. The three clothed actors and the operator use the linked equipment as the edit target. Each latency uses six measured actions after two warm-ups. Cancellation uses three repetitions after one warm-up, timing from the visible cancel click until the button acknowledges it. This measures early cancellation. A project JSON download is read back and checked for occurrence count, cast count and restoration of the edited transform. Short-series p95 is the observed maximum.

Memory figures are Chrome DevTools Protocol `Runtime.getHeapUsage` after forced collection. The first number is used JavaScript heap, the second is backing storage such as array buffers. These exclude dedicated GPU memory, process overhead and browser-managed disk storage. Empty and reloaded readings use the same tab and a fresh project on every cycle, with storage isolated from normal user projects. Workers, DOM nodes, event listeners, renderer geometry and texture counters are also sampled.

### Counting conventions

The inventory is captured between timed passes at three timestamps per workload. The tables use the middle timestamp. “Attached” includes the complete model at the current detail allocation. “Submitted” applies visibility, layers, material checks and whole-mesh frustum bounds to that model before dynamic grouping. “Individual” additionally tests each plant’s wind-expanded sphere. Neither is pixel-level occlusion. The renderer’s separate draw counter includes actual dynamic batching and auxiliary passes.

An animal is a skinned cervid or raven. A person counts once across body and garments. The chain count includes four potential limb chains per human or quadruped, whether currently reaching or at rest. The bird uses a fixed feathered rig. Fabric status comes from each running solver. Detail triples read far, middle, near. The tracked bird keeps its single shape regardless of distance. Textures count distinct material image sources by dimensions. They exclude lighting targets, skeleton textures and the UI. Geometry bytes are unique attached attributes, indices and instance buffers. Resource counters can include additional retained levels.

### Recorded hardware and builds

Chrome 159.0.8154.113 ran headless on Windows 10.0.26300, Intel Core Ultra 9 185H, 33,752,997,888 bytes of RAM, NVIDIA GeForce RTX 4060 Laptop GPU, ANGLE Direct3D 11 and Balanced power mode. The 2,514 × 1,429 CSS viewport used device scale 1. Each route verified the physical drawing buffer and hardware renderer. The tests occupied scheduled GPU windows on an authoring machine. Other desktop activity and thermal variation remain possible.

The recorded playback routes used two frozen local production builds. Field, woodland and stress used `index-CXYUAEmE.js`. Operator, herd and the new mixed route used `index-C3ypChC0.js`. All six replacement and interaction trials used the latter build. The field, operator and herd input files remained byte-identical across builds. The stress and woodland tests derive their fixtures in memory from the herd project. The newer mixed camera follows the bird and includes four local planting exclusions. Its 55,839 placements differ from the undisturbed preset’s 55,840.

### Playback

Columns are milliseconds except fps, stall counts, calls, triangles and physical buffer height in pixels. Times separated by a slash are median and p95. Standard deviation is computed across frame intervals. Calls and triangles are medians. GPU time comes from independent full-resolution passes.

| Scene    | Mode    | Height |   fps |    Interval |  Max |    SD | Stalls / gaps |         CPU |           GPU | Calls | Triangles |
| -------- | ------- | -----: | ----: | ----------: | ---: | ----: | ------------: | ----------: | ------------: | ----: | --------: |
| Operator | full    |   1080 | 60.01 | 16.7 / 18.3 | 19.8 |  0.93 |         0/897 |   3.1 / 5.3 |   3.11 / 3.45 |   252 |   429,276 |
| Operator | auto    |   1080 | 60.01 |   16.7 / 18 | 20.4 |  0.84 |         0/897 |   2.9 / 4.5 |             — |   252 |   429,276 |
| Operator | economy |    540 | 59.11 |   16.8 / 33 | 53.2 |  5.66 |         5/820 |     2.5 / 6 |             — |   129 |   217,756 |
| Field    | full    |   1080 | 59.76 | 16.6 / 19.4 | 26.8 |  1.72 |         0/893 |  9.3 / 12.6 |  11.4 / 18.38 |   495 |   836,184 |
| Field    | auto    |   1080 | 59.85 | 16.8 / 21.7 | 44.4 |  2.88 |         0/868 |    9 / 15.2 |             — |   495 |   836,184 |
| Field    | economy |    540 | 46.19 | 17.1 / 47.3 | 78.9 | 10.66 |        29/684 |  7.1 / 14.5 |             — |   275 |   454,772 |
| Woodland | full    |   1080 | 59.98 | 16.6 / 18.3 | 20.9 |  1.02 |         0/897 |   2.3 / 5.9 |   5.91 / 8.68 |   594 | 3,202,819 |
| Woodland | auto    |   1080 | 60.03 | 16.7 / 18.5 | 34.8 |   1.3 |         0/896 |   2.6 / 6.6 |             — |   594 | 3,202,819 |
| Woodland | economy |    540 | 59.95 | 16.7 / 18.2 |   28 |  0.96 |         0/895 |     2 / 3.3 |             — |   305 | 1,809,231 |
| Herd     | full    |   1080 | 60.01 | 16.7 / 18.3 | 20.9 |  1.06 |         0/897 |   4.1 / 6.8 |     8 / 10.38 |   586 | 4,639,756 |
| Herd     | auto    |   1080 | 59.99 | 16.7 / 18.2 | 20.6 |   0.9 |         0/897 |   3.8 / 5.5 |             — |   586 | 4,639,756 |
| Herd     | economy |    540 | 59.84 | 16.8 / 31.9 | 38.2 |  4.13 |         0/843 |     3 / 6.5 |             — |   337 | 2,667,910 |
| Stress   | full    |   1080 | 57.44 | 16.8 / 23.7 | 54.1 |  4.31 |         4/847 | 10.7 / 18.5 | 10.34 / 14.13 |   793 | 5,163,384 |
| Stress   | auto    |   1080 | 60.02 | 16.7 / 20.8 | 45.1 |  2.75 |         0/875 |   10 / 15.8 |             — |   792 | 5,226,461 |
| Stress   | economy |    540 | 43.39 | 18.7 / 34.6 | 37.9 |  7.68 |         0/640 |  8.7 / 11.6 |             — |   442 | 2,927,236 |
| Mixed    | full    |   1080 | 59.45 | 16.7 / 19.4 | 27.2 |  1.51 |         0/890 | 11.2 / 14.5 | 14.56 / 24.64 | 1,823 | 2,545,966 |
| Mixed    | auto    |   1080 | 58.54 | 16.8 / 27.9 | 61.5 |  6.02 |        10/822 | 11.1 / 20.5 |             — | 1,831 | 2,551,226 |
| Mixed    | economy |    540 | 58.78 | 16.7 / 18.6 | 35.3 |  2.43 |         0/876 |   6.5 / 8.2 |             — |   509 |   996,028 |

At full resolution, ordinary playback medians clustered near 60 fps. The 100-deer workload reached 57.44 fps and recorded four gaps above 50 ms. The final mixed route exceeded the 30 fps target in each measured full or automatic pass. The three automatic mixed passes achieved 60.09, 58.54 and 46.41 fps at 1080p. The last pass had ten stalls and a 39.1 ms p95 CPU callback. No abnormal transform or browser error explained the slowdown. Variability between runs matters here.

Economy reduced the typical work per draw sequence, but its submission cadence was sometimes worse, particularly for Field and Stress. The [preview fence](../src/render/preview.ts) defers another reduced-quality submission if the previous one is pending. This can skip an animation callback. A faster GPU pass does not guarantee a higher submission rate. Automatic mode stayed at 1080p on these final routes.

### Work at the sampled camera

The three triangle columns use the attached, submitted and individual definitions above. Mesh counts use attached/submitted. Actors use attached/individual. Plants use attached/submitted/individual. The last column gives layers per live fabric solver. The operator’s 178 bones cover the complete visible rig hierarchy. Field’s 433 include the mechanism and three actors.

| Scene    |    s |  Attached | Submitted | Individual |   Meshes | Actors | Plants           | Bones | Chains | Fabric layers |
| -------- | ---: | --------: | --------: | ---------: | -------: | -----: | ---------------- | ----: | -----: | ------------: |
| Operator |   14 |   110,920 |    96,328 |     96,328 |  333/100 |    1/1 | 0/0/0            |   178 |      4 |           1/2 |
| Field    | 10.5 |   253,580 |   181,572 |    181,572 |  643/112 |    3/3 | 0/0/0            |   433 |     12 |       1/2/2/2 |
| Woodland |  6.5 | 1,393,586 |   814,580 |    440,102 |   288/97 |    0/0 | 55840/17061/4908 |     0 |      0 |             — |
| Herd     | 15.5 | 1,884,193 | 1,221,587 |    408,915 |  224/143 |  24/23 | 38999/27408/7441 |   600 |     96 |             — |
| Stress   | 15.5 | 2,110,468 | 1,313,332 |    500,660 |  300/171 | 100/51 | 38999/27408/7441 | 2,500 |    400 |             — |
| Mixed    | 46.5 | 1,556,668 |   480,110 |    271,334 | 4025/191 |    2/1 | 55839/14872/2936 |    35 |      4 |             — |

The detail triples count every attached plant and animal. Texture sizes are counts × square side in pixels. Geometry and heap columns are MiB. Heap values show JavaScript plus backing storage before and after the full playback trial.

| Scene    | Plant details       | Animal details | Geometry | Image sources                | Loaded heap  | End heap     | Fabric cache bytes |
| -------- | ------------------- | -------------- | -------: | ---------------------------- | ------------ | ------------ | -----------------: |
| Operator | —                   | —              |      4.3 | 1 × 256, 20 × 512            | 18.9 + 33.0  | 21.4 + 33.5  |            243,600 |
| Field    | —                   | —              |      9.8 | 3 × 256, 30 × 512            | 23.6 + 50.7  | 26.0 + 51.1  |            383,152 |
| Woodland | 43,226/11,585/1,029 | —              |     12.8 | 1 × 128, 1 × 512             | 15.1 + 19.0  | 17.0 + 19.0  |                  0 |
| Herd     | 29,351/8,906/742    | 0/23/1         |     12.0 | 1 × 128, 1 × 512             | 16.4 + 16.6  | 18.8 + 16.7  |                  0 |
| Stress   | 29,351/8,906/742    | 20/72/8        |     12.4 | 1 × 128, 1 × 512             | 19.9 + 16.9  | 22.3 + 17.1  |                  0 |
| Mixed    | 55,839/0/0          | 1 near + bird  |     20.9 | 1 × 128, 51 × 512, 20 × 1024 | 64.7 + 172.8 | 66.1 + 172.8 |                  0 |

### Opening, seeking and editing

All time values are milliseconds. The first open is a single measurement. Repeated actions show median / p95. Project size refers to input / redownloaded bytes. The local export can change metadata and supply newly defaulted fields.

| Scene    |         Project bytes | Visible | Editable |  Warm visible | Warm editable |    Seek |    Select | Move 5 mm |  Cancel |
| -------- | --------------------: | ------: | -------: | ------------: | ------------: | ------: | --------: | --------: | ------: |
| Operator |       86,085 / 86,276 |   4,052 |    4,114 |   1532 / 3327 |   1565 / 3361 | 33 / 75 |   62 / 66 | 143 / 178 | 30 / 44 |
| Field    |     160,922 / 160,942 |   5,184 |    5,234 |   2198 / 2597 |   2238 / 2639 | 34 / 96 |   65 / 69 | 346 / 464 | 24 / 27 |
| Woodland |         2,433 / 2,603 |     590 |      620 |     520 / 589 |     537 / 610 | 36 / 37 |   50 / 57 |   40 / 41 | 16 / 16 |
| Herd     |         6,603 / 6,603 |     921 |      957 |     405 / 514 |     430 / 535 | 36 / 37 |   40 / 57 |   37 / 55 | 23 / 32 |
| Stress   |         6,611 / 6,611 |   1,200 |    1,251 |     446 / 569 |     471 / 595 | 37 / 40 |   54 / 57 |   50 / 53 | 16 / 16 |
| Mixed    | 1,080,551 / 1,080,568 |  11,471 |   11,566 | 10004 / 11033 | 10078 / 11098 | 47 / 92 | 140 / 194 | 106 / 119 | 40 / 49 |

Every measured early cancellation acknowledged within 49 ms. All six seek trials met the 100 ms p95 goal. Selection missed it for Mixed. Translation missed it for Operator, Field and Mixed. In Mixed, selecting the landscape needs to present an inspector over a large forest. Its measured selection latency includes the editor and public command path, so this trial cannot assign the cost to the map alone.

### Moving linked equipment

An extra `--replay` run moved the equipment at the start, during the mechanism interaction, at the start again and late in the shot. Each cell reports median / p95 milliseconds over six measured edits after two warm-ups. The middle time was 16.1 s for Operator and 10.1 s for Field.

| Project  |         0 s |   Interaction | Back to 0 s |          30 s |
| -------- | ----------: | ------------: | ----------: | ------------: |
| Operator | 61.8 / 66.0 | 144.3 / 161.7 | 60.1 / 65.0 | 194.4 / 199.3 |
| Field    | 74.2 / 82.3 | 258.2 / 270.5 | 61.9 / 63.0 | 477.3 / 517.2 |

The original build invalidated all clothing checkpoints for a person when a linked mechanism moved. Reconstructing the history made late edits especially expensive. A follow-up build (`index-C9hzgz45.js`) reused [fabric checkpoints](../src/living/people/fabric.ts) for unaffected panels and evaluated the relevant transform chain during replay. The project hashes, browser and hardware were identical. The newer build also included actor appearance edits, so this is a build comparison.

| Project  |         0 s |  Interaction | Back to 0 s |          30 s |
| -------- | ----------: | -----------: | ----------: | ------------: |
| Operator | 50.9 / 53.8 |  65.9 / 86.9 | 58.8 / 65.0 |   99.1 / 99.8 |
| Field    | 60.5 / 69.5 | 82.2 / 117.9 | 64.1 / 66.8 | 146.6 / 152.6 |

At 30 s, p95 fell by 49.9% in Operator and 70.5% in Field. Field still missed the 100 ms goal at both 10.1 and 30 s. For coarse placement in long scenes, return to 0 s before moving the mechanism, then check grips and cloth at the interaction time.

A fresh `--tasks` run on this follow-up build measured the regular sequence independently. All four p95 values met the goal in this run. Both projects reopened and exported, with the original transform restored. Numbers are median / p95 milliseconds.

| Project  |        Seek |      Select |   Translate |      Cancel |
| -------- | ----------: | ----------: | ----------: | ----------: |
| Operator | 31.7 / 40.2 | 54.7 / 65.8 | 64.7 / 69.4 | 14.3 / 37.6 |
| Field    | 33.8 / 59.3 | 53.7 / 69.6 | 69.6 / 83.8 | 11.4 / 14.5 |

### Replacement and disposal

Read left to right across cycles 1, 5 and 10. Heap is JavaScript + backing storage in MiB. The other columns stayed constant at those samples and give the empty/reloaded counts for DOM nodes, event listeners, dedicated workers and renderer resources.

| Scene    | Empty heap                              | Reloaded heap                              | Nodes     | Listeners | Workers | Geometry | Textures |
| -------- | --------------------------------------- | ------------------------------------------ | --------- | --------- | ------- | -------- | -------- |
| Operator | 13.8 + 8.7 → 16.1 + 9.7 → 16.6 + 9.7    | 20.2 + 33.2 → 21.4 + 33.2 → 22.0 + 33.2    | 1012/2035 | 460/640   | 2/2     | 3/66     | 6/35     |
| Field    | 14.6 + 8.9 → 16.4 + 8.9 → 16.9 + 8.9    | 25.0 + 50.9 → 26.2 + 50.9 → 26.8 + 50.9    | 1012/2143 | 460/708   | 2/2     | 3/154    | 6/61     |
| Woodland | 12.5 + 3.2 → 14.0 + 3.2 → 14.5 + 3.2    | 16.1 + 18.9 → 17.2 + 18.9 → 17.8 + 18.9    | 1014/1170 | 458/477   | 0/0     | 3/34     | 6/11     |
| Herd     | 12.8 + 3.2 → 14.6 + 3.2 → 15.0 + 3.2    | 17.2 + 16.6 → 18.6 + 16.6 → 19.1 + 16.6    | 1014/1253 | 458/499   | 0/0     | 3/42     | 6/35     |
| Stress   | 13.0 + 3.2 → 14.8 + 3.2 → 15.3 + 3.2    | 21.1 + 17.0 → 22.5 + 17.0 → 23.0 + 17.0    | 1014/1253 | 458/499   | 0/0     | 3/44     | 6/111    |
| Mixed    | 14.8 + 13.4 → 16.6 + 10.4 → 17.3 + 10.4 | 63.6 + 172.8 → 65.4 + 172.8 → 66.9 + 172.8 | 1014/2744 | 460/784   | 2/2     | 3/856    | 6/75     |

All 60 replacements completed. The renderer returned to three geometries and six textures after each replacement. The mixed loaded backing store stayed within 0.01 MiB of its initial reading. Used JavaScript heap grew after collection, by 1.7–3.3 MiB in the loaded scenes from cycles 1 to 10.

A separate `--retention` trial of the public herd classified V8 heap snapshots at cycles 1, 5 and 10. Only node-type totals were saved. Blank-project code nodes grew by 2,226,520 bytes and object nodes by 11,228 bytes. Reloaded code nodes grew by 1,631,636 bytes, arrays by 226,568 bytes, native nodes by 146,576 bytes and object nodes by 9,368 bytes. Closure byte counts were unchanged. Most additional memory in that trial was compiled code. The loaded array growth warrants longer runs. These are shallow byte counts and the deeper classification covers only the herd. Stable graphics counters alone cannot rule out every kind of leak.
