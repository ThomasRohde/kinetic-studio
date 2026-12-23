# Kinetic Studio 2.5.0 · Game Ready

[Open Gantry](https://thomasrohde.github.io/kinetic-studio/?example=gantry) · [Walkthrough](https://github.com/ThomasRohde/kinetic-studio/blob/v2.5.0/docs/game-ready.md) · [Measurements and limitations](https://github.com/ThomasRohde/kinetic-studio/blob/v2.5.0/docs/game-ready-evidence.md) · [Licenses and matching sources](https://thomasrohde.github.io/kinetic-studio/licenses.html)

A crane can travel while its hook moves independently. Use the same exported file to check where a player stands, measure the cabinet, operate a gate and run a separate Three.js application.

## What ships

- **Game export.** Choose balanced, low-draw or low-memory planning. Instance compatible repeats, preserve interactive owners and set warning or blocking budgets for levels and file size.
- **Game actions.** Save named masks for parts, assemblies, camera channels and imported deformation. Sample, reverse, layer and transition between actions from one editable project.
- **Inspect result.** Open a completed job, pick delivered geometry, compare levels, inspect proxies and bindings, fix the source with undo and keep the original artifact identifiable.
- **Three.js adapter.** Install a typed ESM package with a host Three 0.187.0 peer, a separate optional physics import, source and a [runnable consumer](https://github.com/ThomasRohde/kinetic-studio/tree/v2.5.0/adapter/consumer).
- **Authorized collection.** A local native WebMCP runner can collect a specific game, editable project or WAV job with checked ranges and SHA-256. Interactive review remains available. Discovery-first guidance continues to favor suitable reusable assets and editable precision work where needed.

## Start with the release files

Verify the downloads against `SHA256SUMS.txt`. Open `gantry.kinetic.json` in Studio, inspect `gantry.zip` in the [independent player](https://thomasrohde.github.io/kinetic-studio/runtime/) and use `gantry-options.json` to rebuild it. Install `kinetic-studio-three-2.5.0.tgz` from the release alongside Three, as shown in the [adapter guide](https://github.com/ThomasRohde/kinetic-studio/blob/v2.5.0/adapter/README.md). The package is distributed as a GitHub release asset under GPL-3.0-or-later. All corresponding source archives accompany the release.

## Production check

An isolated migration of *The Last Shift* completed the campaign, all ten waves, six repairs, three boards, ending and restart with assistance. A separate unassisted scoped shot hit a moving target. The original game and live site were left untouched. Measurements cover 22,799 pose comparisons, 2,800 collision corners, authorized delivery of all seven assets and 100 load/dispose cycles. No private game files are included.

The archived station used 1,649 model draws. Runtime batching in 2.4.1 already brought that to 155. Version 2.5 uses 160 and saves 24.97% of the optimized station's geometry bytes. In the actual game, on-scene geometry array buffers fell 57.10%. Some close views take more calls. See the [full measurements](https://github.com/ThomasRohde/kinetic-studio/blob/v2.5.0/docs/game-ready-evidence.md) before choosing a policy.

## Compatibility and remaining limits

- Existing projects can be opened directly. Keep the original file for older editors. Omit new options for the earlier single-take path. Re-export a previously merged owner before adding independent motion or material edits. A standalone delivery accepts one action at a time.
- Check every required extension. Set instancing off for a portable geometry export. Lighting, effects and wind can differ in other viewers. Detail variants can increase resident memory.
- The adapter was verified with Three.js 0.187.0. Install Rapier 0.21.0 separately for the optional physics import. Game logic, sound, input and rendering policy remain under application control.
- Delivery needs a compatible host and explicit permission. Reads are limited to 128 MiB per artifact and 48 KiB per chunk. Only the same retained result can resume. Large files and hosts without native transport retain interactive review. The hosted editor excludes the local collector bootstrap.
- Automated native journeys cover the protocol. They do not predict the behavior of every agent. Performance is hardware- and camera-dependent.
