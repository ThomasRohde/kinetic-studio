# Exporting a soundtrack or movie

**Export → WAV → Download** saves a stereo mix. Choose 48 kHz for a movie workflow or 44.1 kHz for an audio project. Select 16-bit PCM for compatibility or 24-bit for more precision when editing quiet sounds. The renderer preserves the project gain. Speaker permission and the listening volume have no effect on the file.

**Export → Animation → Include sound** adds the same offline mix to a movie. The checkbox starts on when the scene has sound sources. Clear it to create a movie with just a video track. A muted master or a mix with all sources muted produces a silent track if you leave the box checked.

1. Bake any active simulation or reset it first. [Recorded contacts](physics-sound.md) drive impacts, rolling and slip. Older physics recordings may contain motion alone. Run and bake again if contact data is missing.
2. Leave room for the last note to decay. Preview speed, playhead and looping do not crop or repeat the export. An explicit range carries earlier resonances and oscillator phase into the first frame. The mixer fades the final 10 ms of the pass and discards tails past the end.
3. For movies choose an output frame, a frame rate, camera, container and quality. The output composition stays fixed when the editor window changes. Cancel a running job to try other settings.

| Setting | Video                                             | Stereo sound |
| ------- | ------------------------------------------------- | ------------ |
| Auto    | First supported pair, MP4 before WebM             | 48 kHz       |
| MP4     | AVC / H.264                                       | AAC          |
| WebM    | VP9, then VP8                                     | Opus         |
| High    | Target 3–60 Mbit/s, scaled to frame size and rate | 192 kbit/s   |
| Compact | Target 1–20 Mbit/s                                | 128 kbit/s   |

