# Reproducing the production benchmarks

The [evidence matrix](production-evidence.md) distinguishes supplied measurements, independent reproductions and analogues. The [release review](validation.md) covers the test environment and remaining limits.

Run from the repository root in PowerShell 7. The local run used Node 25.9.0, installed Chrome 159, WebMCP, WebGL 2, FFmpeg and ffprobe on PATH. Use a disposable checkout or separate output directories for repeat runs. Production scripts write reports, captures and downloads into the requested directory. The private interchange harness and validator use fixed paths under `.test/p23/interchange`. Keep private model inputs and results out of source control, site assets and public test logs.

## Baseline and public suite

Build the candidate as described in [development](development.md). Start it with `npm run preview -- --port 4173 --strictPort`. To compare versions, build tag `v2.2.0` (commit `7456b2e`) from a separate checkout with its own lockfile and serve it on port 5323 under the same base path. Use identical browser settings, fresh contexts and one workload at a time for performance runs. Do not mix CPU profiling into throughput measurements.

```powershell
$env:STUDIO_URL = 'http://127.0.0.1:4173/kinetic-studio/'
$env:STUDIO_CHROME = 'chrome'
$env:CHECK_FFMPEG = '1'
$env:BASELINE_URL = 'http://127.0.0.1:5323/kinetic-studio/'
$run = '.test/p23/repeat'
npm run check
npm test -- --maxWorkers=6
npm run test:browser -- --output "$run/browser"
node scripts/sdt/test.mjs
```

Omit `BASELINE_URL` for a 2.3-only run. Two optional Vitest cases and one browser test for the private machine require the variables below. The interactive examples, mechanical fixtures, synthetic worker stalls, small historical files, upgrade checks and example films do not require the field projects.

```powershell
$env:OUT = "$run/banks"
node scripts/production/assembly.mjs --array
$env:OUT = "$run/precision"
node scripts/production/precision.mjs
$env:OUT = "$run/compare"
node scripts/production/compare.mjs
$env:OUT = "$run/center"
node scripts/production/center.mjs
node scripts/production/finishes.mjs --out "$run/finishes"
node scripts/production/audio.mjs --out "$run/friction"
```

- **Authoring.** The [linked bank](assemblies.md) has 36 occurrences including the master bank. Verify the propagated labels, dependency impact, saved file and a mirrored drum after reopening. [Geometry tests](precision.md) compare decoded positions, normals, topology, spacings and ground heights. [Source tests](../tests/browser/source-23.spec.mjs) require recovery from an interrupted 1,000-segment cut and identify the failed command inside an atomic edit.
- **Photography.** [The comparison runner](../scripts/production/compare.mjs) renders one second of Atlas at 12 fps at 1680 × 990 and 1366 × 1160 CSS pixels. It decodes both movies. All twelve frames matched on this system. It also removes, recreates and restores FOUNDRY finishes through the registered tools at two lenses. File-level checks can vary with codecs. Investigate any pixel difference with the reported build, browser and adapter.
- **Gallery.** Use the [three-project procedure](showcase.md) for all 1,500 frames of the new films, WAVs, GLBs and an independent player. Follow the individual notes for [Kestrel](metamorphosis.md), [Aria](aria.md) and [Cascade](cascade.md). The [listening bench](audio-production.md) identifies every stroke.
- **Rendering.** See the [render-quality fixtures](render-quality.md) for AO, contact, lighting, still and movie comparisons. [Runtime](runtime.md) contains the separately loadable example and player controls.

