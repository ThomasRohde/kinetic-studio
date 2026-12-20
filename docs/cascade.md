# Cascade · A mechanical marble lift

[Open an editable copy](https://thomasrohde.github.io/kinetic-studio/?example=cascade) · [Watch with sound](https://thomasrohde.github.io/kinetic-studio/examples/cascade.mp4) · [Download the project](https://thomasrohde.github.io/kinetic-studio/examples/cascade.kinetic)

[![Cascade at the release gate](images/cascade.png)](https://thomasrohde.github.io/kinetic-studio/examples/cascade.mp4)

Follow Vermilion, the red marble. The shutter holds it at the top. When the shutter rises, it runs along the front of the walnut plinth, curls back beneath the upper track, turns around the rear hairpin and rolls into the lift. The wheel picks it up and returns it to the gate. Listen for a different pitch at the gate for each of the five marbles.

## Inspect a run

1. Press **Space** to play the saved take. Drag a colored timeline lane to follow the height of that marble. All five tracks carry dense physical samples.
2. Select **Physics → Run**. This starts from the original poses and velocities, even with a recording in the project. Pause after the preview appears. A run regenerates the contact report.
3. Select **Release gate** in the outliner, turn on **Only selected bodies** and click **Release gate / Vermilion**. The first meeting starts at about 0.263 s. Compare the marble just after 0.38 s. Turn on **Show colliders** and limit the outlines to your selection to see the moving proxy.
4. Choose **Selection tools → Recall All marbles** beside the outliner search. Under **Object**, change their finishes. A material edit leaves the take valid. The other sets cover guard rails, running rails, paddles and pillars.
5. For a physical edit, change a marble's restitution. The recording clears. Run again and check for two gate visits per marble. **Bake** accepts the new preview. **Undo** can restore an earlier take. Export **Project** for a complete copy with the original PNG.

## How it works

The [recipe](../src/examples/cascade.ts) creates 253 nodes, 217 solids and 123,596 triangles. It uses standard Sculta primitives, custom source, instances and ordinary parent transforms. The [authoring script](../tests/host/cascade.mjs) starts blank and sends each batch through the site's registered tools. It applies the walnut preset, adjusts its scale and grain, simulates, checks the gate contacts and bakes the accepted result. The gallery opens that portable file through the normal importer.

- The four-paddle rotor turns at 72°/s. A 48-tooth gear drives the 16-tooth pinion at −216°/s. A separate −4 ratio link spins the timing crank. A phase-matched 0.8 Hz oscillation moves the shutter vertically through 38 mm, keeping its Scotch yoke aligned with the crank pin. If you change rotor speed, retime the shutter frequency to four times the rotations per second. These are authored relationships. The teeth do not drive the solver.
- The lift and gate are kinematic. Eleven fixed bodies model the track and guides using compound collision shapes. Five dynamic 20 mm marbles roll and collide under gravity. The 18 bodies use 268 shapes. A curved visual rail uses short collision segments. The visible fittings and small fasteners remain decorative.
- The [tests](../src/examples/cascade.test.ts) compare the package with the recipe, verify the embedded original, check that no marble has authored position keys, check yoke alignment and gear phase, and test the marble centers against the turned posts on every recorded tick. In a fresh simulation, every marble must reach each track section and the wheel, then pass the gate twice. The [browser journey](../tests/browser/cascade.spec.mjs) checks the fresh run, repeated resets, filtered contact selection, recording, scrubbing and textured animated GLB.
- The saved take lasts 15 seconds at 240 Hz. It contains 3,600 steps and 18,005 poses including the initial samples. A local run recorded 1,935 contact episodes, ten of them at the shutter. The five final centers are within 2.62 mm of their starting centers. Looping restarts the take with a small physical discontinuity. No endpoint correction was applied. A different solver build can produce different contacts.

## Reproduce the film

The editable gallery version keeps the camera free at 30 fps. The [60 fps camera project](https://github.com/ThomasRohde/kinetic-studio/releases/download/v2.0.0/cascade-film.kinetic) adds six camera tracks to the same bake. The [film script](../scripts/cascade.mjs) drives a disposable Chrome instance using WebMCP and the normal export sheet. A 16:9 viewport feeds the studio's H.264 exporter. The 900 frames run at actual speed. Use a Chrome installation with the requisite WebMCP and WebCodecs support.

With a production preview running on port 4173, use a second PowerShell session in the repository.

```powershell
$env:STUDIO_URL = 'http://127.0.0.1:4173/kinetic-studio/'
$env:STUDIO_OUT = '.preview/cascade'
node scripts/cascade.mjs --shots --film
node scripts/cascade-sound.mjs
```

[The soundtrack](../scripts/cascade-sound.mjs) synthesizes damped oscillator strikes and rolling noise from the recorded positions, crossings and speeds. The gate notes mark arrival, and wheel clicks mark the return path. Panning follows the horizontal position. This is sound design based on the simulation. The studio's own video export is silent.

Use FFmpeg to combine the silent movie and 48 kHz stereo float audio into a web-playable file. The color conversion below matches the full-range capture used for this release. Check the range if your encoder differs.

```powershell
ffmpeg -i .preview/cascade/cascade-silent.mp4 -f f32le -ar 48000 -ac 2 -i .preview/cascade/mechanism.f32le -vf 'scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p' -c:v libx264 -preset slow -threads 6 -crf 17.5 -color_range tv -colorspace bt709 -color_trc bt709 -color_primaries bt709 -c:a aac -b:a 192k -metadata title='Cascade · A mechanical marble lift' -metadata artist='Kinetic Studio' -movflags +faststart .preview/cascade/cascade.mp4
ffmpeg -i .preview/cascade/machine-hd.png -vf 'crop=1458:1080:286:0,scale=810:600:flags=lanczos' -quality 94 .preview/cascade/cascade.webp
```

The same directory contains `cascade.kinetic` and `cascade-film.kinetic`. Project IDs and file hashes can differ between runs. See [provenance](provenance.md) for the original texture and distribution details.
