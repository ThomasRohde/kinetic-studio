# Sound journeys A–G

These checks cover physical sound, animation, selection, portable recordings and native film export. The browser journeys use the editor's visible controls and the tools registered with Chrome's native WebMCP interface. Each test opens a disposable browser profile. Direct audio blocks go to the test process for measurement. No audio service or system speaker capture is involved.

## Run the journeys

Use the repository's [browser configuration](../playwright.config.ts) and an installed Chrome with WebMCP. In PowerShell from the project root, run

```powershell
npm run build
$env:STUDIO_CHROME = 'chrome'
$env:CHECK_FFMPEG = '1'
npm run test:browser -- marble.spec.mjs kinematic.spec.mjs audio-asset.spec.mjs
```

The optional MP3 case requires FFmpeg with libmp3lame. To skip just that case, leave `CHECK_FFMPEG` unset. Set `STUDIO_URL` to test an existing deployment. Otherwise Playwright serves the built application on loopback. The tests save screenshots, original audio blocks and downloads under the Playwright output directory. The console reports timing, levels and SHA-256 digests.

The measurements below are from local Windows runs in Chrome 159.0.8154.110 with Playwright 1.66.1. Browser audio output was muted. Listening checks used the actual offline WAV files. Hash comparisons are between runs of the same build and browser. Machine load, browser decoders and future changes to the instruments can affect absolute values.

## A · Change the material, keep the strike

