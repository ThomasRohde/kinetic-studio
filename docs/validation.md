# Validation record · Kinetic Studio 2.1

[Launch Aria](https://thomasrohde.github.io/kinetic-studio/?example=aria) · [Hear the comparison](https://thomasrohde.github.io/kinetic-studio/listen/) · [Repeat the journeys](sound-journeys.md) · [Release and public checks](https://github.com/ThomasRohde/kinetic-studio/releases/tag/v2.1.0)

This report covers the Windows production build and direct tests in four browser environments. GitHub Actions runs an independent Linux build, test and source packaging job before Pages can publish. The [deployment's license page](https://thomasrohde.github.io/kinetic-studio/licenses.html) identifies the actual commit and links its ten source archives and SHA-256 manifest. The [release](https://github.com/ThomasRohde/kinetic-studio/releases/tag/v2.1.0) records the deployment checks separately.

## Starting point and automated checks

The starting tree, remote main, v2.0.0 tag and published revision agreed at [d1695df](https://github.com/ThomasRohde/kinetic-studio/commit/d1695dfc9fb945410956d423f70fb07f20b7047f). Type checking and the original 158 unit tests passed. We opened Cascade and listened to the [old mix](https://github.com/ThomasRohde/kinetic-studio/releases/download/v2.0.0/cascade.mp4) before changing it. The [previous validation record](https://github.com/ThomasRohde/kinetic-studio/blob/v2.0.0/docs/validation.md) preserves the earlier selection, texture, host and scale evidence.

- **Build and contracts.** Strict TypeScript and the Vite production build passed. Vitest passed 210 tests in 33 files with Node 25.9.0. These include real Sculta and Rapier, acoustic recording, the WASM adapter, command history, asset budgets, action cancellation, material controls, editing races and transport. A mock WebMCP registration test establishes adapter behavior only.
- **Real browser.** The installed Chrome 159.0.8154.110 production run passed all 33 Playwright cases with independent FFmpeg checks enabled. These include legacy geometry, image transfer, visual rendering, GLB and silent video, native browser tools, the new audio journeys and operation with site tools disabled. The [test matrix](development.md#test-matrix) gives reproduction commands and clean-profile settings.
- **DSP.** The Zig 0.14.1 [rebuild](sdt.md) matched the checked-in 32,353-byte WASM in a byte comparison. The module checks cover impulses, rolling, sliding, pressure response, silent rest, seeded replay and repeated allocation. Rebuilding the three [listening fixtures](../tests/sound/listening.test.ts) matched the published source WAVs byte for byte.
- **Review.** An independent implementation review reproduced issues around rapid edits, slow initial preparation, late render windows, idle drives, short key intervals, quaternion rotations, loop boundaries and sample envelopes. The [transport regressions](../tests/sound/transport.test.ts) exercise the corrected behavior. [Authoring regressions](../tests/sound/authoring.test.ts) include stale selection, shared settings, invalid input and recording permissions. A separate listening pass and a visual review at laptop and desktop sizes informed the final balance and controls.

## Acceptance journeys

The [seven journeys](sound-journeys.md) document the commands, controls and observed results. Highlights include a 95.83 ms gap in support before a tuned strike, a silent middle of free flight, a missing note when the target is removed, speed-dependent gear crossings and byte-identical WAVs after clean-profile import. The [Aria tests](../tests/sound/aria.test.ts) remove a bar, disable a lift and retune a voice separately to isolate the cause of the notes.

![Select a physical impact on a 1366 × 768 screen](images/aria-contact.png)

## Host evidence

| Environment | What actually ran | What reached the listener |
| --- | --- | --- |
| ChatGPT desktop in-app browser | Discovered all 18 host-suffixed tool names on the editor tab. Aria returned 31 sources and 353 events. Manually selected D5 and E5, sent a selection-stamped pentatonic brass edit and undid it as the agent. Pitch changed from 587.33 and 659.26 Hz to 523.25 and 587.33 Hz. The recorded contact ticks stayed at 194 and 230. | A JSON result contained separate text and WAV audio blocks. We passed the binary block to the host's audio output and listened to the opening (74,400 stereo frames) and a second 0.85 s excerpt. An unauthorized play request failed. The visible sound control enabled a running AudioContext and worklet. WAV and video review dialogs were opened and canceled. |
| Installed Ternlet 1.23.0 | The [unattended journey](../tests/host/monitor.mjs) discovered 18 tools through the native stdio bridge and used real reads to check the editor. Clicking Aria’s sound lane and editing G4 to F4 changed 391.995 Hz to 349.228 Hz at the same tick 374 (3.11667 s). WebView2 ran the worklet. A fresh profile required native review for external edits. No review was accepted on the user's behalf. | The editor downloaded an editable project, 48 kHz stereo WAV and 24 s MP4. Independent decoding found 720 frames at 30 fps and zero measured AAC delay at all 76 pitched instants. We listened to the exported movie. Direct inline audio delivery and native writes remain unconfirmed for 1.23.0. |
| Earlier run with installed Ternlet 1.22.1 | Ran the native stdio bridge against an isolated profile. All four journeys passed. Discovery, native image blocks, 41-node build, rollback, save/reopen, animated GLB, selection protection, 55-chunk walnut transfer and gate repair worked. The [sound journey](../tests/host/sound.mjs) authored a D4 pentatonic group and found the F♯4 stop at 1.900 s and 490.9 mm/s. Authorization, worklet monitoring, bake, mute and both export dialogs were checked. | The bridge delivered **one text item** containing serialized audio. A local adapter decoded it outside the conversation. We listened to the extracted 172,844-byte, 0.9 s stereo WAV. The live meter was nonzero and the offline peak was 0.3465. The host supplied no direct audio block. |
| Chrome native WebMCP | Real browser tool inventory, physical run, manual selection, stale stamp, retuning, motion changes and recording imports. The input-speed change doubled tooth contacts from 8 to 16 per second. The motor shifted from 100.65 to 165 Hz. A four-loop check measured a median 12 ms frame age and zero sample offset between pose and sampled audio time. A [delayed-frame test](../tests/browser/kinematic.spec.mjs) checks pause and speed changes between frames. | Received audio blocks programmatically, decoded stereo samples and listened separately. Confirmed worklet readings and actual WAV, MP4 and WebM downloads. Importing the film projects in new profiles reproduced all three original WAVs byte for byte. |
| Ordinary browser | Launched Chrome with WebMCP disabled. Used visible controls to assign and share an Atlas voice, find its event, loop, save and reopen. A separate compatibility test removed AudioWorklet support and observed analyser readings. | The browser output was muted for automation. Monitoring and offline exports were tested independently. These cases do not assert direct agent audio transport. |

All host checks used Studio's own public commands or human-facing controls. The installed Ternlet application and ordinary user profiles were left unchanged. No OS audio settings were adjusted. Meter readings establish signal activity. We used the actual offline WAV or decoded movie for listening. Chrome produced the three release films. The separate Ternlet movie tests the editor in a smaller window. FFprobe and FFmpeg independently checked these files.

## Synchronization

The editor generated both complete films. [FFmpeg and ffprobe](audio-export.md#checking-a-finished-film) were used afterwards. Each film had one H.264 video stream at 1920 × 1080 and 60 fps, and one 48 kHz stereo AAC stream. All physical contact times below come from the baked project. Frame numbers are zero-based, rounded up to the first at or after the tick.

| Check | [Aria](https://thomasrohde.github.io/kinetic-studio/examples/aria.mp4) | [Cascade](https://thomasrohde.github.io/kinetic-studio/examples/cascade.mp4) |
| --- | ---: | ---: |
| Physical take | 2,880 steps at 120 Hz | 3,600 steps at 240 Hz |
| Frames / video duration | 1,440 / 24 s | 900 / 15 s |
| Pitched contacts / distinct onsets | 86 / 76 | 10 / 10 |
| Start | 0.716667 s · frame 43 | 0.262500 s · frame 16 |
| Middle | 12.116667 s · frame 727 | 7.758333 s · frame 466 |
| End | 21.275000 s · frame 1,277 | 14.008333 s · frame 841 |
| Largest WAV attack edge offset from a tick | 3 samples | 3 samples |
| Largest AAC lag from WAV / interchannel skew | 0 / 0 samples | 0 / 0 samples |
| Minimum per-channel correlation | 0.999434 | 0.999448 |
| WAV peak / decoded sample peak | 0.857727 / 0.866845 | 0.345947 / 0.341053 |
| Full-scale samples | 0 | 0 |
| Extra decoded audio at end | 0 | 896 samples · 18.67 ms |

The largest attack edge offset was 62.5 µs. Simultaneous notes share an attack in the waveform. The project tests check their identities individually. We inspected frames at the contacts and listened to the complete decoded soundtracks, including the final chord and the end of the rolling sequence. Cascade's extra AAC samples follow the performance. No onset drift was detected. These are digital timeline measurements, independent of hardware latency or a player's buffering.

The [five-bar agent film](xylophone.md) adds a separate 30 fps test. The browser suite also verifies a 17 fps movie with an attack at sample zero, codec fallback, unsupported audio, cancellation, explicit silence and a fractional last frame. See [export measurements and the FFmpeg Opus diagnostic](audio-export.md#checking-a-finished-film).

## Scope and limitations

See [measured performance](sound-performance.md), [recording limits](physics-sound.md) and [audio bounds](sound.md#bounds-and-trade-offs). Sound is physically informed. Collider proxies, simplified spatialization and geometry heuristics do not predict the response of a fabricated part. The monitor prepares a bounded take, with occasional startup hitches on heavy scenes. Speaker output needs a user gesture. Changing speed changes pitch. Old recordings need a fresh run for physical sound, and different solver builds can change the motion. WebCodecs availability depends on the device. Silent export and stereo WAV remain independent options.
