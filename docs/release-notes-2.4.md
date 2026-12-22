# Kinetic Studio 2.4.0 · Living Worlds

[Open Studio](https://thomasrohde.github.io/kinetic-studio/) · [Open the independent player](https://thomasrohde.github.io/kinetic-studio/runtime/) · [Read the 2.3 notes](release-notes.md)

Living Worlds adds editable people, imported animated models, clothing, terrain, trees, wildlife and weather to the existing mechanical editor. Cameras, procedural sound, contact inspection, video and game exports use the scene timeline. The application remains local and browser based.

## Start here

Open [The Operator](https://thomasrohde.github.io/kinetic-studio/?example=operator). Enable sound and press **Space**. Pause at 14 s and select the engineer. Open **Contact check** and measure the 32-second action. Move the valve or change the engineer’s height, then repeat the same check. For a new project, open **Living** and choose the valve exercise.

| Editable production | What to inspect |
| --- | --- |
| [The Operator](../public/examples/operator.kinetic.json) · 32 s | Stair contacts, glove and rim, downstream response |
| [Field Station](https://thomasrohde.github.io/kinetic-studio/?example=field) · 42 s | Three clothed actors transfer a component at 11 s and engage the hoist at 14 s |
| [The Herd](https://thomasrohde.github.io/kinetic-studio/?example=herd) · 36 s | Individual gait, terrain contact and avoidance across 24 animals |
| [Reclamation · Highline](https://thomasrohde.github.io/kinetic-studio/?example=highline) · 78 s | An original abandoned cableway, a changing sky, wildlife and wind |

Highline is the public industrial woodland. The separate private machine production, its inputs, renders and exports remain local.

## Guides and compatibility

- [Characters, wardrobe, contacts and clips](living-people.md) · [Cabin fit](living-cabin.md) · [Recorded speech](living-voice.md)
- [Import, licensing and Blender](living-assets.md) · [Starter collection credits](../public/living/CREDITS.md) · [Optional local collection](living-collection.md)
- [Planting, wildlife and benchmarks](living-nature.md) · [Native WebMCP authoring record](living-native.md) · [Engineering ledger](living-ledger.md)

Studio reads project formats 1–5. Living scenes use format 5. Keep a portable copy before editing with a newer version. Older editors cannot open format 5. Use **Export → Project** for editable backups with original files, including hidden content, recordings and private metadata. Review **Asset rights** before sharing. The new **File and projects → Project files & recovery** panel checks local files and matches missing originals by SHA-256. It requires an intact scene document and the exact missing bytes. It opens a separate copy. Keep independent backups.

Use **Export → Game** for a runtime GLB or bundle. Open it in the player, enable the authored camera and try the actor and mechanism controls. Animation-only clips require a compatible rig. Review the export warnings. Wind, interactivity and camera cuts use player metadata. For precise contact work test 120 Hz for people and 240 Hz for wildlife and verify the exported motion independently.

## Known limitations and 2.4.1 priorities

- Long or dense scenes can exceed the 100 ms interaction target, particularly for selection and moving linked equipment. Some cold cuts stall. Measure on the target device and use the explicit preview quality controls.
- Imported rigs need a reviewed joint map and calibrated grip markers. A marker can align while the skin misses the surface. Foreign fingers and facial channels need separate setup. Clothing patterns fit the native body family. Arbitrary garment conversion is outside this release.
- Fabric uses simplified colliders. Check extreme poses for local breakthrough. Contact checks sample an interval and do not certify continuous clearance, ergonomics or safety. Collision exports can represent initial envelopes.
- The host file chooser timed out during in-app testing. The optional local collection and ordinary Chrome import were tested separately. The newest exact-file recovery panel needs wider field coverage, especially damaged companion sets and low-storage devices.
- The player and editor have different lighting and detail budgets. Camera-driven wind, contact shadows and procedural materials need visual review in third-party viewers. The 4K excerpt decoded completely even when real-time preview dropped frames.

Keep these items in the 2.4.1 follow-up. For deployment, use the [licence and corresponding source page](https://thomasrohde.github.io/kinetic-studio/licenses.html).