To measure [tool latency during play](large-scenes.md#slow-graphics) run the same 18 queries on installed Chrome and the pinned Chromium headless shell. Check the renderer in `latency.json` before comparing two runs. Keep the two PNG files from each run to compare dimensions and content. The run records the buffer size on every callback.

```powershell
$env:OUT = "$run/chrome-pacing"
node scripts/production/responsiveness.mjs
$env:STUDIO_CHROME = $null
$env:OUT = "$run/shell-pacing"
node scripts/production/responsiveness.mjs
$env:STUDIO_CHROME = 'chrome'
```

## Optional private inputs

Use a verified copy under `.test/p23/reference` with the following paths. Obtain it independently. None of these files are prerequisites for using the product. [Reference identities](production-evidence.md) give the recorded digests. The saved model predates the last lens adjustment. Its camera tracks are intact.

| Path under the reference root | Purpose |
| --- | --- |
| `kinetic/leviathan.kinetic.json` | Complete saved revision 44 |
| `kinetic/webmcp-batches.json` | 43 archived edits |
| `reports/clearance-inputs.json` and `reports/final-clearances/*.json` | 22 requests and their expected rows |
| `reports/studio-poses.json` | Historical transforms |
| `presentation/cameras.json` | Six inspection viewpoints drawn from the original lens list |
| `exports/master/leviathan-static.glb` and `exports/master/leviathan-animated.glb` | Parked and externally assembled masters |
| `exports/runtime/leviathan.glb` | Externally grouped comparison |

```powershell
$env:REFERENCE = '.test/p23/reference'
$env:KINETIC_REFERENCE = $env:REFERENCE
$env:LEVIATHAN = "$env:REFERENCE/kinetic/leviathan.kinetic.json"
$env:BATCHES = "$env:REFERENCE/kinetic/webmcp-batches.json"
$env:CAMERAS = "$env:REFERENCE/presentation/cameras.json"
$env:KINETIC_22_PROJECT = (Resolve-Path $env:LEVIATHAN).Path
$env:KINETIC_22_SHA256 = '8664a65aa3c14d778929ce01146a43a020c220de44f81a4d0723cab02c8f29ee'
npm run test:browser -- migration.spec.mjs --output "$run/private-import"
```

## Editing and validation

```powershell
$candidate = $env:STUDIO_URL
$env:STUDIO_URL = $env:BASELINE_URL
$env:BASELINE_22 = '1'
$env:OUT = "$run/limits"
node scripts/production/baseline.mjs
$env:BASELINE_22 = $null
$env:OUT = "$run/editor-22"
node scripts/production/profile.mjs replay import
$env:STUDIO_URL = $candidate
$env:OUT = "$run/editor-23"
node scripts/production/profile.mjs replay import cycle
$env:OUT = "$run/loads"
node scripts/production/profile.mjs loads
$env:OUT = "$run/clearance"
node scripts/production/clearance.mjs
```

The [profile report](large-scenes.md) explains the paired runs and archival precision differences. Timings use disposable browser automation. They exclude any wait for a host to approve an external agent call. The [clearance replay](../scripts/production/clearance.mjs) compares the original **multiset** of rows, including repeated samples. It preserves keys, participants, timestamps and measured values. It requires an actual cancellation, a page reload, discovery of the saved job, resumption and no missing or unresolved work. The representative run performed 5,557,429 solid comparisons in 170 chunks, retained 98 readings over the interruption and produced 1,425 identical readings in 40.019 seconds. The smallest measured pair clearance was 1.999998 mm. The ground discrepancy was at most 0.000002 mm. These samples do not certify a continuous trajectory.

## Direct outputs and external playback

Use a fresh output directory with room for compressed movies, PCM and model downloads. The movie script uses a disposable regular profile so the storage quota resembles an editor session. Setting `PRIVATE=1` requests an ephemeral context with a potentially smaller quota. The requested plan does not alter the project or rescore its sources.

```powershell
$env:OUT = "$run/delivery"
node scripts/production/reel.mjs master uhd wav motion game
node scripts/production/inspect-reel.mjs
node scripts/production/runtime.mjs
node scripts/production/runtime.mjs --clip
$env:KINETIC_DELIVERY = $env:OUT
npm test -- --maxWorkers=6 tests/interchange.benchmark.test.ts
```

The first command waits for the real production jobs and delivers them through the human-facing dialog. The second runs external decoders. The player runs load the editor downloads and exercise source selection, visibility, level and proxy changes. The extra take comes from a second import with a new project identity. The numeric test measures the downloaded assets, including a separate clip, against source evaluation. See [interchange evidence](interchange-evidence.md) for the independent Khronos checks, externally grouped comparison, memory observations and reproducible performance harness.

| Output from editor | Bytes | Observations on review machine |
| --- | ---: | --- |
| H.264 / AAC master | 113,084,264 | 78 s picture, 1,872 frames, 1920 × 1080 at 24 fps. 28.965 s running, 30.123 s through delivery. A second delivery matched byte for byte |
| Full UHD master | 434,977,011 | 78 s picture, 1,872 frames, 3840 × 2160 at 24 fps. 28.425 s running, 30.012 s through delivery. A second delivery matched byte for byte |
| UHD cut from 9 to 11 s | 10,053,472 | 48 frames, 3840 × 2160 at 24 fps, 3.903 s through delivery |
| Original six-source WAV | 14,976,044 | 3,744,000 stereo PCM frames at 48 kHz. Same SHA-256 as the baseline |
| Articulated GLB | 12,196,176 | 2.148 s running, 2.447 s through delivery. All visible geometry, 151 channels |
| Runtime ZIP | 49,214,282 | 3.395 s running, 3.941 s through delivery, full, medium, distant, proxies, clip and manifest |
| Separate take | 4,042,815 | 1.409 s running. Bound to both the exported master and the runtime asset |

The independent timing check saw 12 cuts and no identical neighbouring pictures. The largest timestamp discrepancy was 0.000334 ms after text rounding. Decoded master audio had zero sample lag against PCM in 24 active windows. Two windows were silent and provide no lag measurement. Reported AAC duration includes 16 ms of final packet padding. Measurements of short video, stress and friction mixes are in [audio production](audio-production.md).

### Full 4K run

After the previous run, keep `OUT` on the same folder and `LEVIATHAN` on the original R44 input. Allow space for both an encoded file and separate browser downloads. This optional pass uses High and the same camera and score as the HD film.

```powershell
node scripts/production/reel.mjs master4k
node scripts/production/inspect-reel.mjs --master4k
node scripts/verify-films.mjs --driven --project $env:LEVIATHAN --movie "$env:OUT/leviathan.mp4" --wav "$env:OUT/leviathan.wav" --fps 24 --size 1920x1080 --json "$env:OUT/sync-hd.json"
node scripts/verify-films.mjs --driven --project $env:LEVIATHAN --movie "$env:OUT/leviathan-4k.mp4" --wav "$env:OUT/leviathan.wav" --fps 24 --size 3840x2160 --json "$env:OUT/sync-4k.json"
```

The second command compares every picture on an area-filtered 192 × 108 luminance grid. The mean absolute difference was 1.647 out of 255. The worst frame mean was 1.970 at frame 324, below the five-level review threshold. This tests matching composition and timing at two resolutions. Fine detail can differ. The fan guard and figure at 13 s show the difference at native scale.

The decoded 48 kHz stereo float streams matched each other byte for byte with this FFmpeg build. Each film also matched the separate WAV in all 670 active synchronization windows. The UHD movie used 44.42 Mbit/s H.264 and 192 kbit/s AAC. The estimated 452,835,663 bytes exceeded the actual file by 4.1%. These were individual runs on the same Windows laptop. The small wall-time difference between the two runs does not establish a general performance relationship.

## Separate derivatives

```powershell
node scripts/production/audio.mjs --reference $env:REFERENCE --out "$run/sound"
$env:OUT = "$run/conditions"
$env:WIDTH = '1920'
$env:HEIGHT = '1400'
$env:TILE = '512'
node scripts/production/weather.mjs
```

The master film uses the original six sources. The other sound studies are separate copies for workload, sync and listening checks. The weathering script verifies the input digest, uses fixed seeds on fourteen finishes, saves three independent projects, checks the unchanged machine and records six views of each condition. The original factory and abandoned states are creative interpretations of the same model. Keep project files alongside the imagery if they may need further authoring.

### Combined picture and sound study

The optional `--film` pass uses the same dimensions, resolution and private references as above. It adds just the five missing revision 33 sound assignments to the abandoned copy. Compare all nodes, camera, timeline and motion data against the input and retain every one of the six final source settings. The hash test also checks the independent eleven-source WAV.

```powershell
$env:OUT = "$run/last-shift"
$env:LENSES = '07,10,12'
node scripts/production/weather.mjs --film
$original = $env:LEVIATHAN
try {
  $env:LEVIATHAN = "$env:OUT/last-shift.kinetic.json"
  node scripts/production/inspect-reel.mjs
  node scripts/verify-films.mjs --driven --project $env:LEVIATHAN --movie "$env:OUT/leviathan.mp4" --wav "$env:OUT/leviathan.wav" --fps 24 --size 1920x1080 --json "$env:OUT/film-check.json"
} finally {
  $env:LEVIATHAN = $original
  Remove-Item Env:LENSES
}
```

The local run produced a 113,236,152-byte 1080p24 movie in 28.669 s of job time, a 10,658,944-byte UHD cut in 3.798 s and the 14,976,044-byte reference WAV in 6.820 s. FFmpeg decoded both movies, recovered all 12 transitions in the 78 s film and found zero adjacent duplicate frames. At 670 active instants the weakest WAV to AAC correlation was 0.994958. Neither channel shifted. The two seconds around the first cut also exercised UHD output with the new finish.
