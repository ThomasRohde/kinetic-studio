# Three machines to take apart

Choose **Examples**. These designs open as editable documents with a score and a shot list. A free orbit lets you examine a detail. Use the camera control to follow the directed sequence again. Enable sound for motion-driven audio. Each model starts a new draft and can be saved as a project. No external images, model licences or recordings are required.

| [FIELD UNIT](field-unit.md) | [RIGGER](mechanics.md) | [FOUNDRY](foundry.md) |
| --- | --- | --- |
| ![Ice survey robot](../public/examples/field-unit.webp) | ![Service manipulator](../public/examples/rigger.webp) | ![Optical pyrometer](../public/examples/foundry.webp) |
| At 8.68 s inspect the three pads around the moving probe. Open the canopy source to edit its loft. | At 6.5 s inspect the position of the tool and the three sheaves, then the winch. | At 5.35 s compare the eight iris leaves. Open the lid finish and try a different service age. |
| 217 nodes, 190 visible solids, 91,442 visible triangles | 450 nodes, 411 visible solids, 70,276 triangles | 75 nodes, 58 visible solids, 102,140 triangles |
| 7 shots, 10 sound sources | 6 shots, 5 sound sources | 6 shots, 4 sound sources |

The triangle counts above include every visible instance in each animated GLB. FIELD UNIT also retains a hidden 68-triangle mirrored label for editing. `scene_validate` checks it too, for 191 solids and 91,510 triangles in the project.

## RIGGER 07 · Valve service

An elbow-up arm crosses the bed, lowers a rotary chuck, clamps a square valve stem and turns it once. Two cylinders telescope and the running line passes over the head, elbow and shoulder sheaves. The orange spool turns with the changing length of the rope. Teal and black hoses join the two hydraulic assemblies.

Select the **Cable route** set, then inspect the three-sheave mechanism in **Motion**. The drive is easiest to see from the fifth bookmark. At 6.5 s the pitch line has paid out 46 mm and the drum has turned through 351.414°. The 7.5 mm drum radius and 50 mm range produce 381.972° of travel. Scrub the third shot between 4.9 and 5.4 seconds to watch both linked jaws register against the flats. Switch to the fourth shot for the rotating drive.

The [recipe](../src/examples/rigger.ts) defines the tool goal, jaw closure, carriage lift and spindle motion. The arm and wrist solve from the goal. The drum, sheaves, flexible route and rod lengths come from the rig. The valve follows the drive during the engaged turn. This is a geometric demonstration. The pads do not transmit simulated torque. See the [solver checks](mechanics.md) for tolerances.

## Checking the actual output

Run the following PowerShell in a working checkout. Adjust the address for the local production preview. The scripts use installed Chrome in isolated contexts, request production jobs through the public tool and use the export dialog to download them. For the offline Khronos check, install the pinned validator as described in [interchange evidence](interchange-evidence.md).

```powershell
$env:STUDIO_URL = 'http://127.0.0.1:4173/kinetic-studio/'
$env:OUT = '.test/p23/field/film'
node scripts/production/field.mjs --film
$env:OUT = '.test/p23/rigger'
node scripts/production/rigger.mjs --film
$env:OUT = '.test/p23/foundry/browser'
node scripts/production/foundry.mjs --film
$env:OUT = '.test/p23/pose-checks'
$folders = @('.test/p23/field/film', '.test/p23/rigger', '.test/p23/foundry/browser')
node scripts/production/poses.mjs @folders
$models = Get-ChildItem -LiteralPath $folders -File -Filter '*.glb' | Select-Object -ExpandProperty FullName
foreach ($folder in $folders) {
  $movie = Get-ChildItem -LiteralPath $folder -File -Filter '*.mp4'
  $wav = Get-ChildItem -LiteralPath $folder -File -Filter '*.wav'
  $scene = if ($folder -eq $folders[0]) {
    Get-Item -LiteralPath 'public/examples/field-unit.kinetic'
  } else {
    Get-ChildItem -LiteralPath $folder -File -Filter '*.kinetic.json'
  }
  $size = if ($folder -eq $folders[2]) { '1280x960' } else { '1440x1080' }
  $report = Join-Path $folder 'film-check.json'
  node scripts/verify-films.mjs --driven --project $scene.FullName --wav $wav.FullName --movie $movie.FullName --fps 30 --size $size --json $report
  if ($LASTEXITCODE) { throw "Film check failed in $folder" }
}
node scripts/interchange-validate.mjs @models
```

The pose runner reads the actual browser downloads in a second application. The independent Three.js loader and player receive a GLB. A separate reference calculation reads the matching project. The comparison includes every frame and its endpoint, authored keys, 97 deterministic out-of-order times, and points on and 10 µs to either side of shot boundaries. It checks every visible world frame at its origin and 10 mm along all three axes. The viewer also reconstructs each attachment, the camera and its changing field of view. One deliberately hidden reflected FIELD UNIT logotype must stay absent.

Chrome 159.0.8154.110 on the Windows review machine produced the following results. The limits were 0.05 mm and 0.001° throughout. Observed maximum errors are rounded up in the table.

| Source | Samples | Part checks | Pin checks | Origin mm | Axis ° | Camera mm | FOV ° | Animated GLB bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| FIELD UNIT | 613 | 132,408 | 1,226 | 0.009995 | 0.000522 | 0.000560 | 0.000005 | 16,527,396 |
| RIGGER | 532 | 239,400 | 9,576 | 0.010010 | 0.000564 | 0.002390 | 0.000024 | 4,073,136 |
| FOUNDRY | 712 | 53,400 | 0 | 0.000958 | 0.000237 | 0.001177 | 0.000014 | 20,145,616 |

The largest offset-point difference was 0.010032 mm. Maximum attachment error was 0.001337 mm. None of the three rigs returned an issue. The first Khronos check flagged missing tangent space on 249 FIELD UNIT and 83 FOUNDRY primitives. After the [tangent correction](interchange.md#surface-orientation), each GLB returned zero errors, warnings, hints or infos. The loaded files had 446 normal-mapped surface instances with finite, unit, perpendicular tangents. The player loaded all referenced texture images. Studio lighting, screen-space effects and the procedural recipe editor stay in Studio.

| Studio film | H.264 frames at 30 fps | Picture time | 48 kHz AAC stereo | Integrated loudness | True peak |
| --- | ---: | ---: | ---: | ---: | ---: |
| FIELD UNIT · 1440 × 1080 | 480 | 16.000 s | 16.000 s | −18.4 LUFS | −2.4 dBTP |
| RIGGER · 1440 × 1080 | 420 | 14.000 s | 14.016 s | −18.9 LUFS | −1.7 dBTP |
| FOUNDRY · 1280 × 960 | 600 | 20.000 s | 20.011 s | −26.3 LUFS | −3.1 dBTP |

The last partial AAC packet accounts for the duration differences. FFmpeg decoded all three movies. The sound pass raised the two softer original mixes and tied a new friction source to the meter needle. FOUNDRY is intentionally sparse with a quiet ending. These scores contain no changes to the earlier gallery projects or to the archived excavator.

The independent [film check](../scripts/verify-films.mjs) extracted 41 FIELD UNIT, 14 RIGGER and 41 FOUNDRY trigger times from their scores. Around each of these 96 instants it compared both decoded channels with the separately delivered WAV. All had zero measured lag and channel skew. Minimum correlation by film was 0.994937, 0.999553 and 0.998278 respectively. The largest video timestamp error was 0.000333 ms after text rounding. These checks cover 1,500 frames and the audible mix around the triggers. They do not measure sensor or speaker latency.
