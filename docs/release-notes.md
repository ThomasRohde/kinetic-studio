# Kinetic Studio 2.1.0 · Sound

[Open Aria](https://thomasrohde.github.io/kinetic-studio/?example=aria) · [Watch the film](https://thomasrohde.github.io/kinetic-studio/examples/aria.mp4) · [Hear five materials](https://thomasrohde.github.io/kinetic-studio/listen/) · [Get the release](https://github.com/ThomasRohde/kinetic-studio/releases/tag/v2.1.0)

![Aria's mixer at the first response](images/mixer.png)

## Start with a strike

Open **Aria**, click the speaker beside Play and press **Space**. Click a tall mark on the **Sound** lane. The inspector shows the marble, bar, speed and note behind the sound. Try a different material or retune the bar, then listen to the same contact again. You can change the sound without recalculating the physical motion.

- [Thirteen acoustic materials](acoustics.md) give metal, wood, glass and softer surfaces their own voices. Choose a shared definition or tune an individual part. Shift-select several bars to tune them in order.
- Rapier records impacts and moving contacts. A ball falling off a ramp stops making rolling noise. A gear can click and a motor can change pitch using just the animation.
- Use the stereo mixer to isolate a loud part, follow the camera, add room sound or compare a short loop. Attach a [WAV or MP3](assets.md#working-with-recordings), set a trim and save the original in a portable project.
- [Export](audio-export.md) stereo WAV, MP4 with AAC or WebM with Opus on supported browsers. You can still choose a silent movie. Codec availability is checked for the requested combination.

## Five machines and an agent-built instrument

[Aria](aria.md) plays *Blue hour*, 86 physical strikes in 24 seconds. [Cascade](cascade.md) now carries its whole mix inside the editable machine. Atlas follows its gear ratio, Tidal has an optional pitched response and Meridian stays silent. The five-bar [Pavane](xylophone.md) was built from an empty scene with the same site tools available to an agent.

![All five projects in the Examples dialog](images/gallery.png)

## Collaborative sound design

[Three new site tools](webmcp.md#sound-tools) bring the total to 18. Inspect sources and contacts, tune a selection in one undoable edit and render short previews or numerical diagnostics. The [agent guide](agent-guide.md#sound-prompts) includes ChatGPT desktop and Ternlet prompts. Speaker activation, sharing imported recordings and download review stay under user control.

## Upgrading

Keep a backup before using an older editor. Studio reads existing v1 and v2 projects. Sound settings are optional in [v2](format.md#sound-in-21). Existing silent projects stay silent. A 2.0 physics recording still plays its poses. To add physical sound, run once in 2.1 and accept a new bake. Save the original first if its exact trajectory matters.

The worker prepares up to 120 seconds of stereo audio. Initial playback can take a moment. Fast and slow playback also change pitch. A movie can contain up to 1,800 frames. See [measurements](sound-performance.md), [host checks and known limits](validation.md), [sources and notices](https://thomasrohde.github.io/kinetic-studio/licenses.html) and the [2.0 release](https://github.com/ThomasRohde/kinetic-studio/releases/tag/v2.0.0).