The [movie exporter](../src/render/video.ts) checks [WebCodecs support](https://developer.mozilla.org/en-US/docs/Web/API/AudioEncoder/isConfigSupported_static) for the actual configuration via [Mediabunny](https://mediabunny.dev/guide/supported-formats-and-codecs). Encoding depends on the browser, operating system and available resources. Use HTTPS or localhost. If one pair is unavailable, try Auto or select the other container. When neither pair works, save WAV separately and choose a silent movie or animated GLB. The studio never drops a requested track to make a download succeed. An export prepared through WebMCP still requires the user's Download action.

## Timing, memory and cancellation

The [WAV writer](../src/render/audio.ts) packs two channels into interleaved little-endian PCM in blocks. The sound renderer places events on a 48 kHz sample clock and carries the resampling filter across blocks for 44.1 kHz. The WAV contains exactly `round(duration × sampleRate)` stereo frames. The browser never records the speakers or microphone for an export.

For movies, the [frame renderer](../src/cinema/frames.ts) snapshots the visible scene. It samples motion at `start + i / fps` and submits each frame at `i / fps`. The last frame can be shorter than its predecessors. Setting the [Mediabunny frame rate hint](https://mediabunny.dev/guide/writing-media-files) would round that partial frame, so the exporter supplies the hint only for complete frame counts. It feeds successive quarter-second blocks to an [AudioBufferSource](https://mediabunny.dev/guide/media-sources) with one sample cursor, keeping audio independent of render speed and avoiding cumulative rounding at rates such as 17 fps.

Mediabunny [measures encoder delay](https://mediabunny.dev/blog/project-sync). On Windows, a first-sample attack could still be attenuated by the AAC encoder. The exporter gives AAC two silent 1,024-sample blocks starting at a negative timestamp. The MP4 edit list excludes this lead-in. Opus carries its own pre-skip. A player may report a slightly negative first Opus packet or a little silence after the last video frame. Lossy codecs use complete packets, so decoded length and file duration can differ slightly from the project. WAV is the exact-length choice for editing and seamless looping.

- [Offline sound](audio-production.md) covers the first 600 seconds. The 120-second limit applies to a whole live monitor buffer. At 48 kHz a ten-minute stereo WAV requires 109.9 MiB at 16 bits or 164.8 MiB at 24 bits. The browser retains the encoded WAV as Blob parts.
- Movies use even sides up to 4,096 pixels within a total area of 4,096 × 2,160 pixels and 1–240 fps, subject to the encoder and GPU. [Planning](../src/cinema/workload.ts) bounds storage and the estimated media index separately. There is no 1,800-frame cap. The index budget is 96 MiB. Estimates exclude the scene itself, driver allocations and other tabs.
- The [movie sink](../src/cinema/output.ts) prefers a temporary private browser file from an estimated 24 MiB. It writes seekable 1 MiB chunks and checks quota headroom before starting. The encoded file limit is 4 GiB. If private storage is unavailable or denied, the memory fallback allows up to 160 MiB. Compact or a shorter range can help. Actual packet and file sizes are checked too.
- An OffscreenCanvas worker renders one frame per request. A separate local canvas can take over at startup on hosts without worker rendering. Each frame awaits the encoder before the next request. Cancellation stops synthesis and encoding, releases the snapshot, renderer and codecs, and discards the partial output. A later file job clears abandoned temporary renders older than 24 hours.
- FFmpeg is a development check only. No desktop encoder or server is required by the app.

## Verification

Run the [browser export tests](../tests/browser/sound-export.spec.mjs) after building. Set the two environment variables in PowerShell to enable the installed Chrome and [FFprobe](https://ffmpeg.org/ffprobe.html) checks.

```powershell
npm run build
$env:STUDIO_CHROME = 'chrome'
$env:CHECK_FFMPEG = '1'
npm run test:browser -- export.spec.mjs
```

Measured on Windows with Chrome 159.0.8154.110, Mediabunny 1.66.8 and FFmpeg 8.0.1. Results can vary with the installed codecs and hardware.

| Check                                                                          | Observation                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Three strikes over 2.037 s at 17 fps, active preview loop and nonzero playhead | Both movies decoded 35 frames. For 0, 0.981 and 1.962 s the best correlation with the exported WAV had zero sample shift in both AAC and Opus. The lowest correlation was 0.99996.                                                                                                          |
| Missing AAC                                                                    | Explicit MP4 reported an alternative. Auto produced VP9 with stereo Opus. Removing the audio encoder entirely still permitted WAV and an explicitly silent, video-only movie.                                                                                                               |
| First contact, a 3 s marble run through a moving gate                          | 360 physical steps, 90 AVC frames at 1280 × 720, stereo AAC at 48 kHz. The measured contacts at 0.091667, 0.541667 and 1.900000 s matched the WAV with zero decoded sample shift. AAC reported 3.007979 s. The live source buffer after 16-bit quantization matched all 144,000 WAV frames. |
| 120 s synthetic timing check at 1 fps                                          | Both containers decoded 120 frames. Early, middle and late click peaks differed by 0, −1 and 0 samples in AAC, and 0, 0 and 0 in Opus. AAC decoded 5,760,000 samples per channel. Opus decoded 648 additional tail samples per channel.                                                     |

FFmpeg 8.0.1 emitted a spurious Opus packet diagnostic on stream flush, reproduced with its own libopus output. The [upstream fix](https://github.com/FFmpeg/FFmpeg/commit/618fc15e65) explains it. Check return status, decoded samples and timing before attributing any similar message to that issue.

For a release film, keep the WAV from the same project revision. Inspect the first and last video timestamps, frame count, sample rate, channel count and tail padding. Correlate distinct contacts near the beginning, middle and end against the decoded WAV and check the matching frames against the recorded contact times. Listen through the complete decoded movie for leading silence, cut-off tails, pumping, repeats and stereo balance. See [performance checks](sound-performance.md) for the separate runtime measurements.

## Checking a finished film

Run the [film verifier](../scripts/verify-films.mjs) from the project root with FFmpeg and ffprobe on PATH. Supply the actual baked project, its stereo 48 kHz WAV and the downloaded MP4. The intended movie frame rate defaults to 60. The report records the editable project's own fps separately. Pass `--fps 30` for a 30 fps film. The optional `--size` checks the expected frame dimensions.

```powershell
node scripts/verify-films.mjs --project Aria.kinetic --wav Aria.wav --movie Aria.mp4 --fps 60 --size 1920x1080 --strikes strikes.json --json .test/aria-av.json
node scripts/verify-films.mjs --project Cascade.kinetic --wav Cascade.wav --movie Cascade.mp4 --fps 60 --size 1920x1080 --json .test/cascade-av.json
node scripts/verify-films.mjs --project scene.kinetic.json --wav motion.wav --movie motion.mp4 --fps 24 --size 1920x1080 --driven --json .test/motion-av.json
```

The verifier reads the package through the studio importer, checks embedded asset digests and derives the impact schedule from the sound planner. Each impact must have a positive impulse in the corresponding recorded tick and body pair. The optional `--strikes` file is a JSON array of planned impact events including their contacts and strikes. The verifier compares tick, participants, source, time and pitch. For a mechanically driven project without a physics bake, use `--driven` to check triggers and moving controls instead. Use the same software revision that produced the movie.

Every distinct pitched impact time is tested. Simultaneous notes share one observable attack in a mixed waveform. The test can confirm the scheduled chord onset, while identifying every component pitch in the finished mix requires a separate listening or spectral check. For projects without pitched impacts it tests all physical impact times and reports the observed waveform edges without enforcing the pitch-specific attack threshold.

- **Movie structure** requires a single H.264 video stream and stereo 48 kHz AAC. The script checks decoded frame count, presentation timestamps, timeline duration and the codec tail. The permitted video timing error is below 1 ms. The decoded sound can have at most 2,048 extra samples per channel.
- **Contact timing** uses the strongest second difference in a ±5 ms window around the expected WAV sample to emphasize the attack over ringing notes. For these percussive scores the reference edge must lie within 1 ms of its physical tick. `wavEdge` and `aacEdge` are signed sample offsets. AAC can reshape the sharpest transient, so its edge is descriptive.
- **Sound alignment** uses normalized correlation in each channel over a 32 ms window beginning 4 ms before impact. The search covers ±50 ms at reduced resolution, then refines to individual samples. Positive lag means the movie is late. Each channel must score at least 0.85, each lag and their difference must stay within 48 samples, and the unshifted full-track signal-to-error ratio must be at least 12 dB per channel. The script also checks for samples at full scale, silence and invalid values. These are sample peaks, so they cannot rule out intersample overload.
- **Evidence** includes console summaries for the first, nearest-to-middle and last tested contacts. Optional `--json` records the file digests, individual channel results, frame indices and any failed signal checks. Frame indices start at zero. `frameAtOrAfter` points to the first video frame at or after a contact. Inspect its picture and adjacent frames to verify the visual collision. The script checks timestamps and audio independently of what the picture depicts.

The command exits nonzero on a failed check. Synthetic timing fixtures are useful when testing the checker itself. Keep their results separate from the actual exported films.

### Checking WebM

Run the browser sound export tests with `CHECK_FFMPEG=1`. The tests decode both streams with `-xerror` and compare the selected and automatic fallback mixes with the WAV. On Windows, FFmpeg 8.0.1 also printed an Opus header diagnostic during stream probing, including for a control recording encoded by FFmpeg itself. An [upstream change](https://github.com/FFmpeg/FFmpeg/commit/618fc15e65f57c9ce25d4562f4b516129815608c) corrects a false report when parsing an empty buffer at the end of a stream. Check the actual file with another decoder before drawing conclusions. In the 2.3 check, FFmpeg 7.1 decoded both WebM files without a diagnostic. The decoded stereo PCM hashes agreed between versions, and all three event windows per file were aligned to the sample.
