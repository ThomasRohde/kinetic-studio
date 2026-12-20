# Kinetic Studio 2.0.0

[Launch Cascade](https://thomasrohde.github.io/kinetic-studio/?example=cascade) · [Film](https://thomasrohde.github.io/kinetic-studio/examples/cascade.mp4) · [Editable machine](https://thomasrohde.github.io/kinetic-studio/examples/cascade.kinetic) · [Validation](validation.md)

## A shared selection

Select the planet gears in Atlas, keep playback running and ask an agent to finish just those parts. A selection stamp protects your choice while a command is being prepared. The multi-object inspector shows mixed values, target counts and a choice of pivots. **B** selects across projected centers. **I** places a surface pin. Named sets bring a group back in one click.

## Materials you can carry with the project

Press **M** for eighteen rendered presets and your project's image browser. Drop an image onto a channel, reuse it across instances and set grain or pattern size in millimetres. Copy a finish or link it to edit several parts at once. The new [portable package](assets.md) includes the original bytes. GLB export includes mapped materials. See [projections and export trade-offs](mapping.md).

## Motion and contact

Use **Physics** to assign fixed, moving or dynamic bodies, construct compound proxies and add a hinge or slider. Simulate, review a contact, inspect the outlines, rerun and bake. The timeline displays each recorded trajectory. Original driving relationships and starting poses remain editable. [Cascade](cascade.md) combines all three motion types in one machine.

## Site tools

The twelve previous tool names remain available. **material_apply**, **asset_import** and **simulation_control** join them. Inspect shared geometry, finishes, pins, contacts, images and recorded motion with compact paged results. A [file-capable client](../scripts/transfer-image.mjs) can pass authorized bytes directly. A chat-only client can open the import UI and wait for the user. Outbound capture and inbound transfer are independent capabilities. See [host prompts](agent-guide.md#two-host-prompts) and the [tool reference](webmcp.md).

## Upgrading from 1.x

Open original JSON projects directly. Import creates a new local copy. Version 2 writes an updated scene document and uses a binary container when images are present. Preserve an original file if you need to open it again in an older editor. Keep portable backups before clearing site data. Close older studio tabs if the browser reports a blocked storage upgrade.

Simulation supports bounded rigid bodies for visualization. Physical analysis, gear-tooth contact, general scene collision certification, animated image textures, topology-level references, arbitrary URL fetching and built-in generation services remain outside this release. Browser video export is silent. The example movie has its own synthesized soundtrack.