[Play all five in sequence](https://thomasrohde.github.io/kinetic-studio/listen/materials.wav) or [compare individual strikes](https://thomasrohde.github.io/kinetic-studio/listen/). The [listening fixture](../tests/sound/listening.test.ts) bakes one Rapier gate experiment. With the ball, camera, contact point, geometry and bake held constant, the only change is the stop's acoustic preset. Each version has a single hit at 1.900 s. The test checks the very same node and recording objects survive each change.

In the two-second excerpts the attack occurs 120 ms in. The brass has a broad, slightly split pitch. The steel strikes higher and more cleanly. The much shorter hardwood has a hollow knock. The glass has a fine chiming tail, and the rubber ends almost immediately with a soft thud. All five gave different RMS readings. Those readings establish a signal difference. The descriptions come from listening to the renders.

To recreate this comparison and the gate and motor examples in PowerShell, run

```powershell
$env:KINETIC_LISTEN = '.test/listen'
npm test -- tests/sound/listening.test.ts
```

The three generated WAV files matched the listening room copies byte for byte in the production check.

## B · Rolling, release and contact

[The fixture](../tests/host/marble.mjs) shortens the existing inclined track and adds a brass resonator below the end. Only the shutter is animated. A 12 g marble moves under gravity, with 720 Rapier steps at 240 Hz. Room reflections are off so an airborne marble can be checked against silence.

1. Run the simulation and inspect the ball's world positions, gate and bar impacts and sustained contact speeds.
2. Reset and rerun. Compare the contact sequence, motion sounds and WAV. Bake, then change only the resonator note from D5 to A5.
3. Undo, remove the target, run again and check for the missing chime. Undo, raise the target by 12 mm and measure the new time of contact.
4. Restore the original bake, save a checkpoint, download the project and [open the file in a clean browser profile](../tests/browser/marble.spec.mjs).

| Observation                   |         Result |
| ----------------------------- | -------------: |
| Marble reaches the gate       |       0.5375 s |
| End of rolling support        |      1.79583 s |
| Brass impact                  |      1.89167 s |
| Free flight                   |       95.83 ms |
| Closing speed at impact       |   1,031.2 mm/s |
| Normal impulse                | 12.865 kg·mm/s |
| Impact with the raised target |      1.87917 s |

The dry waveform had a rolling RMS of 0.00601 in the final 110 ms measurement window on the track. Both channels were silent through the middle of free flight, excluding 5 ms at each end. RMS reached 0.10031 just after impact and fell to 0.00989 in the 340–410 ms tail window. RMS here is relative to full scale. The chime crossed the test threshold one sample after recorded contact, about 21 μs at 48 kHz. This measures timing in the rendered waveform. Device latency is separate.

The gate made a short, distinct click. A second rolling sound stopped before the chime. Retuning raised the chime without changing the saved contact or ball position. Removing the target left the gate audible and the expected chime window silent. Raising it advanced contact by three physics ticks. The preview, rerun, bake, restored bake and independent import produced byte-identical WAVs.

## C · Atlas gear and motor

Open Atlas and use [the kinematic journey](../tests/host/acoustics.mjs) to set a 24-tooth engagement on the sun and a motor on the input shaft driven by that sun. Use `motion_define` to change the existing input track from 120 to 240 degrees per second. Inspect the event times and continuous stream, then request two-second inline WAVs with `sound_render`.

Engagements doubled from 8 to 16 per second. Each event fell on the expected tooth crossing within one output sample. The motor's 165 Hz nominal tone and 240°/s reference gave a clear shift from about 101 Hz to 165 Hz. The test measures energy at both frequencies directly in the returned audio. The higher motor tone and faster teeth were separately audible in the offline excerpts.

An agent playback request before activation returned a permission error. The [muted Chrome test](../tests/browser/kinematic.spec.mjs) clicked **Enable sound**, measured a live stereo signal through the AudioWorklet and compared the playhead with the unwrapped audio clock across a one-second loop. It then sought while playing, paused, muted, checked that the live mix buffer was released and sought again. The event list and fast WAV stayed identical.

Two clocks matter on a slow GPU. We compare every observed pose with the audio position sampled for that frame, allowing less than one 48 kHz sample of error. The age of that frame at inspection is a separate measurement. Chrome reported a median 12 ms across four loops, and Chromium with software rendering reported 163 ms across six. Both showed zero sample offset at the observed poses. In a separate stress run we delayed animation callbacks by 530 ms. Frame age rose to 241 ms while the pose still matched the sampled clock. The regression test also holds video callbacks during playback and verifies that changing speed or pausing uses the sound already reached between frames.

## D · Tune a selection

![Five selected brass bars tuned in order](images/bars-tuned.png)

The [selection journey](../tests/host/acoustics.mjs) builds five pitched bars, two dampers and a frame with its own acoustic material. The human step is reproduced with visible outliner clicks and Shift-clicks in low-to-high order. The agent reads the selection and sends a single `sound_apply` with that selection revision and no explicit target IDs.

> Tune these selected bars to a C major pentatonic scale, make them sound like polished brass and give the lower notes slightly longer decay.

The test first removes a bar from the selection and then restores it. Both attempts to use the old selection revision fail. It reads a fresh selection, applies the change, compares the independent frame source, geometry, camera and timeline, then checks the rendered pitches. Undo restores the original audio and redo restores the tuned audio byte for byte.

| Bar | Note | Frequency | Decay setting |
| --- | ---- | --------: | ------------: |
| 1   | C4   | 261.63 Hz |       1.750 s |
| 2   | D4   | 293.66 Hz |       1.601 s |
| 3   | E4   | 329.63 Hz |       1.452 s |
| 4   | G4   | 392.00 Hz |       1.304 s |
| 5   | A4   | 440.00 Hz |       1.155 s |

The original wooden notes sounded short and dry. The brass row was brighter, with clearer pitched tails. The five timed triggers stayed in the same positions throughout the edits.

## E · Portable recording

![A recording in the inspector with its trim and waveform](images/recording.png)

The [recording journey](../tests/browser/audio-asset.spec.mjs) uses a generated half-second, 48 kHz stereo WAV. The [transfer adapter](../scripts/transfer-audio.mjs) first cancels a partial transfer and then sends both chunks successfully. Inline import and the file picker reuse the same recording. The editor displays its waveform and prevents deletion while a source uses it.

With the recording attached, an agent received numerical levels, but requesting inline audio returned a permission error. The test checked **Allow sample previews** in the visible Sound panel and received a WAV matching the editor's download. The permission stayed off in the fresh profile.

The recording is attached to a 30° interval trigger on a part turning at 120°/s. The clip covers 3–220 ms with gain −5 dB, playback rate 1.15× and pitch +2 semitones. The test saves a local checkpoint, downloads a [portable project](assets.md), compares the original encoded bytes, opens a clean browser profile, imports the project and reloads it from local storage.

The two-second render had seven attacks inside the timeline, each within 1 ms of the quarter-second grid. The measured first note was within 2 Hz of the requested rate and transposition. The two profiles produced identical stereo PCM16 WAVs. Replacing the 740 Hz source with a 1,110 Hz tone under the same ID changed the measured pitch and digest.

Separate cases check that unused image cleanup leaves dropped recordings intact and that a real variable-rate MP3 retains its channel count, rate and duration. The MP3 fixture is generated locally by FFmpeg. Production decoding uses the browser.

## F · Export two synchronized films

Use the [Cascade](cascade.md#reproduce-the-film) and [Aria](aria.md#reproduce-the-film) scripts with a production preview. They start empty, send the project commands through Chrome WebMCP, bake the take, add camera tracks and drive the editor's download sheet. Import each film project in a fresh profile and export WAV to reproduce the mix. In the release run these files matched the original stereo WAVs byte for byte.

Both 1080p60 movies were watched at representative frames and listened to in full. The [independent decoder checks](https://github.com/ThomasRohde/kinetic-studio/blob/v2.1.0/docs/validation.md#synchronization) include all ten gate arrivals and all 76 distinct pitched contact times in Aria. The [browser export test](../tests/browser/sound-export.spec.mjs) also requests silent video, decodes it and requires the absence of an audio track.

## G · Build an instrument through the public tools

The [Pavane walkthrough](xylophone.md) starts with a blank tab. The [agent journey](../tests/host/xylophone.mjs) creates five bars, a walnut base, ten marbles, release shutters and a camera shot. It checks the Rapier contacts, accepts the take and uses the public export flow. [Watch the 6.6 s result](https://github.com/ThomasRohde/kinetic-studio/releases/download/v2.1.0/xylophone.mp4) or [open the project](https://github.com/ThomasRohde/kinetic-studio/releases/download/v2.1.0/xylophone.kinetic). Reimporting it reproduced all ten sound events and the complete 48 kHz WAV.
