# How Studio makes sound

[Listen to a machine](https://thomasrohde.github.io/kinetic-studio/?example=aria) · [Design a voice](acoustics.md) · [Listen to the comparison](https://thomasrohde.github.io/kinetic-studio/listen/) · [Engine study](sound-research.md)

A machine has one timeline. The renderer can move a gear to a time without advancing from zero. A ringing bar has a memory of earlier impacts. Studio resolves that difference by preparing a bounded stereo take away from the render thread. A seek moves the playback cursor within that take. A new export constructs its own take from the project's accepted data. Neither depends on frame delivery or the operating system's speaker mix.

## From edit to output

1. **Document**. [Sound commands](../src/sound/schema.ts) participate in validation, undo, redo, multi-selection and autosave. The only persisted audio inputs are settings, optional original media and [physical observations](physics-sound.md). A source targets a node ID. A local override wins over its shared voice. Source IDs remain independent of visual instancing.
2. **Evidence**. The Rapier worker records contact samples from the solver. The [event planner](../src/sound/events.ts) runs separately on a sound worker. It coalesces multiple contacts at a seam for the same pair and tick. A single event can excite both objects. Pair debounce is 38 ms. Each object has a closing-speed threshold, 74 mm/s by default. Relative impact energy uses impulse times approach speed, with a square root and a velocity-sensitivity exponent. Rolling and sliding continue only on supported motion above 9 and 14 mm/s respectively. The planner records speed, slip, location and load over contiguous support intervals.
3. **Motion**. The planner gathers the required animation parents and driver dependencies, samples motion at 120 Hz and includes authored key times, return counterparts and hold boundaries to catch short reversals. The planner uses the same vector, scalar override and easing evaluator as the viewport. It interpolates phase crossings within each interval. Authored angles retain turn count. Baked rotations integrate the shortest quaternion increments projected on the chosen parent axis at solver ticks. Crossings at the out point are excluded. Camera position and target have their own 40 Hz samples. Very fast oscillations, discontinuities or turns beyond half a revolution per solver sample cannot be reconstructed exactly.
4. **Voices**. A version 1 score has timestamped hits with one or more strikes, an optional contact reference, and continuous streams of control points. The [SDT adapter](sdt.md) models excitation, free decay, rolling and scraping at 48 kHz. A seeded TypeScript voice integrates rotor phase with casing, brush and fan components. [Driven friction](audio-production.md#give-a-moving-part-a-surface) adds a specific rubbing surface only where authored. Imported [recordings](assets.md#working-with-recordings) use trim, interpolation, pitch and fades. A sample can replace the strike or layer over it. Motor, friction and travel samples follow the speed envelope. A continuous bed stays independent of speed.
5. **Mix**. A time-derived seed and a stable event order keep variation reproducible. The mixer interpolates source positions along streams and holds each impact at its world point. The camera's horizontal right vector defines left and right in Z-up millimetres. Equal-power panning softens toward the extremes and distance scaling stays between 0.42 and 1.3. A finite series of staggered reflections creates the room. A linked stereo soft knee above 0.56 keeps the sample peak below 0.863 at 48 kHz. Overs and the pre-limiter peak remain visible. A requested range includes the effect of earlier strikes. Its level and voice diagnostics refer to that range.
6. **Delivery**. The [worker](../src/sound/worker.ts) transfers two float channels. A live worker caches dry voices for camera remixes and regenerates any that do not fit. Dragging coalesces listener updates while synthesis finishes. File jobs pull stereo blocks from separate workers and release them on completion, failure or cancellation. [A movie](audio-export.md) muxes the offline mix and deterministic frames. No loopback recording, microphone or system volume changes are involved.

## Transport and ownership

[SoundDesk](../src/sound/desk.ts) manages one session. The **Enable sound** control creates or resumes the context under user activation. A single connected AudioBufferSource plays the current take. The context clock drives the viewport when listening. The first Play or Run waits at its requested start if the authorized take is still being prepared. Pause, failure or disabling sound releases the hold. A seek starts at the matching offset with existing tails, instead of firing earlier events. Scrubbing while paused stays quiet. Speed changes pitch and duration together. A loop uses audio-buffer loop points and a short raised-cosine taper around a cut. The export range is independent of the playback loop.

A short fade retires the prior source when the mix changes. An audition has a separate interruptible source. Disabling listening closes the context, meter and preview worker. Event inspection remains available without the device. Changing projects resets the listening and sample-sharing permissions. Simultaneous reads of a cold score share an inspection worker. Cancelling one reader leaves other readers intact. On source edits, stale event data is invalidated before recomputation. Muting, changing simulation or disabling the device silences the old take. A scene without voices starts no audio graph.

The [stereo meter](../src/sound/meter.js) runs in an AudioWorklet. If the worklet cannot load, two AnalyserNodes sample actual channel levels. Channel bars in the mixer use precomputed 40 ms peaks at the playhead before room and master processing. The master meter measures the live output, including audition and a conservative monitoring gain of 0.78. That gain does not attenuate export files. No cross-origin isolation or shared memory is required.

### Inspect without enabling speakers

Start with `sound_inspect` detail `compact` for per-source counts and drive IDs. Detail `bindings` flags possible side mismatches such as a right actuator reading a left wing. Intentional remote drives are valid. Check for local movement on the driving axis. Use `sources` with `includeAuthored:true` to compare saved and resolved values. See [the acoustic tools](webmcp.md#sound-tools) for atomic multi-part writes.

Detail `activity` represents planned triggers and sustained sources across 24 bins. A strike can ring through later bins. To test silence, measure the requested section with `sound_render`, or read the unfiltered prepared monitor's `energy`. Read the two RMS channels and the quiet intervals relative to the start of the measurement. The [door exercise](articulation.md#mount-a-camera-on-a-vehicle-door) has two crossing events and a stationary hold.

### Check a sound that you cannot hear

An agent usually has no ears. `sound_inspect` with `detail:"check"` gives it the parts of a listening session that can be measured. The [check](../src/sound/check.ts) runs in the sound worker on the finished stereo take and on a few dry hits of each source.

| Fault | What a listener notices | Measurement |
| --- | --- | --- |
| `piercing` | A whistle that hurts | A clear tone from 2 to 5.5 kHz holds over 55% of the energy and comes within 6 dB of the programme loudness |
| `hollow` | A ratchet that sounds like a xylophone | Over half the energy of an untuned machine hit sits in the strongest 234 Hz of its spectrum |
| `repeated` | One click, copied | Neighbouring hits differ by less than 0.8 dB in seven octave bands |
| `headroom`, `clipping` | Distortion, often after encoding | True peak above −1 dBTP, or flat samples at full scale |
| `cutoff`, `gap` | A tail that stops, or a hole in the sound | Level just before the end, or more than 0.5 s below −68 dBFS inside the take |
| `onesided`, `phase` | Sound on one side, or lost on a phone | Channel balance over 4 dB, or a correlation below −0.2 |

`tone` gives the level of bass (40–200 Hz), body (200–1,000 Hz), presence (1–5 kHz) and air (5–18 kHz) against the whole take. It is a measurement and not a fault. Three full film soundtracks had bass from −6 to −9 dB. One that lacked warmth had −11 dB.

Loudness follows ITU-R BS.1770-4 with its gates. True peak uses four-times interpolation. `picture:true` adds a PNG with pitch, triggers, faults and loudness on one time axis. `assetId` checks an imported recording in place of the mix, for example a soundtrack from another tool or a real machine to compare with.

The limits come from two films and a blind listening test with six ratchets. The three clips that the listener called hollow measured 0.66 to 0.74 pitch share, and the other three 0.10 to 0.20. The listener named the same two piercing passages as the check, within one second. Four other soundtracks gave no fault. A fault is a risk and not a rule. Keep an intended whistle, tuned bar or silence.

### Make a mechanism sound real

A struck bar has a few clear tones. A pawl on a ratchet does not. Rough faces meet at many points within one to three milliseconds, and the thin parts around them answer with dozens of short, uneven modes. A trigger binding with a `voice` uses this [contact model](../src/sound/contact.ts) in place of the struck part.

| Voice | What it models |
| --- | --- |
| `ratchet` | A pawl climbs a tooth, drops and bounces |
| `gear` | Teeth that roll into contact, with little free fall |
| `escapement` | Unlock, impulse and drop of a clock |
| `latch` | A catch that lifts and then falls home |
| `tap` | One small, hard contact |
| `spring` | Coils that stick and let go under load |
| `wing` | Thin metal feathers that rattle in the air that they move |

The slide starts before the tooth, so that the impact meets the exact time of the motion. Material, `brightness` and `roughness` of the source shape the contact. `note` sets the lowest strong mode and `decay` the ring in seconds. `tension` is the load, from 0 slack to 1 tight. A pair such as `[0, 1080]` follows the driver, so a key gets harder to turn. Each tooth has its own small faults, and they return once a turn. Two hits are never copies.

The burst and the body of the ratchet were set against a recording of a real one. Peak to average level is 15.7 dB for the voice and 15.1 to 16.1 dB for the recording. A project without `voice` keeps its earlier sound.

### Place it in a room

`mix.space` selects `cabinet`, `room`, `workshop` or `hall`. Each is a [network of sixteen delays](../src/sound/space.ts) with early reflections and a tail that loses its treble first. `room` sets the level of that answer, and `send` on a source moves one part farther into it. Without `space`, the mix keeps its short echoes.

`mix.perspective` moves the microphone with the camera. A close-up becomes loud, bright and dry. A wide shot becomes quiet, soft and full of room. A long lens counts as close, because the viewer sees a close-up. `reference` is the apparent distance in millimetres that changes nothing. Set it to the medium shot.

### Compose with the mechanism

Studio does not write music. An agent or a person writes it elsewhere, with the exact times of the machine.

1. Read `sound_inspect` with `detail:"cues"`, or export **Sound events**. The JSON lists the time, level, side, distance, tooth and tension of each hit, and the speed of each sustained part.
2. Write the music on those times and import the WAV.
   The `film` part of the agent guide (`studio_describe` topic `sound`) gives the order of work that made good soundtracks.
3. Place it with the `soundtrack` command. It keeps both channels, and neither the room nor the camera changes it. `at`, `start`, `end`, `gain`, `fadeIn` and `fadeOut` place it. `duck` lowers it by up to that many decibels while the machine is loud. A project holds up to eight.
4. Export a WAV with `stem` to finish the mix elsewhere. `direct`, `room` and `soundtrack` add up to the mix before its soft limiter. `machine` is the first two together.

## Bounds and trade-offs

| Resource | Bound |
| --- | --- |
| Source nodes / profiles / bindings per source | 256 / 64 / 8 |
| Listening / production | 120 s live buffer, first 600 s for offline WAV, film and measurement |
| Discrete hits / sustained intervals | 8,192 of each |
| Motion and support curves | 3 million continuous motion points, 160,000 contact samples, 12 million driver steps |
| Simultaneous dry voices | 40, excluding completely stationary drives |
| Dry cache | Up to 96 MiB for live camera remixes. Offline jobs generate voices on demand. |
| Stereo take | 384,000 bytes/s at 48 kHz, about 44 MiB for 120 s per copy |
| Decoded originals | At most 8,640,000 mono samples by hash, with separate [asset budgets](assets.md#limits) |

The [production planner](audio-production.md) estimates work before synthesis. A sound worker can run for the duration of a job. During a render request it must report progress or return a block within 60 seconds. Inspection displays dropped events and truncated observations. Exports stop on missing contacts from an overflow, too many hits or simultaneous voices. A shorter out point, fewer overlapping tails or more space between triggers can help. Decoding, movie rendering, playback copies and worker data can coexist, so these numbers are individual limits. [Measurements](sound-performance.md) include loading and repeated disposal.

This approach trades some startup latency for stable timing, reproducible seeks and consistent exports. It supports a computed preview and accepted replay. It does not stream an unbounded physics solve, preserve pitch under varispeed, model occlusion or solve room acoustics. Doppler was left out to preserve intentional tuning when the camera moves close to a musical instrument.
