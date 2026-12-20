# Pavane · Five-bar xylophone

[Watch the performance](https://github.com/ThomasRohde/kinetic-studio/releases/download/v2.1.0/xylophone.mp4) · [Download the editable project](https://github.com/ThomasRohde/kinetic-studio/releases/download/v2.1.0/xylophone.kinetic)

Journey G starts with an empty Kinetic Studio project and this request to an agent with access to the page's public WebMCP tools.

> Build a small mechanical xylophone with five tuned metal bars. Drop marbles onto the bars in a sequence that plays a melody. Use physical impacts to trigger the notes. Give it a walnut base, add a composed camera shot and export a short movie with sound.

Two banks of enamel marbles play a pair of five-note phrases. Follow the colour of the first ball, from the red marker on the crown to the longest bar and down to the felt tray. The last note returns to the same bar. The camera moves through a 33° arc and rises slightly to reveal the tray.

## Reproduce the performance

Install the project's dependencies with `npm ci`. Start Studio with `npm run dev -- --port 5189`. In another terminal, run the [browser journey](../scripts/xylophone.mjs) from the repository root.

```sh
node scripts/xylophone.mjs --frames
```

Use an installed Chrome that supports WebMCP and H.264/AAC encoding. Playwright launches a clean browser with WebMCP enabled. The script opens `http://127.0.0.1:5189/kinetic-studio/?new=1`. Set `STUDIO_URL` to another Studio base URL ending in a slash, `STUDIO_CHROME` to another installed Playwright browser channel or `STUDIO_OUT` to a different output directory as needed.

Find the editable `xylophone.kinetic`, stereo `xylophone.wav`, still `xylophone.png` and movie `xylophone.mp4` in `.preview/sound/`. The script also saves the event list and an editor screenshot. Use **File and projects → Import project file** to open the instrument in Studio. Enable sound and play from the beginning.

- `--frames` saves six additional views sampled through `scene_capture`.
- `--draft` renders a smaller still and skips the movie.
- `--verify` independently reads the finished MP4 and WAV using FFprobe and FFmpeg on PATH. It checks the tracks, timing and waveform alignment at every strike. Use it with a full render. The studio creates the media in the browser without these tools.

## How the agent builds it

The [recipe](../tests/host/xylophone.mjs) uses JSON commands and a host's `callTool` function. It starts by checking that `scene_inspect` reports zero nodes. Every mutation includes the current project ID and revision.

1. Five `scene_apply` transactions build the case and tray, the columns and side gears, the bars, the loaded shutters and the camera move. Repeated parts share geometry. `material_apply` places one walnut texture on the soundboard, crown and front rail.
2. The five 34 mm wide brass bars are fixed, tilted 10° and graduated from 118 to 78 mm long. Each `sound` command sets a brass preset, pitch, decay and a 210 mm/s impact threshold. The marbles are dynamic spheres with a radius of 8.5 mm and mass of 16 g. The simulation uses deliberately slow gravity of 2,160 mm/s² so the falls are visible.
3. Position keys withdraw each shutter over 75 ms. The upper shutters open 60 ms earlier relative to their beats to allow for the longer fall. The wheels and camera have authored motion too. The marbles have no motion tracks. Only [recorded physical contacts](physics-sound.md) trigger the tuned voices.
4. `simulation_control` runs 1,584 steps at 240 Hz and bakes that preview. The recipe checks each ball's final position with `scene_inspect`, matches the ten `sound_inspect` events to the marble and bar IDs, and checks the actual frequencies, impulses and timing. `sound_render` measures the mix with playback off.
5. `project_export` opens the visible export dialog for each file. The browser runner chooses **MP4** and **Include sound**, clicks **Download** and saves the direct downloads. It reopens the project through the file picker in a second clean browser context and compares the events and texture usage.

## Check the result

The two phrases in a local Chrome run gave these impact times in seconds. The second bank hit a little harder after falling an extra 31 mm.

| Bank  | Notes               | Impact times                      |
| ----- | ------------------- | --------------------------------- |
| Lower | D5, E5, F♯5, B5, A5 | 0.558, 1.200, 1.521, 1.838, 2.479 |
| Upper | E5, A5, B5, F♯5, D5 | 3.117, 3.758, 4.079, 4.396, 5.038 |

The 6.6 s movie contained 198 frames at 1280 × 720 and 30 fps. Its 48 kHz stereo AAC track had 13.3 ms of encoder padding at the end. Comparing 50 ms around each attack with the separate WAV gave a best match at zero offset for all ten strikes, with normalized correlation above 0.99995.

To try a variation, select a bar and change its note. The same impacts now play a different melody. To change the rhythm, move a shutter's keys and run and bake the simulation again.
