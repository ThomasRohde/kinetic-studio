# Measuring sound performance

Build the app and run the [measurement script](../scripts/sound-performance.mjs) from the project root. It opens the local production build on a temporary loopback port with a fresh, muted Chrome profile and creates a separate browser context for each scenario. The machine needs an installed Chrome with native WebMCP. No speaker audio is required.

```powershell
npm run build
node scripts/sound-performance.mjs --out .test/sound-performance.json
```

Add the actual exported projects to measure Cascade, Aria or another composition. Supply either or both film packages. Pass `--examples-only` to skip the synthetic checks when iterating on a mix. The files are imported through the editor's file picker. An older package without sound sources fails the check. Keep each run's report under a separate name.

```powershell
node scripts/sound-performance.mjs --examples-only --cascade Cascade.kinetic --aria Aria.kinetic --out .test/films.json
node scripts/sound-performance.mjs --examples-only --package Pavane.kinetic --out .test/pavane.json
```

Use `--dist` for an alternate production directory and `--cycles` for 2–20 passes of the reset, import and download checks. Five is the default. The script writes structured JSON after each scenario, including the browser version, CPU model and SHA-256 of the built index. All edits, sound inspection, simulation and transport use the site's registered commands. The script clicks **Enable sound**, **Mute sound** and **Download** through the editor. It adds no hooks to the app.

## What the numbers mean

