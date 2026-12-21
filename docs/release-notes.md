# Kinetic Studio 2.3.0 · Production & Precision

[Open Studio](https://thomasrohde.github.io/kinetic-studio/) · [Release downloads](https://github.com/ThomasRohde/kinetic-studio/releases/tag/v2.3.0) · [Open a project from 2.2](migration.md) · [Explore the new machines](showcase.md) · [Work with an agent](agent-guide.md) · [Review the evidence](validation.md)

| ![Ice survey robot](../public/examples/field-unit.webp) | ![Service manipulator](../public/examples/rigger.webp) | ![Optical pyrometer](../public/examples/foundry.webp) |
| --- | --- | --- |
| [FIELD UNIT](field-unit.md) · A probe and two independently driven hands | [RIGGER](mechanics.md) · A winch, hydraulic arm and valve drive | [FOUNDRY](foundry.md) · An iris, meter and removable heat shield |

## Build one mechanism and reuse it

Define a group as a [linked assembly](assemblies.md). Change its master to update the copies. Give a particular occurrence its own mirror, phase, input, profile dimensions or surface assignments. Inspect references before deleting a master, or detach a copy for independent editing. The editor keeps long object and motion lists manageable with thousands of parts.

Author pivots, attachment points, aiming, two-bone inverse kinematics, telescoping cylinders, hoses, taut cables and pulley routes in [Motion](mechanics.md). Scrub backwards to check the solve. The route reports length, wrap and travel. These are geometric relationships. Load and stress calculations are outside the solver.

## Control the finish down to a single part

Use [profile helpers](profiles.md) to generate outlines from measurements. Check estimated work and jump to a problem line before committing. Adjust [smoothing and creases](precision.md) without retessellating the solid. Apply [named finishes](material-regions.md) to individual Sculta regions inside one source program.

In the [surface lab](procedural-finish.md), choose a material, set its scale, then compare new and worn surfaces. Keep the seed for repeatable scratches, paint chips and corrosion. [Lighting](render-quality.md) adds contact shadows, ambient occlusion and a choice of display curves. Existing documents retain their previous rendering by default.

## Investigate a clearance

Open [Inspect model](inspection.md) from the viewport shading menu. See a section, a wire overlay, material IDs or normal directions without reframing the live camera. In **Export → Clearances**, schedule a sampled study. Inspect both components, frame a result and recheck after a correction. Completed chunks can survive cancellation or reload when checkpoint storage is available. The coverage report lists what was measured and what remains unresolved.

## Deliver the production

- Compose and trim [shots](shots.md), reuse camera bookmarks and frame a movie for a fixed aspect ratio. Preview safe areas before committing to a render. Studio now streams long movies within codec, memory and storage budgets.
- Give cables, fabric, sliding metal and five other materials a [friction sound](audio-production.md). The offline mixer carries synthesis state between blocks and can render a ten-minute take within its workload limits. Kestrel retains its motor-only score.
- Export [sparse animation](interchange.md) with the full hierarchy or save a separate take for a compatible model. Bundle optimized geometry, levels of detail, selectable source IDs, game metadata and collision shapes. Test it in the [independent Three.js player](runtime.md).
- Start work in the background. Revisit **Export → Jobs** to inspect progress, cancel a job, retrieve a result again or free its storage. [Retention and delivery](production.md) describe which jobs can resume.

The unchanged LEVIATHAN test copy produced 78-second films with sound at 1080p24 and UHD24 and a complete animated GLB. In the independent viewer the full-detail runtime version retained all 640,486 triangles and reduced overview draw calls from 3,735 to 510. See the [paired measurements](interchange-evidence.md) for hardware, precision and culling costs. The reference machine stays private.

## Compatibility

The same eighteen [native WebMCP tools](webmcp.md) expose the new features through topics, queries and stamped transactions. A host controls approval and tool visibility. Use the export dialog to choose a destination. Browser support for WebMCP, codecs and storage varies.

Keep a portable copy before using new fields with an older collaborator. The [format](format.md) advances to version 4 when needed. A 2.2 reader cannot open v4. Existing projects can remain at their earlier version. See [migration and recovery](migration.md), [known limits](validation.md#limits-and-further-work) and the [2.2 release notes](release-notes-2.2.md).
