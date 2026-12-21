# Kinetic Studio 2.2.0 · Articulation & Perception

[Watch METAMORPHOSIS](../public/examples/metamorphosis.mp4) · [Editable project](../public/examples/metamorphosis.kinetic) · [Upgrade an agent workflow](migration-2.2.md) · [Test record](validation-2.2.md)

[![The electric car, mid-lift and standing on two feet](images/kestrel.webp)](metamorphosis.md)

## Follow the wheels

Open **Examples → Metamorphosis** in 2.2. Switch on sound, then press **Home** and **Space** if paused. Twenty electric motors follow the moving parts. The jacks take the load, the front wheels move apart and the rear wheels rise to the shoulders. Drag to orbit during the lift. Pause at 11 seconds to inspect the grippers. The editable camera follows the whole assembly. The [22-second film](../public/examples/metamorphosis.mp4) cuts closer to the mechanisms.

## Build a pair, animate once

- Give a finish an ID and use it in the same batch. Instances can follow their source, take a local override or show the original Sculta materials. Mirror a solid around a local axis without a negative hierarchy scale.
- Key a full position, rotation, scale or camera vector. A scalar lane can take over one axis. Stagger mechanisms inside one forward interval, hold, then replay it in reverse. Choose cubic acceleration, anticipation, a settling stop or a custom Bézier.
- Light polished surfaces with long showroom reflections, dark edge lights or a warm studio. Adjust elevation, reflections, exposure and glow independently. The original lighting defaults still apply to existing documents.

## Inspect without moving the editor

- Request an annotated PNG sheet of up to twelve poses or angles. Use a temporary lens and frame the hinge while the operator watches the whole mechanism.
- Read group dimensions, test ground contact against a plane, then measure suspected collisions or gaps between named parts. Reports distinguish broad estimates from triangle tests. These are sampled diagnostics with [known limits](articulation.md#spatial-checks).
- Browse 300 compact hierarchy rows at a time. Follow motion drivers, review left/right sound bindings, read an activity strip or measure the mix. Dry-run up to 16 geometry definitions with separate results.
- Keep the same 18 site tools. The [host record](validation-2.2.md#host-compatibility) separates what the site registered from what each tested client could discover and use.

## Bringing an older project forward

Open a copy of your v1 or v2 file. A project can keep writing v2 until it needs a [v3 field](format.md#versions-and-compatibility). Save a backup before using those fields if collaborators still run 2.1. New instances follow their source finish when no assignment is specified. To reproduce the old default on creation, pass `material: null`.

[Performance and payload measurements](articulation-performance.md) · [Sources and licenses](development.md#source-and-licenses) · [2.1 Sound release](https://github.com/ThomasRohde/kinetic-studio/releases/tag/v2.1.0)
