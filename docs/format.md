# Kinetic Studio project format

## Versions and compatibility

The portable scene is UTF-8 JSON. **Export → Project** writes `.kinetic.json` without registered images or recordings. With assets, it writes one `.kinetic` file containing the JSON and all original bytes. The [binary envelope](assets.md#binary-package-v1) stays at version 1. The reader also accepts plain scene JSON in a `.kinetic` file, as used for Kestrel.

| Input | What Studio 2.3 reads and saves                                                                                                                                                                                          |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| v1    | Opens as v2, preserving the original node IDs, poses, tracks, materials, lens, light and selection. Later sections such as assets and physics are invalid in v1.                                                         |
| v2    | Remains v2 on ordinary edits. Existing instance assignments, including explicit null, keep their original appearance. Sound, images and physics can all remain in v2.                                                    |
| v3    | Adds single-copy named finishes, inherited assignments, local reflection, vector keys, new curves, return timing and optional lighting fields. Reading requires Studio 2.2 or newer.                                     |
| v4    | Adds linked assemblies, attachments, constraints, region finishes, procedural surfaces, shading, production lighting, friction, shots, bookmarks and game data. Also required above 4,000 nodes or 4,000 named finishes. |

A batch introducing any v3 field or defining a named material promotes the whole document atomically. During promotion each equal set of v2 `material.shared` records becomes one definition and its users take references. Conflicts fail before commit. Removing the last new field keeps v3. Undo across the promotion recovers the prior document. Earlier editors cannot open a v3 document. Keep an older copy for collaborators using 2.1. Editing the version number does not convert it.

A [v4 edit](migration.md) promotes an older project in that same transaction. The first write protects the previous working copy as **Original** when migrating. Browsing a stored project leaves its original bytes alone. The serializer orders object keys consistently. Source text and array order are significant. The authoritative [schema](../src/core/schema.ts) rejects unknown fields, invalid cross-references and incompatible version tags.

| 2.3 authoring data                        | Contract                                                                                                       |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Assembly definitions and occurrences      | [Master children, overrides, expansion and detachment](assemblies.md)                                          |
| Attachment and constraint graphs          | [Local anchors, solving order, cable and pulley paths](mechanics.md)                                           |
| Node regions, shading and project palette | [Binding order](material-regions.md), [crease normals](precision.md), [generator inputs](procedural-finish.md) |
| Source program                            | [Parameters, expressions and profiles](profiles.md) remain part of the editable text                           |
| Lighting and camera                       | [Quality and occlusion](render-quality.md), [shots and bookmarks](shots.md)                                    |
| Sound                                     | [Friction and motion controls](audio-production.md)                                                            |
| Runtime metadata                          | [Roles, interaction IDs, collision and named clips](interchange.md)                                            |

Job IDs, generated map pixels, clearance checkpoints, inspection lenses and application view counters stay outside the portable project.

Import assigns a fresh project ID and revision zero. Local saves are read on demand. The following fully specified example uses v2.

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

- `format` and `units` must match the example. Follow the version rules above. Unknown fields and unsupported versions are rejected. `revision` is a nonnegative safe integer.
- IDs are case-sensitive and match `^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$`. Nodes and motions each have a separate set of unique IDs. Names may repeat and contain 1–128 characters after trimming. The special motion target `$camera` is reserved.
- `nodes` is a flat ordered array. Every node has the fields shown on the pointer, plus an optional `sourceId`. `parentId: null` places a node at the root. Parents may occur after their children. Hiding a parent hides its subtree. `selection` contains distinct node IDs, with the active item last.
- Coordinates are right-handed and Z-up. Distances use millimetres, angles use degrees, time uses seconds. Each transform is local to the parent. The local matrix for column vectors is `T(position) T(pivot) R_XYZ(rotation) S(scale) T(-pivot)`. XYZ is the Three.js Euler order. A child's world matrix is its parent's world matrix times the child's local matrix.
- The pivot is a point in the untransformed part. In the example, `position + pivot` is the world origin. At 1.5 seconds the box centre has moved from `[18, 0, 0]` to `[0, 18, 0]` while the pivot stays put. Scaling and rotation also affect children. Reparenting retains the local transform.
- `camera` uses world-space position and target, a `perspective` or `orthographic` projection and a field angle of 5–150 degrees on the shorter viewport dimension. The camera must start away from its target. `lighting` controls stage intensity (0–20), azimuth, background and shadows. Colours use six-digit sRGB hex.
- `timeline` holds duration (0.01–86,400 seconds), integer frame rate (1–240) and loop preference. An optional `loopRange: [start, end]` in seconds must span at least 20 ms within the timeline. Set it to `null` to restore the full range. The range restricts looping playback only. Playhead, playback speed, playing state and the live explosion preview stay in the current session.

### Lighting

The v2 fields `intensity`, `azimuth`, `background` and `shadows` retain their meaning. In v3, `environment` is one of `studio` (default), `showroom`, `darkRim` or `warm`. The optional key `elevation` is in degrees from 0 to 89. The original light slope applies when omitted. `envIntensity` (0–20) defaults to 0.94 times intensity. `exposure` (0.05–5) defaults to 1.02.

The optional `bloom` object requires `enabled`. Its `strength` is 0–1.5 (default 0.26) and `threshold` is 0.1–16 (default 1.5) in linear light. A lighting patch replaces the supplied bloom object. The stored recipe survives devices without the HDR path. See [visual limits](architecture.md#rendering-and-photography).

## Solids, groups and instances

| Node definition                                | Meaning                                                                                                                                                  |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `geometry: null`, no source                    | Group. Its transform and visibility apply to all its children.                                                                                           |
| Geometry object, no source                     | Solid. It may have children of its own.                                                                                                                  |
| `geometry: null`, `sourceId` points to a solid | Linked instance. Edits to the source geometry regenerate all its instances. Each instance has its own hierarchy, pose, animation, visibility and finish. |

A linked part must point directly to the owning solid. Detach it by giving it a copy of the definition and setting `sourceId` to `null` in the same update. Do this before removing a source that has surviving instances.

### Finishes and inheritance

The snapshot always carries a nullable `material` on each node. A local material has `color`, `metalness` and `roughness`, with both numeric channels in [0, 1]. A whole-node assignment covers every part without a higher-priority [named override](material-regions.md). Material linkage and geometry linkage are independent.

| On a node in v3 or v4                   | Meaning                                                                                                                    |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `material: null` alone                  | Retain all native Sculta submesh materials. This includes an instance with an explicitly null assignment.                  |
| `material: {...}`                       | Local finish. The node can still reference another solid's shape.                                                          |
| `material: null, materialId: "satin"`   | Read the unique entry with `shared: "satin"` in the top-level `materials` array. The array can include unused definitions. |
| `material: null, inheritMaterial: true` | On a direct instance, follow the owner's current assignment including local, linked or native finishes.                    |

For commands, provide only one assignment field at a time. On **create**, omission on an owner means native, while omission with `sourceId` means follow. In an **update**, omission preserves the assignment. A sparse `patch.material` detaches and edits the current resolved finish. `patch.materialId: null` keeps a local snapshot, `patch.material: null` reveals Sculta, and `patch.inheritMaterial: true` resumes following. Unlinking the geometry of a follower keeps its effective finish. Define a finish before copying or patching its value. Direct ID references resolve against the final batch.

Use `op: "material"` to define up to 12,000 named finishes. Replacing an existing one requires `replace: true` and supplies the whole definition. Use `op: "finish"` to assign a definition by `materialId` to several solids. `removeMaterial` requires all references to have been removed or reassigned by the end of the batch. Unused definitions still retain their images. See the [editing contract](webmcp.md#finishes-and-image-transport).

### Reflection

An optional `mirror` of `x`, `y` or `z` negates that local coordinate about zero before applying the node's pose. It reflects the solid, including nested Sculta geometry. Its pivot, children and authored transform remain in the original node frame. Each instance chooses its own reflection of the owner's unreflected geometry. Only solids and instances can mirror. Use `mirror: null` in an update to clear it. A mesh collider follows the solid. Check and refit manually placed primitive colliders and inspect invalidated pins after a change.

### Surface maps

A finish can also carry `maps` keyed by `baseColor`, `normal`, `roughness`, `metalness`, `ao`, `emissive` or `opacity`, with registered image IDs as values. Its optional `mapping` sets projection, axis, size, offset, rotation and reflected repeat. Additional scalars control coat, opacity, transmission, refraction, image mix, relief, AO and emission. Matching `shared` IDs require equal definitions. A normal patch to one part detaches it. A linked edit updates the whole named finish. See [mapping](mapping.md) and [image metadata](assets.md#project-format).

Primitive kinds are `box`, `sphere`, `cylinder`, `cone`, `pipe`, `torus`, `gear`, `extrude` and `revolve`. Extrusions use XY profiles and revolutions use pairs of radius and Z. Optional `operations` run in order. They support bevel, shell, linear or radial patterns and union, subtract or intersect with a primitive operand. For direct Sculta-Pipe use `{ "kind": "source", "source": "hub = cyl(8, 3)" }`. Add `"scene": true` for a multi-part Sculta scene. The resulting mesh instances retain their relative transforms inside one studio node.

## Evaluating motion

[`evaluate`](../src/core/motion.ts) takes the document, a time and an optional explosion amount. The same inputs produce the same pose regardless of playback direction or previous seeks. No expression in the file executes JavaScript.

Each motion has an `id`, a `targetId`, a `kind` and an `enabled` flag that defaults to true. Angular motions default to the Z axis and phase zero. A driven motion reads the source's evaluated local rotation on `sourceAxis`, which defaults to the target `axis`. Parent motion is applied when composing world transforms.

| Kind        | Effect                                                                                                                                                                                                                           |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `keys`      | Sets absolute components of `position`, `rotation` or `scale`. For `$camera`, use `cameraPosition` or `cameraTarget` in world coordinates.                                                                                       |
| `spin`      | Adds `speed * time + phase` to the rotation. Speed is degrees per second.                                                                                                                                                        |
| `oscillate` | Adds a sinusoid of the given `amplitude`, `frequency` in Hz and angular `phase`. Its `property` is rotation by default, or position.                                                                                             |
| `link`      | Adds the angle of `sourceId` multiplied by a signed `ratio`, plus phase.                                                                                                                                                         |
| `gear`      | Uses `sourceTeeth / teeth`, reversing direction unless `internal` is true. Optional `carrierId` measures both gears relative to a rotating carrier. Descendants inherit carrier rotation, including through grouping nodes.      |
| `crank`     | Moves a slider along the target axis. For crank angle plus phase θ, radius r and rod length L ≥ r, the added distance is `r cos(θ) + sqrt(L² − r² sin²(θ)) − L`.                                                                 |
| `orbit`     | Rotates the position around a parent-space `pivot` at the given speed and phase. The part retains its orientation.                                                                                                               |
| `explode`   | Adds a fraction of `offset` in parent space. Supply both `start` and `end` for a smooth timed separation. An untimed track stays assembled until previewed. The preview amount in [0, 1] overrides all enabled explosion tracks. |

### Channels, curves and return timing

Use strictly increasing times in seconds. A scalar lane needs `axis` and numeric values. A vector lane omits `axis` and uses three numbers on every key. Each target and property gets at most one vector lane and one lane per axis, counting disabled tracks. A vector supplies the base. Enabled scalars replace only their own components, irrespective of creation order. Each lane uses its own clock. Drivers evaluate before followers, including hidden drivers. The evaluator applies additive motions after keys, then orbits in document order and finally explosion offsets.

Interpolate the raw XYZ Euler angles in degrees. A Z change from 10 to 730 makes two complete turns. A change from 350 to 10 takes the long negative turn. Use 370 for the short positive move. Colors and quaternions are outside this key type.

The left key chooses how the normalized interval progresses. Vectors use the same progress for each component. First and last values hold outside the keys. See [the evaluator](../src/core/keys.ts) for exact arithmetic.

| `interpolation`                  | Progress                                                                                                                                              |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `linear`, `step`, `smooth`       | Constant rate (default), hold until the next key, or cubic smoothstep.                                                                                |
| `easeIn`, `easeOut`, `easeInOut` | Cubic acceleration, cubic braking or equal half-intervals of both.                                                                                    |
| `backIn`, `backOut`              | Anticipate with `u²(2.35u − 1.35)`, or reflect that curve about the midpoint for overshoot.                                                           |
| `settle`                         | Smooth segments reaching 105.5% at 68%, 98.8% at 87%, then 100%.                                                                                      |
| `bezier`                         | Supply `bezier: [x1,y1,x2,y2]` on the key. X controls are 0–1 and Y controls −2–3. Time is inverted by bisection. The controls alone imply this mode. |
| `spline`                         | One smooth curve through consecutive `spline` keys. Speed and acceleration are continuous. It meets a `linear` neighbour at the same speed.           |

Scale including interior extrema must remain in [0.00001, 10000]. The reader rejects mixing scalar and vector keys in one lane.

```json
{
  "kind": "keys",
  "id": "open",
  "targetId": "arm",
  "property": "rotation",
  "keys": [
    { "time": 0, "value": [0, 0, 0], "interpolation": "easeInOut" },
    { "time": 4, "value": [0, 0, 90] }
  ],
  "pingPong": { "hold": [4, 6], "returnEnd": 10 }
}
```

For this track, set the timeline to at least 10 seconds and replace any Z key if the vector should control Z. `pingPong` maps absolute time onto one forward interval. Require `start < hold[0] ≤ hold[1] < returnEnd`. Start defaults to zero. All authored keys must fall within the forward interval from start through the first hold time. The end pose holds through the second hold time, then the whole interval runs backwards at a constant time ratio. Outside this sequence the first pose holds. Reuse the same timing on staggered lanes to reverse their order. A timeline loop repeats the sequence. A seek or key recorded during the return uses the corresponding forward time.

## Optional authoring sections

- `fits` holds up to 256 records with `id`, two different parts `a` and `b`, `kind` (`pin`, `slide`, `press` or `mesh`) and the permitted `overlap` in mm. It needs version 4. See [intended fits](articulation.md#intended-fits).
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
      {
        "targetId": "arm",
        "profile": "bells",
        "note": "D5",
        "gain": -6,
        "bindings": [{ "kind": "tick", "interval": 90, "axis": "z" }]
      }
    ],
    "mix": { "gain": -2, "room": 0.25, "spatial": 0.9, "seed": 1703 }
  }
}
```

Add the section to the example above using its actual part ID. The [sound schema](../src/sound/schema.ts) validates 256 source IDs, 64 shared profiles, eight bindings per source, optional recording trims and mix parameters. A profile holds only a voice. Local fields override it. Omit a local field to inherit it. Commands distinguish clearing an override with `null` from leaving it alone. Removing a part also removes references from sound bindings. In-use profiles and media must first be detached.

### Machine sound, places and soundtracks

A trigger binding can hold `voice` and `tension`. A source can hold `send`. The mix can hold `space`, `perspective` and `reference`. `sound.tracks` holds up to eight recordings with `id`, `assetId`, `at`, `start`, `end`, `gain`, `fadeIn`, `fadeOut`, `duck` and `mute`. Each of these promotes the document to version 4. The nested sound version stays 1. A project without them keeps its version and its sound.

`physics.bake.acoustic` has its own version 1 with a pair table, packed observations and explicit overflow. See [field units and storage limits](physics-sound.md). Old recordings lacking this section retain their poses. Run and accept a new take to capture pressure and velocity. Changing sound alone preserves both sections. Live preview IDs, speaker activation, tool sharing permission, decoded samples, worker outputs and undo history are transient.

## Commands, history and recovery

A project is a complete snapshot. [WebMCP commands](webmcp.md) and editor actions can use shorter inputs because `create` supplies identity transforms, visibility and finish defaults. Applying this batch to the original pointer creates a copy five millimetres higher. It follows the original finish and turns in reverse.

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

- The UTF-8 scene document and normalized compact snapshot must fit within 16 MiB. A document supports 12,000 nodes, 8,000 motions, 4,096 keys per track and up to 64 levels in each of the hierarchy and driver graphs. Both graphs must be acyclic, even for disabled tracks. A batch contains 1–1,000 commands.
- A source definition accepts up to 131,072 UTF-16 code units. A primitive accepts up to 32 operations and 2,048 combined pattern copies. The modeling and rendering stages can reject excessively large or invalid results.
- Bake or reset an active simulation preview before exporting anything except a PNG. A short bake holds its last pose. The editable document preserves the physical initial conditions. Still exports sample the playhead. Animated exports sample the accepted recording alongside authored tracks.
- [WAV and video export](audio-export.md) render a complete pass or a selected time range with the authored camera path or a fixed camera. GLB has no Studio audio track.
- [Animated interchange](interchange.md) converts visible geometry to Y-up metres, with its materials and camera. Potential local motion writers and their inputs drive adaptive sampling. Requested fps, authored keys, extrema, returns, bracketed steps, bakes and bounded angular travel set the initial grid. Quaternion continuity and fit tolerances preserve fast turns. Inherited motion follows the hierarchy. Float32 storage and linear interpolation limit fidelity. A supplied explosion preview stays fixed during sampling.
- Set the GLB aspect to match the output gate. Core glTF holds one lens. The [runtime player](runtime.md) also reads animated lens metadata. Studio lighting, modeling recipes and solver definitions remain in the project. [Production preflight](production.md) reports workload, baking and feature limits for the chosen profile.
