# METAMORPHOSIS · Kestrel

[Watch with sound · 22 s · 1080p60](../public/examples/metamorphosis.mp4) · [Download the editable project](../public/examples/metamorphosis.kinetic) · [Authoring script](../scripts/metamorphosis.mjs)

![Kestrel closed, half raised and standing](images/kestrel.webp)

Follow the orange wheel arches. On the way up, the front arches spread to form the outside of the feet. The rear arches end up on the shoulders. The low white running lights split with the feet, and the same narrow line reappears in the survey head. Inside the parked rover the sampling tools lie along the sills.

In Kinetic Studio 2.2 open **Examples → Metamorphosis**. Each visit creates an editable copy. Choose **Enable sound** and play from the beginning. Orbit to see the linkage from below. Pause at 5.47 s for the knee and hip transfer, or at 10.7 s for the sampling hand. The gallery camera follows the entire sweep. The nine-shot movie moves closer to the jack, sensor, jaws and closing deck. Both use the same mechanism, motor timing and mix settings.

## How it stands

| Seconds | What to watch | What to edit |
| --- | --- | --- |
| 0–1.5 | A central stabilizer and two rear pads descend. The chassis lifts 3 mm clear of the tires. | `stand-position`, `pad_R-position`, `pad_L-position`, `keel-position` |
| 1.5–2.82 | Loaded on the three jacks, each axle half moves 10.7 mm outward. The soles extend before the chassis lowers. | The `spread-` X overrides share travel with the shins, sleeves and rods. `shoe_L` and `shoe_R` carry the soles. |
| 2.98–6.85 | The ankle rises on a Bézier curve. The knee bends back as the hip counters it. A two-stage actuator extends the thigh. The rear deck folds clear. | Follow `keel → ankle → knee → ram → hip`. The middle sleeve travels half the 31 mm ram extension. |
| 6.85–9 | The ankle settles from 99.5° to 97°. The chest closes, the sensor rises and both grippers unfold. | Inspect `fascia`, `neck`, `rail_R`, `arm_R`, `elbow_R` and the matching left chain. |
| 9–13 | The stance holds while the head scans. The right jaws open and close against a driven thumb. | Most tracks hold from 9 to 13. The short head and hand hold runs 10.85–11.15. `grasp_R` reads finger rotation. |
| 13–22 | The mechanism retraces the lift. The jacks take the load before the axle closes. | Change the forward stroke and inspect its reflected times at `22 − t`. The cameras take a different route on the way home. |

![Twelve poses in the gallery, including the return stroke](images/kestrel-motion.webp)

The [assembly](../scripts/metamorphosis/assembly.mjs) uses 404 nodes, 52 of them groups. There are 187 recipe owners and 165 copies. Of these copies, 163 follow their owner's finish. The scene uses 154 local reflections, 13 named finishes and the [multi-material turbine wheel](geometry.md#a-turbine-wheel-and-its-opposite). It contains 129,354 triangles and no external media. The two camera tracks and 44 mechanical tracks include 34 vector key tracks, 10 scalar overrides and two links. All 42 mechanical key tracks reverse by their timing definition. No scale animation is used.

The [score](../scripts/metamorphosis/score.mjs) uses only the electric motors. Twenty drives follow the speed of their own axes. Listen for the jacks at 0.63 s, the low axle motor as the chassis rises and the much smaller scan and gripper motors around 10 s. The drives wind down at rest. The score has no triggered sounds. In `sound_inspect` use the sustained source counts in `activity` and inspect the drives with `bindings`. Use `sound_render` for actual energy.

The stereo field follows the camera. The encoded film measured −16.56 LUFS integrated with a true peak of −2.89 dBTP. The continuous camera WAV measured −17.15 LUFS. To repeat the measurement, run `ffmpeg -hide_banner -nostats -i metamorphosis.mp4 -vn -filter:a loudnorm=print_format=json -f null -` from the film directory and read `input_i` and `input_tp`.

The lighting uses `darkRim` at 64° azimuth and 44° elevation. A reflection level of 1.12 outlines the tires and metal. The bright lamps and specular highlights feed a bloom threshold of 2.6 with strength 0.27. Compare the same wheel, glass, paint and light under all four rigs with the lighting study below.

## Inspect the moving parts

![Front, right, rear, left, top and underside views of the rover and explorer](images/kestrel-angles.webp)

