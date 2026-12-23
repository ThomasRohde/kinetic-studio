# Kinetic Studio

**Kinetic Studio 2.6.0 · Unattended Sessions**

[Open Kinetic Studio](https://thomasrohde.github.io/kinetic-studio/) · [Download 2.6.0](https://github.com/ThomasRohde/kinetic-studio/releases/tag/v2.6.0) · [Release notes and known limitations](docs/release-notes-2.6.md) · [Changelog](CHANGELOG.md) · [Upgrade from 2.2](docs/migration.md) · [Agent guide](docs/agent-guide.md) · [Verification](docs/game-ready-evidence.md)

Try [Gantry](https://thomasrohde.github.io/kinetic-studio/?example=gantry). Move the trolley and raise the hook independently. Inspect the exported cabinet, compare collision and detail, then run the same file in a clean Three.js application. Follow the [Game Ready walkthrough](docs/game-ready.md) for action masks, budgets and approved unattended collection. Get the [typed Three.js adapter](adapter/README.md) or review the [production measurements](docs/game-ready-evidence.md).

To model several assets with nobody present, start an [unattended session](docs/unattended.md). Choose one output folder and the sites that the agent can import from.

Open [The Operator](https://thomasrohde.github.io/kinetic-studio/?example=operator), [Field Station](https://thomasrohde.github.io/kinetic-studio/?example=field), [The Herd](https://thomasrohde.github.io/kinetic-studio/?example=herd) or [Reclamation · Highline](https://thomasrohde.github.io/kinetic-studio/?example=highline). [Explore the guides](docs/release-notes-2.4.md#guides-and-compatibility) for people, animated models, nature, game delivery and recovery.

For mechanical examples, try [FIELD UNIT](https://thomasrohde.github.io/kinetic-studio/?example=field-unit), [RIGGER](https://thomasrohde.github.io/kinetic-studio/?example=rigger), [FOUNDRY](https://thomasrohde.github.io/kinetic-studio/?example=foundry) or a [blank scene](https://thomasrohde.github.io/kinetic-studio/?new=1). Inspect exported assets in the [independent player](https://thomasrohde.github.io/kinetic-studio/runtime/).

| [FIELD UNIT · Sounding ice](docs/field-unit.md)                                        | [RIGGER · Valve service](docs/showcase.md#rigger-07--valve-service)      | [FOUNDRY · PX-8](docs/foundry.md)                                              |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| [![Survey robot](public/examples/field-unit.webp)](public/examples/field-unit.kinetic) | [![Service manipulator](public/examples/rigger.webp)](docs/mechanics.md) | [![Optical pyrometer](public/examples/foundry.webp)](docs/material-regions.md) |
| Watch the fingers find the probe at 8.68 s.                                            | Trace the running cable back to its drum.                                | Compare the knurl, painted ring and woven handle.                              |

Choose **Examples** to open one of [nine editable machines](docs/showcase.md). Try **FIELD UNIT** first. Press **Home** to return to the opening shot. Enable sound and press **Space** if paused. In **Motion**, inspect the arm at full reach, then open the **Shot editor** to see how the camera follows the probe.

Kinetic Studio turns a recipe for a solid into a part you can move, finish and animate. Select a gear while the mechanism is running. Change its bore, add a bevel or ask your browser agent to fit a bridge. You can keep orbiting the last valid scene while Sculta evaluates the next edit in a worker.

Everything runs in your tab. Three.js renders the scene, Sculta WASM builds the solids, a TypeScript motion evaluator runs the timeline and a separate Rapier worker computes optional rigid-body motion. In a WebMCP host, your existing agent gets 19 site tools. Manual editing works independently. There is no application server, sign-in or API key. For Claude Code and Cowork, the [Claude plugin](plugin/README.md) opens Studio and gives Claude the same tools.

## From a part to a production

- **Model** a [parameterized profile](docs/profiles.md), set the [crease angle](docs/precision.md) and build a [linked assembly](docs/assemblies.md). Change the master once. Keep a local mirrored, dimensional or finish variation.
- **Rig** the arm with [attachments, aim and two-bone IK](docs/mechanics.md). Route hoses, a winch line and rigid actuators. Compare several times from one [inspection camera](docs/inspection.md) and resume a large clearance study.
- **Finish** separate Sculta parts with [shared materials](docs/material-regions.md). Explore [twenty procedural finishes](docs/procedural-finish.md), wear and [contact shading](docs/render-quality.md).
- **Direct** a [shot sequence](docs/shots.md) and [motion-driven sound](docs/audio-production.md). Check framing and costs in [Export](docs/production.md). Collect a movie, still, soundtrack, animated GLB or game bundle from Jobs.
- **Play** the optimized asset in the [independent Three.js player](docs/runtime.md). Select a source part, drive a second clip, compare detail levels and inspect collision bodies.

[Editing a 3,996-node project](docs/large-scenes.md) · [Animated export measurements](docs/interchange-evidence.md) · [Limitations and acceptance record](docs/validation.md)

## Watch the lift

[![METAMORPHOSIS. The Kestrel vehicle deploys its jacks, unfolds and stands upright.](docs/images/kestrel.webp)](docs/metamorphosis.md)

**[Watch METAMORPHOSIS · 22 s with sound](public/examples/metamorphosis.mp4)** · [Editable Kestrel](public/examples/metamorphosis.kinetic) · [Make the film](docs/metamorphosis.md) · [Coming from 2.1](docs/migration-2.2.md)

Choose **Examples → Metamorphosis**. Enable sound beside the transport. Press **Home**, then **Space** if paused. Drag to orbit while the rear axle rises. The two front lamps separate into feet. The rear wheels finish at the shoulders. Scrub back through the lift to see how the jacks and knees share the load.

Try this in a WebMCP host with that project open.

> Show me the vehicle, the lift and the standing machine at 0, 4.93 and 10.73 seconds. Use scene_capture with front, right and iso views, 300 by 260 per cell, inline PNG and labels. Keep my view and playback untouched. Then use scene_validate to measure the left sole and front-right wheel against Z = 0 at the same times. Tell me which parts are supporting the machine and what you still need to check.

[Inspect the mechanism](docs/articulation.md) · [See the measured comparison](docs/articulation-performance.md) · [Run the local build](#development)

## Listen to your first strike

[![Aria at 3.1167 seconds. A glass marble has struck the G4 brass bar, and the Sound inspector shows the contact force and pitch.](docs/images/aria.png)](https://thomasrohde.github.io/kinetic-studio/?example=aria)

Open **Aria**, click the speaker beside the loop button to **Enable sound**, and press **Home** to catch the beginning. Press **Space** if paused. Select a gold mark in the **Sound** lane. The playhead stops at the impact. The inspector names the marble and bar, shows the speed and impulse, and lets you change the note. Try **C5** instead of **D5**, then press **Strike**. The take stays intact. The next time the marble lands, you hear the new note.

[The listening room](https://thomasrohde.github.io/kinetic-studio/listen/) lets you play the same collision on brass, steel, wood, glass and rubber. [Design a voice](docs/acoustics.md), [understand the signal path](docs/sound.md), [import a recording](docs/assets.md#working-with-recordings) or [export a movie](docs/audio-export.md). The optional sound worker uses a small [Sound Design Toolkit module](docs/sdt.md) and seeded TypeScript synthesis. Opening a scene never unlocks the speakers.

| Performance                                      | Watch                                                                                         | Edit                                                                                                                                                                                              |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Metamorphosis · Kestrel](docs/metamorphosis.md) | [22 s · 1080p60](public/examples/metamorphosis.mp4)                                           | [Continuous camera](public/examples/metamorphosis.kinetic) · [Film recipe](scripts/metamorphosis/camera.mjs)                                                                                      |
| [Aria · Blue hour](docs/aria.md)                 | [24 s · 1080p60](https://thomasrohde.github.io/kinetic-studio/examples/aria.mp4)              | [Free camera](https://thomasrohde.github.io/kinetic-studio/examples/aria.kinetic) · [Film camera](https://github.com/ThomasRohde/kinetic-studio/releases/download/v2.1.0/aria-film.kinetic)       |
| [Cascade · Marble lift](docs/cascade.md)         | [15 s · 1080p60](https://thomasrohde.github.io/kinetic-studio/examples/cascade.mp4)           | [Free camera](https://thomasrohde.github.io/kinetic-studio/examples/cascade.kinetic) · [Film camera](https://github.com/ThomasRohde/kinetic-studio/releases/download/v2.1.0/cascade-film.kinetic) |
| [Pavane · Five-bar xylophone](docs/xylophone.md) | [6.6 s](https://github.com/ThomasRohde/kinetic-studio/releases/download/v2.1.0/xylophone.mp4) | [Agent-built project](https://github.com/ThomasRohde/kinetic-studio/releases/download/v2.1.0/xylophone.kinetic)                                                                                   |

## Take a mechanism apart

| Try a fresh editable copy                                                                        | What to look for                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Metamorphosis · Kestrel](docs/metamorphosis.md)                                                 | Press **Space** near the survey pose. Inspect a mirrored wheel or change a linked lamp and watch its partner follow.                                                                          |
| [Aria · Blue hour](https://thomasrohde.github.io/kinetic-studio/?example=aria)                   | Fifteen glass marbles play a phrase in D. Click a brass strike in the sound lane, change the note and replay it.                                                                              |
| [Cascade · Marble lift](https://thomasrohde.github.io/kinetic-studio/?example=cascade)           | Five marbles, a four-vane lift, a geared crank and a release gate. Choose **Physics → Run**, select **Release gate**, enable **Only selected bodies** and click any contact to see it happen. |
| [Atlas · Planetary drive](https://thomasrohde.github.io/kinetic-studio/?example=atlas)           | Listen to the motor and teeth as you change the drive speed. Drag **Explode** while it runs, then select **Orbit carrier** to inspect the 4:1 reduction.                                      |
| [Meridian · Astronomical orrery](https://thomasrohde.github.io/kinetic-studio/?example=meridian) | Follow the moon around Earth as its parent circles the sun. This 24-second loop is deliberately silent.                                                                                       |
| [Tidal · Wave machine](https://thomasrohde.github.io/kinetic-studio/?example=tidal)              | Enable sound to hear eight vanes picked out of a wave of 45. Change a vane's phase, or edit the drive spindle's rotation keys.                                                                |

[![Atlas](public/examples/atlas.webp)](https://thomasrohde.github.io/kinetic-studio/?example=atlas)
[![Meridian](public/examples/meridian.webp)](https://thomasrohde.github.io/kinetic-studio/?example=meridian)
[![Tidal](public/examples/tidal.webp)](https://thomasrohde.github.io/kinetic-studio/?example=tidal)

All nine [mechanical examples](src/examples) are editable down to individual solids. FIELD UNIT, Metamorphosis, Aria and Cascade load portable projects built with public commands. In a physics project, **Space** plays the accepted take and **Run** recalculates the motion from its starting conditions. The [making of Cascade](docs/cascade.md) covers the drive ratio, simulation checks, camera work and soundtrack.

## Select first, then ask

Shift-click the three planet gears in Atlas, or press **B** and drag over their centers. The last part you picked is active. The inspector shows the scope of each edit. Use the menu next to **Find objects** to include descendants, select similar solids, isolate parts or save the group for later. Press **I** to pin a point on a surface.

> Make just the three selected planet gears polished copper in one edit. Keep the bores, pivots, geometry, motion, camera and my selection. Stop if my selection changes.

![Three selected planets with a copper finish and shared geometry in Atlas](docs/images/selection.png)

Press **M** for the material library. Apply a finish to the selected solids, link their values, or switch to **Images** and import a PNG, JPEG or WebP. The [image guide](docs/assets.md) covers paste, drop and moving work between browsers. [Mapping](docs/mapping.md) covers physical scale, seam handling and GLB export.

![Material library showing eighteen rendered finishes](docs/images/materials.png)

For a generated texture, use your host's authorized file picker or an adapter that can hand the image bytes to the page. A file path alone gives the page no access. The **Black walnut** finish uses the same [original image and prompt](docs/provenance.md) as Cascade.

## Make your own

1. Open the **Kinetic Studio** menu at top left and choose **New project**. Press **A** to add a gear. Scroll through **Object** to set teeth, module, height and bore. Click a metal swatch.
2. Select **Motion → Add motion → Spin**. Enter a speed in degrees per second, then press **Space**. Use **F** to frame the selected part. Drag to orbit, right-drag to pan and scroll to zoom.
3. Add a second gear. Set the gears' center distance to half their combined pitch diameters. Use **Gear mesh** on the driven gear to select a driver, tooth counts, mesh type and phase. A track sets angles. The designer places the shafts and checks clearance.
4. Pause and press the diamond beside a transform. Seek to a new time and move the keyed part. A vector key sets three axes together. In **Motion**, edit an easing curve, set a return or use separate axes for independent timing. Choose **Scene → Key camera** to record a shot.
5. Press **P** to present. Press **?** for shortcuts. Use the panel dividers to resize and the corner buttons to collapse or restore the panels.

You can also build from boxes, cones, cylinders, spheres, tubes, tori, extrusions and revolved profiles. Stack Boolean cuts, unions and intersections, bevels, shells and patterns. Choose **Source** for direct Sculta-Pipe editing. Applying source replaces the parameter form for that part. Undo restores it.

![Exploded Atlas and the motion inspector](docs/images/exploded.png)

## Work with your agent

Open a blank project in the local preview in a browser that exposes site tools. Keep this tab active. A green dot beside **WebMCP** means the page has registered its tools. Host permissions still apply. Try this in the host's own conversation.

> Discover Kinetic Studio with studio_describe. Read the planetary topic. In small, labeled edits, build a working planetary gearbox with a machined brass sun gear, three silver planets, a dark titanium ring housing and an open carrier. Start the sun early so I can watch. Add linked motion and an exploded view. Leave my selection alone. Compose a studio shot at the end and verify the ratio at two times.

Or select something in a running project and ask for a smaller change.

> Inspect my selection and tell me what drives it. Try a deeper bevel in geometry_eval first. If it passes, apply it without moving the camera or stopping the timeline. Show the resulting dimensions and whether the mesh is watertight.

Open **Activity → Agent calls** to follow the work and **Edit history** to undo or redo a change. A revision conflict asks the agent to read the scene again. An agent can undo its own latest edit but cannot rewind past your edit. You can cancel modeling, undo either author's work or disable site tools for the tab. Only grant access to agents you trust. A permitted agent can read project data, including source, and request a render. Exports open a review dialog.

### A gearbox built in ChatGPT's in-app browser

![Cobalt assembled and exploded at the same instant, captured with scene_capture](docs/images/cobalt.png)

The agent built **Cobalt** from a blank document through the live site tools. Both images show the same 29 solids at 2.55 seconds with different explode settings. [Download the editable project](https://raw.githubusercontent.com/ThomasRohde/kinetic-studio/main/docs/examples/Cobalt.kinetic.json) and choose **Kinetic Studio → Import project file**. Select the blue carrier and inspect its Sculta-Pipe source, then play the mechanism and drag **Explode**.

See the [agent guide](docs/agent-guide.md), [tool reference](docs/webmcp.md) and [host checks](docs/validation.md) for worked calls, audio and image transport and reproduction steps.

## Save and share

Autosave uses IndexedDB in this browser profile. **Save** records a checkpoint. **Open project** offers the checkpoint and previous autosave as separate recovery copies. **Save as** forks the project. Clearing site data or leaving a temporary profile can erase local work. Download a project file for important work.

| Export              | What travels                                                                                                                                                                                              |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Kinetic package** | A portable `.kinetic` file with the scene, original images and recordings, sound controls, mappings, sets, pins, physical inputs and accepted bake. Includes unused assets and metadata.                  |
| **Kinetic JSON**    | The editable scene for projects without images or recordings. Reads v1 through v4. New features can [promote an older scene](docs/format.md#versions-and-compatibility). Import opens a copy.             |
| **GLB**             | Visible geometry, hierarchy, material parameters, mapped images and camera at the playhead. The studio environment and custom surface shading stay in the editor.                                         |
| **Animated GLB**    | Full visible hierarchy, camera, adaptive animation sampling and baked constraint motion. See [interchange and conversion limits](docs/interchange.md).                                                    |
| **Game asset**      | Articulated and real-time GLBs, static environment, compatible motion-only clip, collision proxies or runtime ZIP.                                                                                        |
| **Sculta-Pipe**     | A static assembly recipe, with material overrides and composed transforms. Use `--scene` in Sculta. See [source limitations](docs/geometry.md#source-export) for multi-part scripts.                      |
| **PNG**             | Independently framed still without selection, grid or handles. Up to 4,096 pixels on an axis.                                                                                                             |
| **WAV**             | Stereo PCM at 44.1 or 48 kHz, 16 or 24 bit.                                                                                                                                                               |
| **Animation**       | MP4 with H.264 and AAC, or WebM with VP9/VP8 and Opus where supported. Choose the frame, range, quality, camera and optional sound. Check storage and encoder limits in [production](docs/production.md). |
| **Clearance study** | A JSON report of requested samples, measured results, exceptions and coverage.                                                                                                                            |

## Development

Use Node.js 24 and npm. A modern WebGL 2 browser is required. Serve over localhost or HTTPS for the browser APIs.

```sh
npm ci --ignore-scripts
npm run dev
```

Open the printed URL with the `/kinetic-studio/` path. For a production-shaped test run, stop any preview on port 5189 and run

```sh
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

The browser suite starts Vite preview automatically. Set `STUDIO_CHROME=chrome` to use installed Chrome or `STUDIO_URL` to test an existing deployment. Use a disposable browser profile. These tests intentionally create projects, invoke site tools and download exports.

- [Simulation](docs/physics.md) covers body types, collision proxies, constraints, replay and recording.
- [Architecture](docs/architecture.md) covers transactions, rendering, resource ownership and browser storage.
- [Project format](docs/format.md) and [geometry guide](docs/geometry.md) document coordinates, constraints and limits.
- [Development and deployment](docs/development.md) covers the test matrix, Pages setup, source packaging and forks.
- [Validation and limitations](docs/validation.md) distinguishes kernel and adapter tests from live browser checks.

Rigid-body playback is for visual design. Check tolerances, load capacity and fabrication safety separately.

## License

Kinetic Studio is free software under [GPL-3.0-or-later](LICENSE), distributed without warranty. It bundles [Sculta](https://github.com/wrong-nebula/sculta) by wrong-nebula, [Rapier](https://rapier.rs/), [SDT](https://skat-vg.github.io/SDT/), [Three.js](https://threejs.org/), React, Lucide, Inter, Zod and Mediabunny. See the [complete notices](public/third-party.txt), [source downloads](https://thomasrohde.github.io/kinetic-studio/licenses.html) and [distribution notes](docs/development.md#source-and-licenses).
