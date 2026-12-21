# Designing and checking a production soundtrack

## Give a moving part a surface

1. Select the moving part and open **Sound mixer**. Assign sound if needed. Under **Motion & triggers** add **Friction**.
2. Choose **Surface** and press **Audition surface** to hear three seconds of test strokes. This activates listening and works even on a stationary object. The test isolates that surface. Normal playback follows the machine, including the selected drive, gain and any recording layer.
3. Set **Driven by**, **Track** and the axis that actually moves. A sliding carriage might use position X, a cable sheave rotation Z. **Relative to** defaults to a fixed support. Choose a second moving object only when its matching local channel uses comparable axes and units. Equal travel in the same direction cancels out.
4. Set the reference speed in mm/s or degrees/s. It defaults to 300 or 360 respectively. Set **Pressure** from 0 to 4, with 1 the normal load and 0 silent. Adjust the voice roughness for more or less grain. Direction can restrict the sound to increasing or decreasing values.
5. Play the actual stroke. A source with no relative movement stays silent. Contact here is authored through the drive, load and direction. For collision-derived support and slip use [physical sound](physics-sound.md). A recording on Replace takes precedence during playback. Layer it to hear both voices.

The [fixture](../scripts/production/friction.mjs) plays eight matching gestures, three seconds each. It moves one shoe at a time through a short pull, pause, fast sweep and return under load. The [synthesizer](../src/sound/friction.ts) advances a seeded texture as travel accumulates. Speed sets release density and spectral tilt. Load changes the excitation and shifts the narrow deformation bands. Starts, stops and reversals excite short changes of texture. The constants were tuned by listening and do not represent measured properties of a particular specimen.

| Start | Surface | Listen for |
| --- | --- | --- |
| 0 s | Fabric | Soft brushed rush with a loose weave |
| 3 s | Nylon | Bright fine chatter and crinkly edges |
| 6 s | Leather | Low creak with a rough, slower release |
| 9 s | Rubber | A narrow squeal bending with the stroke |
| 12 s | Sliding metal | Bright, sustained rasp |
| 15 s | Cable | Repeating ridges as wound strands pass the guide |
| 18 s | Scrape | Irregular sharp burrs against a coarse bed |
| 21 s | Belt | Low periodic ribs with less high-frequency bite |

A friction binding requires project version 4. Older sound bindings retain their behavior. For an agent, attach this example binding to the moving shoe using `sound_apply`. Replace `rail` with an existing support ID.

```json
{
  "kind": "friction",
  "material": "nylon",
  "property": "position",
  "axis": "x",
  "otherId": "rail",
  "pressure": 0.85,
  "reference": 220
}
```

## Preflight and delivery

Use `sound_inspect` with `detail` set to `workload`. Optional `time` and `duration` select a range. The result includes active sources, potential continuous voices and voice-seconds, trigger bindings, estimated motion samples, working bytes, output frames, warnings and blockers. `wavBytes` covers both sample rates and bit depths. `estimatedBytes` defaults to stereo 48 kHz 16-bit. WAV size is exactly 44 header bytes plus the rounded frame count times four or six bytes.

An active source may be motionless. A sustained sample layer can double a voice. Hits, contact intervals, layered transients and their overlapping tails depend on the evaluated score. The motion estimate uses 120 samples/s plus the endpoint. Key times can add samples. Prefix work counts toward rendering even for a short late extract. Working memory is an estimate for sound synthesis only. Browser file storage, project geometry, document copies and the live monitor have their own costs.

Use `sound_render` with the current project ID and revision to measure a mix without enabling speakers. The measurement returns level, energy bins, the number of sources with a signal in `activeChannels` and peaks for the ten loudest. Source levels are measured before the master gain. `compressedFrames` counts stereo sample frames over the linked knee of 0.56. The older `compressed` field counts pre-limiter peaks over full scale. `limited` denotes a voice limit, separate from signal compression. Measurement has a 90-second host budget. Use a WAV export job for long work. The monitor still holds at most 120 seconds of stereo audio. Live audition, an inline snippet and a file render are separate operations.

## Why the longer mixes work

The 2.2 renderer accumulated dry mono arrays at 48 kHz. A continuous voice counted its complete span, including time spent waiting for its drive. The 480 voice-second ceiling was independent of how quiet a source was. With seven continuous voices, 68 seconds fitted at 476 voice-seconds. At 69 seconds the seventh voice was omitted by the old generator and the export guard rejected the incomplete mix. Eleven voices at 78 seconds left five out. The original six used 468 voice-seconds and fitted.

The [planner](../src/sound/events.ts) now stores continuous source controls in packed curves and shares one time schedule. It evaluates relevant parents, drivers and constrained motion with the scene evaluator. A winch retains unwrapped turns. Other solved rotations integrate short quaternion steps. A failed mechanical pose rejects the affected take. Source position follows the world transform while speed reads the local drive. Camera tracks and shots inform the listener at 40 Hz, with stereo ramps to soften level changes.