The assembly grew through repeated [temporary photographs](webmcp.md#visual-feedback). A rig study caught a sleeve losing lateral alignment. Giving its spread motion a separate X channel kept the extension and the wheel travel together. Mesh checks also exposed crossings at the leg bores and shoulders. The corrected rig has space for the actual rods and sockets.

Try this read-only `scene_validate` request in a copy. Measure the tire against its housing at both ends of the vehicle. At rest the right front arch has 1.747 mm of clearance and the rear shoulder has 1.700 mm. The independent ground rows show when the front wheel leaves the floor and when the sole takes contact.

```json
{
  "times": [0,1.23,1.9,2.82,5.47,11,16.53,20.44,22],
  "ground": { "ids": ["front_R","sole_R","stabilizer","support_L","support_R"] },
  "interference": { "mode": "mesh", "pairs": [["front_R","arch_R"],["rear_R","shoulder_R"]], "clearance": 0.25 }
}
```

The [full survey](../scripts/metamorphosis/review.mjs) covered 53 poses on both strokes. It compared solids on different moving carriers, including moving against fixed. Every sample returned just the two expected lamp seat contacts, `arch_L` against `mask_L` and the right pair. There were no intersection warnings or truncated reports. The sweep performed 13,844 mesh pair tests after pruning. Fixed trim on the same carrier was outside that search.

A further 390 explicit checks tested individual connections, including joints on the same carrier. `maxGap` was 1 mm for connections. Wheels used 0.25 mm minimum clearance.

| Surfaces checked | Samples of pairs | Measured gaps, mm |
| --- | ---: | ---: |
| Landing gear | 32 | 0.178–0.227 |
| Legs | 140 | 0.091–0.658 |
| Hands | 80 | 0.137–0.248 |
| Shoulder sockets | 52 | 0.284–0.286 |
| Head and deck | 54 | 0.175–0.600 |
| Tires and housings | 32 | 1.700–5.344 |

The [independent framing check](../scripts/metamorphosis/framing.mjs) reopens the actual GLB, plays its animation and measures transformed vertices for every displayed frame plus the loop boundary. All 1,321 samples had at least one complete support set within 0.003 mm of the floor. The sets were four tires, three jacks, or two front tires and both soles. The lowest observed vertex was about 0.000002 mm below zero. This confirms geometric contact at these samples. The motion is a kinematic design study. It does not solve force balance, structural loads or continuous collision. See the [limitations](articulation.md#spatial-checks).

The wide shots kept the assembly inside the frame. The closest any projected vertex came to a normalized edge of 1 was 0.930 in the gallery and 0.906 in the wide film shots. The insert shots checked only their intended subject. The [camera script](../scripts/metamorphosis/camera.mjs) uses a step on each cut so seeking never interpolates across shots.

## Reproduce the shoot

Use the [development setup](development.md), a recent installed Chrome with WebGL 2, native WebMCP, AVC and AAC encoders, and FFmpeg with ffprobe on PATH for independent checks. Run `npm run build` then `npm run preview`. From a second PowerShell in this checkout, set the address to the preview's actual port.

```powershell
$env:STUDIO_URL = 'http://127.0.0.1:4173/kinetic-studio/'
$env:STUDIO_OUT = '.preview/kestrel-review'
node scripts/metamorphosis.mjs --study --detail --travel --survey --full
$env:STUDIO_OUT = '.preview/kestrel-film'
node scripts/metamorphosis.mjs --gallery --shots --sound --film
node scripts/metamorphosis/framing.mjs
node scripts/verify-films.mjs --project "$env:STUDIO_OUT/metamorphosis-film.kinetic" --wav "$env:STUDIO_OUT/metamorphosis-film.wav" --movie "$env:STUDIO_OUT/metamorphosis.mp4" --size 1920x1080 --driven --json "$env:STUDIO_OUT/audit.json"
```

Each authoring run starts a new disposable project. The script discovers the 18 tools, submits labeled `scene_apply` batches with current stamps, and gets validation and PNGs from public site tools. Downloads use `project_export` and the visible review controls. Six edits build the rig, one adds sound and one adds the continuous camera. The film uses one further edit for its nine shots. The [project test](../tests/metamorphosis.test.mjs) compares the exported document with the recipe and checks the reverse poses.

- The review directory contains separate junction studies, timed ground reports, the full survey and individual pair measurements. The film directory contains `hero.png`, `vehicle.png`, `angles.png`, `transformation.png`, the editable gallery and film projects, animated GLB, WAV, MP4, camera metadata and audit reports.
- For a faster gallery run, use `--gallery` alone. For a wheel or finish study, use a fresh output directory and run `node scripts/metamorphosis.mjs --wheel` or `node scripts/metamorphosis.mjs --light` separately. Use `--sound` for the continuous-camera WAV.
- Kinetic Studio renders and encodes the film and soundtrack. Independent decoding checked 1,320 1920×1080 AVC frames at 60 fps, 48 kHz stereo AAC, 768 trailing padding samples and no clipped samples. For a motor-only film the verifier samples motion every 100 ms while any drive exceeds 5% of its reference speed. At 195 such instants the WAV and decoded stereo had zero measured lag and channel skew. Files can vary with codecs and the GPU. Review the pictures and listen to the mix as well as running the checks.

The repository carries one gallery project, poster, movie and reduced documentation pictures. Full-resolution sheets, film project, independent renders and logs belong in local output directories.

[Release checks](validation-2.2.md) · [What changed in 2.2](release-notes-2.2.md)
