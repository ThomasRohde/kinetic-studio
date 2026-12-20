# Kinetic Studio

**A browser workbench for building and animating mechanisms, together with your agent.**

[Open Kinetic Studio](https://thomasrohde.github.io/kinetic-studio/) · [Start blank](https://thomasrohde.github.io/kinetic-studio/?new=1) · [Agent guide](docs/agent-guide.md) · [Validation](docs/validation.md)

![Atlas in Kinetic Studio. The selected sun gear is editable while the linked gear train runs.](docs/images/studio.png)

Kinetic Studio turns a recipe for a solid into a part you can move, finish and animate. Select a gear while the mechanism is running. Change its bore, add a bevel or ask your browser agent to fit a bridge. You can keep orbiting the last valid scene while Sculta evaluates the next edit in a worker.

Everything runs in your tab. Three.js renders the scene, Sculta WASM builds the solids, and a TypeScript motion evaluator computes every frame. In a WebMCP host, your existing agent gets 12 site tools. Manual editing works independently. There is no application server, sign-in or API key.

## Take a mechanism apart

| Try a fresh editable copy                                                                        | What to look for                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Atlas · Planetary drive](https://thomasrohde.github.io/kinetic-studio/?example=atlas)           | A brass sun, three silver planets, a fixed internal ring and an open carrier. Drag **Explode** while it runs, then select **Orbit carrier** to inspect the 4:1 reduction. |
| [Meridian · Astronomical orrery](https://thomasrohde.github.io/kinetic-studio/?example=meridian) | Follow the moon around Earth as its parent circles the sun. The periods are composed for a 24-second loop.                                                                |
| [Tidal · Wave machine](https://thomasrohde.github.io/kinetic-studio/?example=tidal)              | Scrub through the wave of 45 lacquered vanes. Change a vane's phase, or edit the drive spindle's rotation keys.                                                           |

[![Meridian](public/examples/meridian.webp)](https://thomasrohde.github.io/kinetic-studio/?example=meridian)
[![Tidal](public/examples/tidal.webp)](https://thomasrohde.github.io/kinetic-studio/?example=tidal)

Each [example](src/examples) is a series of public commands. The gallery starts with the same project document, modeling engine and animation system as a blank file. All three are editable down to the individual solids.

## Make your own

1. Open the **Kinetic Studio** menu at top left and choose **New project**. Press **A** to add a gear. Scroll through **Object** to set teeth, module, height and bore. Click a metal swatch.
2. Select **Motion → Add motion → Spin**. Enter a speed in degrees per second, then press **Space**. Use **F** to frame the selected part. Drag to orbit, right-drag to pan and scroll to zoom.
3. Add a second gear. Set the gears' center distance to half their combined pitch diameters. Use **Gear mesh** on the driven gear to select a driver, tooth counts, mesh type and phase. A track sets angles. The designer places the shafts and checks clearance.
4. To animate a transform, pause and press the diamond beside a property. Seek to a new time and move the keyed part. Drag diamonds to retime the motion, or enter exact values and interpolation in **Motion**. Choose **Scene → Key camera** to record a shot.
5. Press **P** to present. Press **?** for shortcuts. Use the panel dividers to resize and the corner buttons to collapse or restore the panels.

You can also build from boxes, cones, cylinders, spheres, tubes, tori, extrusions and revolved profiles. Stack Boolean cuts, unions and intersections, bevels, shells and patterns. Choose **Source** for direct Sculta-Pipe editing. Applying source replaces the parameter form for that part. Undo restores it.

![Exploded Atlas and the motion inspector](docs/images/exploded.png)

## Work with your agent

Open a [blank studio](https://thomasrohde.github.io/kinetic-studio/?new=1) in a browser that exposes site tools. Keep this tab active. A green dot beside **WebMCP** means the page has registered its tools. Host permissions still apply. Try this in the host's own conversation.

> Discover Kinetic Studio with studio_describe. Read the planetary topic. In small, labeled edits, build a working planetary gearbox with a machined brass sun gear, three silver planets, a dark titanium ring housing and an open carrier. Start the sun early so I can watch. Add linked motion and an exploded view. Leave my selection alone. Compose a studio shot at the end and verify the ratio at two times.

Or select something in a running project and ask for a smaller change.

> Inspect my selection and tell me what drives it. Try a deeper bevel in geometry_eval first. If it passes, apply it without moving the camera or stopping the timeline. Show the resulting dimensions and whether the mesh is watertight.

Open **Activity → Agent calls** to follow the work and **Edit history** to undo or redo a change. A revision conflict asks the agent to read the scene again. An agent can undo its own latest edit but cannot rewind past your edit. You can cancel modeling, undo either author's work or disable site tools for the tab. Only grant access to agents you trust. A permitted agent can read project data, including source, and request a render. Exports open a review dialog.

### A gearbox built in ChatGPT's in-app browser

![Cobalt assembled and exploded at the same instant, captured with scene_capture](docs/images/cobalt.png)

The agent built **Cobalt** from a blank document through the live site tools. Both images show the same 29 solids at 2.55 seconds with different explode settings. [Download the editable project](https://raw.githubusercontent.com/ThomasRohde/kinetic-studio/main/docs/examples/Cobalt.kinetic.json) and choose **Kinetic Studio → Import project file**. Select the blue carrier and inspect its Sculta-Pipe source, then play the mechanism and drag **Explode**.

See the [agent guide](docs/agent-guide.md), [tool reference](docs/webmcp.md) and [host checks](docs/validation.md) for worked calls, image transport and reproduction steps.

## Save and share

Autosave uses IndexedDB in this browser profile. **Save** records a checkpoint. **Open project** offers the checkpoint and previous autosave as separate recovery copies. **Save as** forks the project. Clearing site data or leaving a temporary profile can erase local work. Download a project file for important work.

| Export           | What travels                                                                                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Kinetic JSON** | Editable definitions, linked instances, tracks, pivots, colors, camera, lighting and selection. Local undo history and recovery copies stay in the browser. Import opens a new copy.       |
| **GLB**          | Visible geometry, hierarchy, material parameters and camera at the playhead. The studio environment and custom surface shading stay in the editor.                                         |
| **Animated GLB** | The same modeled scene with sampled transform animation. Choose sufficient fps for rapid rotation. Exact constraints, discontinuous steps and procedural definitions require project JSON. |
| **Sculta-Pipe**  | A static assembly recipe, with material overrides and composed transforms. Use `--scene` in Sculta. See [source limitations](docs/geometry.md#source-export) for multi-part scripts.       |
| **PNG**          | Viewport image without selection, grid or handles. Up to 4,096 pixels on an axis.                                                                                                          |
| **Animation**    | Silent MP4 (H.264) or WebM, depending on browser encoding support. One timeline pass at project fps, up to 1,800 frames.                                                                   |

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

- [Architecture](docs/architecture.md) covers transactions, rendering, resource ownership and browser storage.
- [Project format](docs/format.md) and [geometry guide](docs/geometry.md) document coordinates, constraints and limits.
- [Development and deployment](docs/development.md) covers the test matrix, Pages setup, source packaging and forks.
- [Validation and limitations](docs/validation.md) distinguishes kernel and adapter tests from live browser checks.

This is a kinematic modeling tool. Contact forces, tolerances, material strength and fabrication safety require separate engineering analysis.

## License

Kinetic Studio is free software under [GPL-3.0-or-later](LICENSE), distributed without warranty. It bundles [Sculta](https://github.com/wrong-nebula/sculta) by wrong-nebula, [Three.js](https://threejs.org/), React, Lucide, Inter, Zod and Mediabunny. See the [complete notices](public/third-party.txt), [source downloads](https://thomasrohde.github.io/kinetic-studio/licenses.html) and [distribution notes](docs/development.md#source-and-licenses).