- **Offline** measures a complete stereo `sound_render` call with playback and inline delivery off, including worker setup and the WebMCP round trip. **Ready** measures a subsequent enable gesture through the first available mix reported by `sound_inspect`. The latter includes browser activation, meter setup, the worker and polling. It can reuse a cached engine download.
- **Playback** measures two consecutive windows of about 1.25 seconds each after starting transport. The renderer's main-thread task time and gaps between animation callbacks capture responsiveness. They cannot establish GPU frame throughput, total process CPU or the absence of audio dropouts. The synth runs in a separate worker.
- **Memory** records the main JavaScript heap, backing storage, DOM nodes and event listeners via the [Chrome DevTools Protocol](https://playwright.dev/docs/api/class-cdpsession) after requesting garbage collection outside timed sections. The measurements exclude the GPU, worker heaps, browser-managed downloads and other native allocations. Separately, the editor reports live sound worker count, stereo mix bytes and monitoring mode. Silent baseline measurements avoid sound tool calls entirely.
- **WAV** timings cover opening the prepared export dialog, downloading the file and reading its bytes. Each repetition checks exact output length and a stable digest. **Import** starts when the file is handed to the native picker and ends at the new project ID and saved indicator. **Run** and **Reset** are WebMCP round trips. Solver time is recorded separately.

## Test scenes

The blank project and the older [Cobalt](examples/Cobalt.kinetic.json) exercise silent playback. The simultaneous test strikes 36 brass bars together five times in four seconds. The collision test drops 64 spheres from staggered heights onto a single hardwood plate. Rapier solves 480 steps at 120 Hz per pass. The script runs and resets that scene five times before baking another pass and rendering the contacts. The duplicate imports use the studio's own saved copy of the 36-bar scene.

## Reference run

These results describe one development machine. Compare runs with the same project files, browser, viewport and graphics backend. Always inspect the raw report for warnings and isolated long frame gaps.

Windows, Intel Core Ultra 9 185H, 22 logical processors, Chrome 159.0.8154.110, 1480 × 940 headless viewport. The production index digest began with `280fab51a44c`. Both window durations were about 1,250 ms. Task times are for the main thread during the second window.

| Scene                    | Sources | Events | Peak voices | Offline |  Ready | Main-thread tasks | Main heap after |
| ------------------------ | ------: | -----: | ----------: | ------: | -----: | ----------------: | --------------: |
| Blank                    |       0 |      – |           – |       – |      – |            205 ms |         8.8 MiB |
| Cobalt, 31 nodes         |       0 |      – |           – |       – |      – |            665 ms |        11.8 MiB |
| Simultaneous bars, 4 s   |      36 |    180 |          36 |  428 ms | 715 ms |            369 ms |        11.9 MiB |
| Marble rain, 4 s         |       1 |    383 |          19 |  609 ms | 845 ms |            530 ms |        17.9 MiB |
| Pavane, 233 nodes, 6.6 s |       5 |     10 |           4 |  261 ms | 449 ms |            646 ms |        20.2 MiB |

Neither silent scene fetched the synthesis WASM. All three sound projects used one live sound worker and the worklet monitor, with no reported event drops. A four-second stereo mix occupied 1,536,000 bytes. After muting, each reported zero sound workers, zero live mix bytes and monitoring off. The remaining page workers belonged to geometry or physics.

The 95th percentile interval between animation callbacks was at most 16.8 ms in each window. There was one 450 ms gap during the first window on the 36-bar scene. The next window's maximum was 16.9 ms. Two additional tests starting transport immediately after enabling sound showed isolated 183 and 267 ms gaps without a corresponding browser long-task entry. A silent control and a run with a 1.2 s pause after enabling sound had no comparable gap. The cause remains uncertain. Check startup on the target machine before a live presentation.

| Five repeated operations  |                  Median |                            Range | First → last main heap after collection | Change in backing storage |
| ------------------------- | ----------------------: | -------------------------------: | --------------------------------------: | ------------------------: |
| Download a 4 s WAV        |                  905 ms |                     739–1,289 ms |                       10.86 → 11.02 MiB |                +544 bytes |
| Import the 36-bar project |                  895 ms |                       890–958 ms |                       11.57 → 11.67 MiB |                 +70 bytes |
| Run 64 drops and reset    | 427 ms run, 26 ms reset | 314–1,592 ms run, 18–36 ms reset |                       10.87 → 11.32 MiB |                +756 bytes |

All five exports and the first export after the final import produced identical 768,044-byte WAV files. Each physics run recorded 404 contact intervals. The impact threshold and the brief suppression window produced 383 sound events. Every reset returned to zero events. These finite checks show resource release under the measured workload. They cannot rule out every kind of long-term retention.

## Gallery and stress recheck

A second run on Windows with Chrome 159.0.8154.110 and a Core Ultra 9 185H used the gallery projects, free camera and the production build. To reproduce it, run

```powershell
node scripts/sound-performance.mjs --dist dist --cascade public/examples/cascade.kinetic --aria public/examples/aria.kinetic --out .test/production.json
```

| Scene | Duration | Offline stereo | Speed | Peak simultaneous voices | Enable to ready | Steady frame gap, p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Blank, sound off | — | — | — | 0 | — | 16.8 ms |
| Cobalt, sound off | — | — | — | 0 | — | 16.8 ms |
| 36 bars | 4 s | 390 ms | 10.3× | 36 | 746 ms | 16.8 ms |
| 64 drops, 383 attacks | 4 s | 317 ms | 12.6× | 19 | 485 ms | 16.8 ms |
| Cascade | 15 s | 1,702 ms | 8.8× | 16 | 1,322 ms | 16.8 ms |
| Aria | 24 s | 1,455 ms | 16.5× | 17 | 2,229 ms | 33.5 ms |

The two silent scenes loaded no sound WASM. The offline column times a complete 48 kHz render. Readiness is an independent measurement of preparing the monitor mix. A first play may need a moment. Playhead motion follows the audio clock once ready. The gallery peaks were 0.2573 for Cascade and 0.7949 for Aria. The film projects use different listening positions. Their independently decoded peaks are in [validation](validation.md).

On the 36-bar project, five repeated downloads of the same four-second WAV took 502 ms at the median. Five project imports took 896 ms at the median. The WAV digest stayed constant through all five exports and a fresh import. No page errors were recorded. These measurements describe one machine under local conditions.