The [mixer](../src/sound/mix.ts) opens voices when the sample cursor reaches their first cue. Motor phase, filter history, sample position, random state, SDT surface blocks and panning ramps live across output requests. A finite SDT strike measures its own peak and holds its ringing tail until that voice ends. The room uses a circular delay for each reflection. Stable summation order preserves the prior sound. No time-based dry quota is applied. A production render that exceeds 40 simultaneous voices stops with a time and guidance. See [the full limits](sound.md#bounds-and-trade-offs).

A [worker](../src/sound/worker.ts) transfers at most a quarter second of 48 kHz stereo per request. A slow movie encoder simply delays the next request. WAV packs successive blocks into Blob parts. Selecting 44.1 kHz carries 24-tap filter history through each handoff. A range uses the prefix from zero to preserve earlier state and fades the end of the requested pass. [Movie export](audio-export.md) uses the same absolute sample clock and interleaves audio and video before finalization.

## Repeat the engineering checks

Run from the repository root with FFmpeg on PATH. The first command builds the listening fixture and measures two render passes. The second also exercises an independently supplied local copy of the exact production reference. The reference directory must contain `kinetic/leviathan.kinetic.json` and `kinetic/webmcp-batches.json`. The script checks their SHA-256 digests before and after the test. The original files stay untouched.

```powershell
node scripts/production/audio.mjs --out .test/friction
node scripts/production/audio.mjs --reference .test/p23/reference --out .test/p23/audio/measure
```

Open `friction-bench.kinetic.json` in Studio or play its WAV. The [audit](../scripts/production/audio.mjs) writes generated project copies, WAVs and `audio.json` to the output directory. It records per-channel peaks, raw and post-limiter peaks, adjacent sample steps, hashes, loudness, timings and source counts. The [unit checks](../tests/sound/production.test.ts) exercise block boundaries, crops, overlapping voices, resampling, memory fallback and timestamps. The [browser checks](../tests/browser/sound-production.spec.mjs) exercise manual binding, undo, audition and measurement past the monitor limit.

### Measured results

The six-source take uses revision 44 of BWE-09. The eleven-source copy restores the missing five sound commands from revision 33 while retaining all final levels, camera keys and geometry. The quiet rolling carriage still contributes a channel peak of 0.007. The sixteen-source copy doubles the duration and key times, adds the two remaining fan drives, two cable sheaves and a belt. Its lower pitch and level follow the half-speed mechanism.

| Take | Seconds | Voice-seconds | Peak | RMS | Integrated LUFS | True peak dBTP | L/R dB | Knee frames |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Six | 78 | 468 | 0.52940 | 0.10392 | −18.76 | −5.45 | −0.32 | 0 |
| Eleven | 78 | 858 | 0.56958 | 0.10699 | −18.33 | −4.86 | −0.28 | 1 |
| Sixteen | 156 | 2,496 | 0.41836 | 0.07759 | −22.47 | −7.54 | −0.25 | 0 |
| Friction bench | 24 | 192 | 0.41354 | 0.01533 | −31.79 | −7.51 | −0.04 | 0 |

Peak and joint RMS are linear samples. L/R is the left-to-right RMS ratio in dB. FFmpeg loudnorm measured the exported 48 kHz stereo 16-bit WAV. No voice was omitted and no take reached full scale. Every source had nonzero pre-master energy. With 12,000 and 8,191 samples per request the complete float channels hashed identically in every take. Changing the block size changes seam locations. Matching all samples tests continuity more directly than thresholding individual steps in a textured signal.

On a Core Ultra 9 185H with Node 25.9.0, mixing and writing the three machine WAVs took about 4.0, 6.4 and 19.1 seconds respectively, excluding score preparation and FFmpeg. These are local observations. The anchor for the final six-source project is the WAV generated from that same revision on the 2.2 engine. Its SHA-256 stayed `1f91583cd2789dbb71996dc67ca515014ef64c3feeb6bd5f59cc0d9475c45bbe`. Earlier presentation renders can use a different camera or mastering pass. The Kestrel, Aria and Cascade comparison WAVs likewise retained their pre-change hashes. Listening checks covered all eight strokes, the fan onset, dense midsections, the long tail and representative examples. Kestrel retains the motor-only performance.

### Browser and film cross-checks

As a separate engineering check, the browser worker rendered the same WAVs using compiled geometry. The three machine files matched the offline audit byte for byte. H.264/AAC timing sweeps covered the full soundtrack at a low picture rate to isolate sound transport. The six-source sweep used 1280 × 720 at 1 fps. The other two used 960 × 540 at 2 fps. A 1920 × 1080 at 24 fps excerpt covered the opening cut from 9.5 to 12 seconds. The fan starts just after the cut at 10 seconds, with the WAV first exceeding four 16-bit counts at 10.00094 s. The full friction bench used 960 × 540 at 24 fps.

The [film verifier](audio-export.md#checking-a-finished-film) with `--driven` correlated decoded stereo AAC against its WAV every 100 ms while drives exceeded the movement threshold. All tested windows returned zero lag and zero channel skew. AAC tail padding is outside the picture duration.

| Sweep | Tested instants | Minimum correlation | Tail samples per channel |
| --- | ---: | ---: | ---: |
| Six | 670 | 0.9962 | 768 |
| Eleven | 670 | 0.9950 | 768 |
| Sixteen | 1,335 | 0.9923 | 512 |
| Friction bench | 192 | 0.9923 | 0 |

These sweeps test synchronization and source retention. Full-rate picture quality and delivery require separate checks on the final production export.
