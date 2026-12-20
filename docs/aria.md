# Aria · Blue hour

[Open the instrument](https://thomasrohde.github.io/kinetic-studio/?example=aria) · [Watch the film](https://thomasrohde.github.io/kinetic-studio/examples/aria.mp4) · [Download the free-camera project](https://thomasrohde.github.io/kinetic-studio/examples/aria.kinetic) · [Download the film project](https://github.com/ThomasRohde/kinetic-studio/releases/download/v2.1.0/aria-film.kinetic)

[![Aria, its pin cylinder, bars and 15 glass drops in the studio](images/aria.png)](https://thomasrohde.github.io/kinetic-studio/examples/aria.mp4)

The melody starts with a low D under A. The first phrase asks a question in D, the next answers on the dominant. The melody climbs over a descending bass, then the last chord rolls across the bars from D3 to D5. A high A answers before the machine settles. The cylinder makes one turn in 24 seconds.

## The action

The [engraving plan](../src/examples/aria.ts) has twelve groups of six eighths at 300 ms per eighth. Each pin specifies a lane and lift height. The same plan places the pins and builds the timed fork motions. The drum and readers visualize that timing. Their tooth and pin contacts are kinematic. The sound engine never reads the plan.

Each of fifteen 18 mm glass drops has a dynamic 8.2 g spherical body on a vertical slider. A fork has two kinematic tines. It lifts, holds for 35 ms, then withdraws in about 33 ms. The nominal release precedes the desired impact by the free-fall time for that height. Gravity, finite solver steps, friction, contact and rebound determine when the marble reaches the fixed bar. The drops have no position keys.

The longest bar is 104 mm, the shortest 66.2 mm. Their written notes span D3 to A5. A shared brass voice sets the spectral balance. Each bar has its own pitch, level, decay and a 255 mm/s threshold that rejects weak returns. The lowest note has 2.68 s nominal decay and the highest 1.812 s. The quiet train and the felt cradles supply the background mechanism. The only imported asset is the walnut image.

## Try changing the music

1. Open a copy, enable sound and click the gold mark at about 1.62 s. The D5 drop strikes its bar at tick 194. The next E5 arrives at tick 230.
2. Select the D5 bar. Enter **C5** in **Note or Hz**, then play the opening. The contact stays at tick 194. Listen for the changed interval. Undo to restore the phrase.
3. Save a copy before experimenting. Remove the D5 fork's lift track in **Motion**, then run physics again. That ball now rests on the tongue and the D5 part of the phrase disappears. Undo restores the previous track and bake.

The [causal test](../tests/sound/aria.test.ts) checks all 86 physical strikes, compares audio before and after tuning, then runs the machine with the D5 bar removed and separately with its lift disabled. In both runs the other notes survive. There is no prerecorded backing track.

## A public authoring journey

> Start with an empty project. Make a brass-bar music box with a walnut base, guided colored glass drops and a rotating pin cylinder. Use timed forks to lift the balls and real gravity to play the notes. Show me which two parts made the first high note, then let me hear the opening before you bake the take.

The [host journey](../tests/host/aria.mjs) starts with an empty scene and sends seven labeled batches through `scene_apply`. It applies the walnut finish and mapping with `material_apply` and checks 605 solids and 194,636 triangles with `scene_validate`. It runs `simulation_control` at 120 Hz for 2,880 steps. It pages through `sound_inspect` for the fifteen bar IDs, matches each marble to its own bar within 20 ms of its pin time and accepts the matching preview. The largest measured difference was 16.67 ms. The agent can use `sound_render` for excerpts and `project_export` to open a download review.

The [camera plan](../scripts/aria-camera.mjs) moves from a full view into the glass, crosses the drive train and pin drum, then returns across the keyboard as the last chord lands. The gallery keeps free orbit at 30 fps. The second project includes the six camera curves at 60 fps. The same take, lighting and voices drive both.

## Reproduce the film

Use a production preview with Chrome supporting native WebMCP, H.264 and AAC. From the repository in a second PowerShell session, run

```powershell
$env:STUDIO_URL = 'http://127.0.0.1:4173/kinetic-studio/'
$env:STUDIO_OUT = '.preview/aria'
node scripts/aria.mjs --film
node scripts/verify-films.mjs --project .preview/aria/aria-film.kinetic --wav .preview/aria/aria-film.wav --movie .preview/aria/aria.mp4 --size 1920x1080 --fps 60 --strikes .preview/aria/strikes.json
```

[The browser client](../scripts/aria.mjs) sets a 16∶9 viewport and operates the editor's download controls. The verifier uses FFmpeg and ffprobe separately. It checks all 1,440 frames and compares the decoded soundtrack with stereo WAV at 76 distinct impact times, including simultaneous chords. See [validation](validation.md) for measurements and limits.
