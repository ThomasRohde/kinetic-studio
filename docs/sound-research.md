# Choosing the sound engine

[Open the listening room](https://thomasrohde.github.io/kinetic-studio/listen/) · [Five finishes on the same recorded hit](https://thomasrohde.github.io/kinetic-studio/listen/materials.wav)

**Decision.** Use Sound Design Toolkit (SDT) for impact, resonance, rolling and scraping. Use a TypeScript motor, motion planner, sample player and stereo mix. Schedule one finished stereo buffer with Web Audio. Keep synthesis on a worker and measure the output in a small AudioWorklet. The [production design](sound.md) uses the same rendering code for interactive playback, WAV, MP4 and WebM.

## What we listened to

The starting point was the [2.0 Cascade film](https://github.com/ThomasRohde/kinetic-studio/releases/tag/v2.0.0). The [earlier script](../scripts/cascade-sound.mjs) inferred contacts from position and speed and mixed damped oscillators with filtered noise. Its clear, pitched releases made it easy to follow the machine. The rolling bed was quite constant. Clacks and high-frequency noise could obscure the quieter mechanism.

Before choosing an engine we built and auditioned five 16 s stereo studies. All used 48 kHz, the same cue order, common material roles and a common score derived from the first four seconds of the 2.0 machine. The actual implementations differ, particularly in how they excite the resonators. Gain was matched using an EBU R128 measurement and constant gain toward −22 LUFS integrated, with a −1 dB true-peak ceiling. Faust landed near −22.7 LUFS. The [player](https://thomasrohde.github.io/kinetic-studio/listen/) can repeat the same cue on another engine.

| Time | Input |
| --- | --- |
| 0.10, 1.65, 2.75 s | Steel on brass, a wooden strike, then glass |
| 4.10–6.10 s | Increasing and decreasing support speed |
| 6.35–7.90 s | Alternating tooth or escapement clicks |
| 8.15–10.50 s | Run-up and coast-down of a small motor |
| 10.75 s | D5 tuned bar |
| 12–16 s | Cascade. Three observed gate arrivals at 0.2583, 1.5083 and 2.7583 s relative to this excerpt, mean rolling speeds sampled at 60 Hz and 9.6 tooth engagements/s. These position-based estimates are for the comparison only. |

## What changed the decision

| Study | Listening observations | Measured prototype cost on Windows |
| --- | --- | --- |
| [SDT](https://thomasrohde.github.io/kinetic-studio/listen/sdt.wav) | The hard attack and inharmonic decay sounded connected. Wood and glass were easy to separate. The first rolling bed was too loud. The DC motor sounded more like a power tool than a small movement. | 34,602 B WASM, 17,554 B gzip, 192 KiB linear memory. Two complete Node runs took 0.57 and 0.64 s. Single-voice medians per second were 3.28 ms for impacts, 6.81 for roll and 28.53 for the motor. |
| [Faust](https://thomasrohde.github.io/kinetic-studio/listen/faust.wav) | Very clean accelerating whirr, short hollow knocks, bright glass and a legible tuned bar. Less contrast between the metallic contacts. Broadening the contact noise reduced the keyboard-like quality. | Three precompiled modules, 33,305 B total, 12,013 B gzip. Eight instances reserved 1 MiB. Warm Node median 102 ms. Chrome offline worklet 292 ms, sample-identical to the direct browser implementation. |
| [Web Audio](https://thomasrohde.github.io/kinetic-studio/listen/native.wav) | Easy to control pitch and placement. Thin, orderly attacks and a hissier roll than SDT. | Chrome OfflineAudioContext, 796 scheduled nodes, about 716 ms. No extra library. |
| [Tone.js](https://thomasrohde.github.io/kinetic-studio/listen/tone.wav) | The same basic oscillator and noise design as Web Audio, with little perceptual change. Convenient musical abstractions did little for contact behavior. | Same 796-node study, about 5.78 s in Chrome. Full test bundle 345,500 B or 79,843 B gzip before tree shaking. |
| [Custom](https://thomasrohde.github.io/kinetic-studio/listen/custom.wav) | Close to the older Cascade sound. Pitched attacks cut through well. The impacts and surface texture felt more electronic, especially in repetition. | Seeded typed-array synthesis in Node, about 300–306 ms. No DSP binary. |

These are elapsed prototype timings from different execution paths, including different graph setup costs. They do not rank audio-thread safety. Each complete float stereo mix alone uses 6,144,000 bytes. Faust also sustained 48 impact instances at about 0.31 ms per 128-frame block at the 95th percentile in a Node stress run. The [production measurements](sound-performance.md) cover whole scenes, activation, worker lifetime and browser playback.

## Integration and distribution

- The [SDT documentation](https://skat-vg.github.io/SDT/) and [pinned C sources](https://github.com/SkAT-VG/SDT/tree/0509de418e7bebc8b37866b3b4458e0acc8cf1f4) cover coupled impact, resonators, rolling on a height profile, scraping, friction and motor models. We found no maintained browser target for this use in the [upstream build](https://github.com/SkAT-VG/SDT/blob/0509de418e7bebc8b37866b3b4458e0acc8cf1f4/Makefile). Zig's WASI target produced a self-contained module. The coupled friction solver's breakaway behavior was unnecessary for this model of measured slip. Production uses scraping excitation with a filtered slip component. Global sample-rate and generator state stay in an isolated instance. Dropping the DC motor reduced the 2.1 module to 32,353 B, 16,644 B gzip. See the [adapter notes](sdt.md) for the updated 2.2 binary. GPL-3.0-or-later distribution includes corresponding source, the build recipe and runtime notices.
- [FaustWasm](https://github.com/grame-cncm/faustwasm) 0.25.1 and Faust 2.95.5 compiled three local definitions using [modal and physical models](https://faustlibraries.grame.fr/libs/physmodels/), [noise](https://faustlibraries.grame.fr/libs/noises/) and filters. The test used trusted precompiled DSP, a six-slot strike allocator, a rolling model and a motor. It left the roughly 7 MB compiler outside the browser. The generated ABI, field layouts and per-symbol licence metadata add maintenance. The wrapper has [LGPL terms](https://github.com/grame-cncm/faustwasm/blob/master/COPYING.txt). Some library functions carry a Faust compilation exception, others have separate terms. The application ships no Faust code, compiler, DSP definitions or runtime. [Mesh2Faust](https://github.com/grame-cncm/faust/blob/master-dev/tools/physicalModeling/mesh2faust/README.md) uses a native Vega FEM workflow for volumetric meshes. Generating new modal tables on every arbitrary Sculta edit is outside this browser release.
- [Tone.js](https://tonejs.github.io/) 15.1.22 is MIT-licensed. Its transport, sampler, automations and effects are useful for musical sequencing. Studio already owns the clock, interpolation, event budget and seed. It ships no Tone.js. Native [Web Audio](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API) supplies sample playback and device routing. The [worklet](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorklet) meters one stereo bus. The authored room and camera response are computed offline so file output remains independent of the device.
- The studies are original synthesized recordings. The site distributes the rendered WAVs for listening. Only the production engine and its [documented dependencies](provenance.md) are needed to build or play a project.

## Production listening pass

The [material test](../tests/sound/listening.test.ts) plays the same Rapier stop event at 1.9 s with five presets and identical geometry, camera and bake. Each two-second slot starts 120 ms before the contact. Brass has a warmer double ring than steel. Hardwood settles quickly, glass has a fine high tail and rubber gives a low thump. Try [rolling and a D5 stop](https://thomasrohde.github.io/kinetic-studio/listen/gate.wav) and [the accelerating drive](https://thomasrohde.github.io/kinetic-studio/listen/motor.wav).

We listened to the original and the native Cascade mixes, isolated the wheel and gate, shortened incidental hits and kept longer resonances for the gate contacts. In Aria, a common concert voice, longer low decays and quiet felt returns keep the upper phrase clear. We auditioned the full decoded stereo films, including the final chord and the end of the rolling sequence. [Signal checks](validation.md) complement listening with independent decoding, peak tests and alignment to recorded contact ticks.
