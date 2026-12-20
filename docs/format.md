# Kinetic Studio project format v2

The scene is UTF-8 JSON. **Export → Project** writes `.kinetic.json` for a scene without images or audio. When an image or recording is registered it writes a single `.kinetic` file with that JSON and all original bytes. See the [package layout and validation](assets.md#binary-package-v1). The binary container version (1) is independent of the scene version (2).

The reader accepts an original v1 JSON project, upgrades its version in memory and preserves its nodes, transforms, motion, materials, IDs, camera, lighting and selection. No image, physics, pin or selection-set fields are required. The v1 reader path rejects those new sections. Import gives the copy a new project ID and resets its revision. Existing browser saves are read on demand. Keep a v1 backup for older versions of the application. New saves and exports use v2.

Save the example below as `pointer.kinetic.json` and import it to see a brass arm sweep about its left end once every six seconds. The file contains the authoring data needed to rebuild the scene locally, including Sculta source when present.

```json
{
  "format": "kinetic",
  "version": 2,
  "units": "mm",
  "id": "pointer-project",
  "name": "Brass pointer",
  "revision": 0,
  "nodes": [
    {
      "id": "arm",
      "name": "Pointer",
      "parentId": null,
      "visible": true,
      "position": [18, 0, 0],
      "rotation": [0, 0, 0],
      "scale": [1, 1, 1],
      "pivot": [-18, 0, 0],
      "geometry": {
        "kind": "box",
        "width": 40,
        "depth": 6,
        "height": 3,
        "operations": [{ "kind": "bevel", "width": 0.6 }]
      },
      "material": { "color": "#ce8e45", "metalness": 0.84, "roughness": 0.29 }
    }
  ],
  "motions": [
    {
      "id": "sweep",
      "kind": "spin",
      "targetId": "arm",
      "enabled": true,
      "axis": "z",
      "phase": 0,
      "speed": 60
    }
  ],
  "camera": {
    "position": [45, -90, 110],
    "target": [0, 0, 0],
    "projection": "perspective",
    "fov": 36
  },
  "lighting": { "intensity": 1, "azimuth": 35, "background": "#1b2029", "shadows": true },
  "timeline": { "duration": 6, "fps": 30, "loop": true },
  "selection": []
}
```

[Document and command schemas](../src/core/schema.ts) define the fields and defaults. [Geometry schemas](../src/geometry/schema.ts) define the shape variants. Use [`parseDocument`](../src/core/document.ts) to check a string or object, including cross-references, and `serializeDocument` to produce compact JSON. The modeling worker verifies the solids when the project opens. A syntactically valid definition can still fail a geometric operation.

## Identity and coordinates

- `format`, `version` and `units` must match the example. The reader rejects unknown fields and unsupported versions. `revision` is a nonnegative safe integer.
- IDs are case-sensitive and match `^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$`. Nodes and motions each have a separate set of unique IDs. Names may repeat and contain 1–128 characters after trimming. The special motion target `$camera` is reserved.
- `nodes` is a flat ordered array. Every node has the fields shown on the pointer, plus an optional `sourceId`. `parentId: null` places a node at the root. Parents may occur after their children. Hiding a parent hides its subtree. `selection` contains distinct node IDs, with the active item last.
- Coordinates are right-handed and Z-up. Distances use millimetres, angles use degrees, time uses seconds. Each transform is local to the parent. The local matrix for column vectors is `T(position) T(pivot) R_XYZ(rotation) S(scale) T(-pivot)`. XYZ is the Three.js Euler order. A child's world matrix is its parent's world matrix times the child's local matrix.
- The pivot is a point in the untransformed part. In the example, `position + pivot` is the world origin. At 1.5 seconds the box centre has moved from `[18, 0, 0]` to `[0, 18, 0]` while the pivot stays put. Scaling and rotation also affect children. Reparenting retains the local transform.
- `camera` uses world-space position and target, a `perspective` or `orthographic` projection and a field angle of 5–150 degrees on the shorter viewport dimension. The camera must start away from its target. `lighting` controls stage intensity (0–20), azimuth, background and shadows. Colours use six-digit sRGB hex.
- `timeline` holds duration (0.01–86,400 seconds), integer frame rate (1–240) and loop preference. An optional `loopRange: [start, end]` in seconds must span at least 20 ms within the timeline. Set it to `null` to restore the full range. The range restricts looping playback only. Playhead, playback speed, playing state and the live explosion preview stay in the current session.

## Solids, groups and instances

| Node definition                                | Meaning                                                                                                                                                  |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `geometry: null`, no source                    | Group. Its transform and visibility apply to all its children.                                                                                           |
| Geometry object, no source                     | Solid. It may have children of its own.                                                                                                                  |
| `geometry: null`, `sourceId` points to a solid | Linked instance. Edits to the source geometry regenerate all its instances. Each instance has its own hierarchy, pose, animation, visibility and finish. |

A linked part must point directly to the owning solid. Detach it by giving it a copy of the definition and setting `sourceId` to `null` in the same update. Do this before removing a source that has surviving instances.

A material applies to the solid on that node. `null` keeps the materials generated by Sculta. An override has `color`, `metalness` and `roughness`, with both numeric channels in [0, 1].

A finish can also carry `maps` keyed by `baseColor`, `normal`, `roughness`, `metalness`, `ao`, `emissive` or `opacity`, with registered image IDs as values. Its optional `mapping` sets projection, axis, size, offset, rotation and reflected repeat. Additional scalars control coat, opacity, transmission, refraction, image mix, relief, AO and emission. Matching `shared` IDs require equal definitions. A normal patch to one part detaches it. A linked edit updates the whole named finish. See [mapping](mapping.md) and [image metadata](assets.md#project-format).

Primitive kinds are `box`, `sphere`, `cylinder`, `cone`, `pipe`, `torus`, `gear`, `extrude` and `revolve`. Extrusions use XY profiles and revolutions use pairs of radius and Z. Optional `operations` run in order. They support bevel, shell, linear or radial patterns and union, subtract or intersect with a primitive operand. For direct Sculta-Pipe use `{ "kind": "source", "source": "hub = cyl(8, 3)" }`. Add `"scene": true` for a multi-part Sculta scene. The resulting mesh instances retain their relative transforms inside one studio node.

## Evaluating motion

[`evaluate`](../src/core/motion.ts) takes the document, a time and an optional explosion amount. The same inputs produce the same pose regardless of playback direction or previous seeks. No expression in the file executes JavaScript.

Each motion has an `id`, a `targetId`, a `kind` and an `enabled` flag that defaults to true. Angular motions default to the Z axis and phase zero. A driven motion reads the source's evaluated local rotation on `sourceAxis`, which defaults to the target `axis`. Parent motion is applied when composing world transforms.

| Kind        | Effect                                                                                                                                                                                                                           |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `keys`      | Sets one absolute axis of `position`, `rotation` or `scale`. For `$camera`, use `cameraPosition` or `cameraTarget`.                                                                                                              |
| `spin`      | Adds `speed * time + phase` to the rotation. Speed is degrees per second.                                                                                                                                                        |
| `oscillate` | Adds a sinusoid of the given `amplitude`, `frequency` in Hz and angular `phase`. Its `property` is rotation by default, or position.                                                                                             |
| `link`      | Adds the angle of `sourceId` multiplied by a signed `ratio`, plus phase.                                                                                                                                                         |
| `gear`      | Uses `sourceTeeth / teeth`, reversing direction unless `internal` is true. Optional `carrierId` measures both gears relative to a rotating carrier. Descendants inherit carrier rotation, including through grouping nodes.      |
| `crank`     | Moves a slider along the target axis. For crank angle plus phase θ, radius r and rod length L ≥ r, the added distance is `r cos(θ) + sqrt(L² − r² sin²(θ)) − L`.                                                                 |
| `orbit`     | Rotates the position around a parent-space `pivot` at the given speed and phase. The part retains its orientation.                                                                                                               |
| `explode`   | Adds a fraction of `offset` in parent space. Supply both `start` and `end` for a smooth timed separation. An untimed track stays assembled until previewed. The preview amount in [0, 1] overrides all enabled explosion tracks. |

Keys are strictly increasing by time, with one track per target, property and axis. The left key selects `linear` (default), `smooth` (cubic smoothstep) or `step` interpolation. Values hold before the first and after the last key. Angles can pass through several turns. After the absolute keys, the evaluator applies additive motions, then orbits in document order, then explosion offsets. It evaluates drivers before followers, including hidden drivers.

## Optional authoring sections

- `selectionSets` holds up to 128 records with `id`, `name` and ordered, nonempty `ids`. The current `selection` remains distinct from saved sets. The editor keeps a separate selection revision in memory. A new session establishes a fresh precondition.
- `pins` holds up to 256 records. Each has `id`, `name`, `targetId`, local `point` in mm, local `normal` and the placement `camera`. The viewer computes world point and inverse-transpose normal from the sampled pose. A regenerated shape may set `invalidated: true`. Replace that pin before using the location again.
- `assets` is a manifest for verified images and recordings within the [shared budgets](assets.md#limits). Durable references use IDs. Each entry has a SHA-256 digest. The binary data lives in IndexedDB or the [portable package](assets.md). JSON with a nonempty manifest alone cannot restore a project in a new profile.
- `physics` stores `enabled`, `gravity`, `hz`, `bodies`, `joints` and an optional `bake`. See [physics](physics.md) and the [schema](../src/physics/schema.ts). The bake has `hz`, `steps` and one `{targetId,values}` track per dynamic body. Each values array has `7 × (steps + 1)` finite numbers in local XYZ millimetres and quaternion XYZW order. It includes the authored starting pose. A validated recording is animation data, with no executable behavior. Recompute it to verify the contacts. Raw preview IDs, velocities reported by the solver and contact reports stay in the session.

### Sound in 2.1

The outer JSON remains version 2. Legacy version 1 loads as version 2 without new sections. A version 2 document from Studio 2.0 needs no conversion. A missing `sound` or empty source list is silent. New optional fields require a 2.1 reader. Keep a separate copy for older applications. Opening a file creates a fresh project identity.

```json
{
  "sound": {
    "version": 1,
    "profiles": [{ "id": "bells", "preset": "brass", "brightness": 0.6 }],
    "sources": [
      { "targetId": "arm", "profile": "bells", "note": "D5", "gain": -6, "bindings": [{ "kind": "tick", "interval": 90, "axis": "z" }] }
    ],
    "mix": { "gain": -2, "room": 0.25, "spatial": 0.9, "seed": 1703 }
  }
}
```

Add the section to the example above using its actual part ID. The [sound schema](../src/sound/schema.ts) validates 256 source IDs, 64 shared profiles, eight bindings per source, optional recording trims and mix parameters. A profile holds only a voice. Local fields override it. Omit a local field to inherit it. Commands distinguish clearing an override with `null` from leaving it alone. Removing a part also removes references from sound bindings. In-use profiles and media must first be detached.

`physics.bake.acoustic` has its own version 1 with a pair table, packed observations and explicit overflow. See [field units and storage limits](physics-sound.md). Old recordings lacking this section retain their poses. Run and accept a new take to capture pressure and velocity. Changing sound alone preserves both sections. Live preview IDs, speaker activation, tool sharing permission, decoded samples, worker outputs and undo history are transient.

## Commands, history and recovery

A project is a complete snapshot. [WebMCP commands](webmcp.md) and editor actions can use shorter inputs because `create` supplies identity transforms, visibility and null fields. For example, applying this batch to the pointer places a linked copy five millimetres higher and drives it in reverse.

```json
[
  {
    "op": "create",
    "node": {
      "id": "echo",
      "name": "Counter pointer",
      "sourceId": "arm",
      "position": [18, 0, 5],
      "pivot": [-18, 0, 0]
    }
  },
  {
    "op": "motion",
    "motion": { "id": "reverse", "kind": "link", "targetId": "echo", "sourceId": "arm", "ratio": -1 }
  }
]
```

The [scene store](../src/core/store.ts) validates the whole candidate and stages generated assets before committing. A cancelled, invalid or stale edit leaves the previous scene intact. Every committed project edit, undo and redo advances the revision. Selection, manual camera navigation and playback can change independently. Explicit camera commands are undoable. If a batch and the user move the camera concurrently, the conflicting batch is rejected.

Undo and redo share a session budget of 80 entries and 64 MiB of estimated serialized snapshots. Opening another document clears both stacks. The browser's [local library](../src/projects/library.ts) keeps autosave, an explicit save checkpoint and a previous distinct copy when available. These copies, cached geometry, activity logs and undo stacks stay outside the portable file. Importing a file creates a fresh project ID at revision zero and preserves part and motion IDs. Download a project file before clearing site data or changing browsers.

## Limits and interchange

- The UTF-8 scene document and normalized compact snapshot must fit within 16 MiB. A document supports 4,000 nodes, 8,000 motions, 4,096 keys per track and up to 64 levels in each of the hierarchy and driver graphs. Both graphs must be acyclic, even for disabled tracks. A batch contains 1–1,000 commands.
- A source definition accepts up to 131,072 UTF-16 code units. A primitive accepts up to 32 operations and 2,048 combined pattern copies. The modeling and rendering stages can reject excessively large or invalid results.
- Bake or reset an active simulation preview before exporting anything except a PNG. A short bake holds its last pose. The editable document preserves the physical initial conditions. Still exports sample the playhead. Animated exports sample the accepted recording alongside authored tracks.
- [WAV and video export](audio-export.md) render a complete pass with the authored camera path. GLB has no Studio audio track.
- [GLB export](../src/render/glb.ts) converts the visible model to Y-up metres, with its materials and camera. A still captures the current pose. Animated GLB bakes transforms from zero through the duration at project fps, including a final partial frame. It interpolates between samples, so sharp steps and fast spins can lose detail. Raise the frame rate if a part turns 180° or more between samples. A supplied explosion preview stays fixed during sampling.
- GLB uses a square camera aspect and fixes orthographic magnification at the first pose. Studio lighting, helpers, modeling recipes and mechanical constraints stay in the project. Animated export requires measurable motion and allows up to 36,001 time samples and two million node samples. Unique geometry buffers are limited to 160 MiB.
