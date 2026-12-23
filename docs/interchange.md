# Animated GLB and game assets

## Game Ready additions

See the [complete Gantry workflow](game-ready.md), [WebMCP requests](webmcp.md#game-jobs) and [measured comparison](game-ready-evidence.md). Runtime and bundle modes already merged compatible rigid parts in 2.4.1. New options are opt-in. Existing documents and requests can omit them.

- Store up to 128 action definitions in `timeline.actions`. Supply distinct `actionIds` to an animated export. Without them, the export has one take, and the estimate lists the actions that are missing. A standalone clip takes one ID. The ordinary take remains available. Each selected ID maps to an `action_<id>` animation and an explicit mask in the model's action index. A bone or morph action needs a visual model. Set the standalone deformation clip window to its exact range. Collision carries eligible rigid channels.
- The [model types](../runtime/format.ts) distinguish the optional capability contract from the editable document and clip versions. Check required capabilities and glTF extensions first. The reader rejects unknown requirements. A bundle links the action index, model fingerprint, variants and entry hashes. Use a matching original model for an independent clip, including all frames needed by its masks.
- Use `optimization` to choose a policy, instancing and budgets. Inspect each level after encoding. A repeated rigid draw uses `EXT_mesh_gpu_instancing` with owner mapping. Preserve the instance index in a hit. For plain consumers request `instancing: "off"` and verify dependencies. Retain switches and sockets explicitly when later material or transform changes are expected. Open source triangles remain traceable through ranges on merged surfaces.
- The [schema](../src/interchange/schema.ts) defines the limits. Compare final geometry buffers, deliveries and actual visibility in the target application. A lower call count can increase submitted triangles at a close camera. The [player](runtime.md) and inspector use the same validated loader.

Keep the editable project as the source for geometry, finishes, constraints and sound. Use the export panel to make a presentation or runtime copy. Full detail is the default. Hidden branches stay out of the mesh, including children of hidden groups. A hidden driver can still affect a visible part.

## Choose a deliverable

| Choice                          | File              | Behavior                                                                                                 |
| ------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------- |
| Editable project                | Kinetic JSON      | Reopen the modeling recipes, materials, animation, physics, attachments and metadata in Studio.          |
| Static GLB                      | GLB               | The evaluated playhead and explode setting, with the full visible hierarchy.                             |
| Animated GLB                    | GLB               | Full visible hierarchy, camera and the complete timeline. A changing channel is required.                |
| Game asset · Full articulated   | GLB               | Each visible part keeps its own pivot and origin. This is the most flexible receiver for later clips.    |
| Game asset · Real-time          | GLB               | Merge compatible surfaces in rigid frames. Keep animated, semantic and independently addressable frames. |
| Game asset · Static environment | GLB               | Freeze the current pose, then batch for display. Animated tracks are omitted.                            |
| Game asset · Animation only     | Kinetic clip JSON | A take to apply to a compatible model. Includes rest pose, timing and compatibility data.                |
| Game asset · Collision          | GLB               | Fixed and moving proxies with shape records for engine integration.                                      |
| Game asset · Runtime bundle     | ZIP               | Full, medium, distant and collision GLBs, a manifest, instructions and a clip when motion exists.        |

The full articulated and real-time profiles include motion when present. A still scene can also use them. If a physics preview is active, bake or reset it first. To keep an exploded arrangement constant, set the explode override before exporting. Clear that override to include timed explode tracks.

For an animated object that will get additional actions later, keep its future moving frames separate now. Use **Game properties → Keep separate** in the object inspector, or select the object and choose **Part rules → Separate frames** in the export panel. Batch membership is fixed once geometry is written.

Use **Compare assets** to load the actual exported GLBs into a split view. Drag across the image with the range control, orbit or zoom the camera, and compare the same playhead. **Selection** isolates the components selected before opening the dialog. File and mesh statistics cover the whole export. Close or cancel the comparison to release its worker, geometry and WebGL resources.

## Export through WebMCP

Read the current project ID and revision. Pass them to `project_export` with `action` set to `estimate`. The following example uses the same part ID as the [Marlow recipe](../tests/runtime-machine.ts).

```json
{
  "projectId": "marlow-06",
  "revision": 1,
  "action": "estimate",
  "format": "game",
  "options": {
    "profile": "bundle",
    "clipName": "Press cycle",
    "aspect": 1.7777777777777777,
    "fps": 24,
    "collision": "box",
    "preserveIds": ["drive"]
  }
}
```

Address blockers and check conversion warnings. Use `start` with the same format, options and current stamp. Poll `status`, then request `result` with the returned `jobId` and current project stamp. Omit format and options when polling. Check the source stamp and stale flag. Use `review` with the job ID for human delivery. For a full-hierarchy animation, `format` can also be `animated` with just `fps` and `aspect`. A standalone take uses `game` with `profile` set to `clip`. A cancelled GLB encoding can be started again from the beginning.

## What the preflight means

Animated, inherited and static counts partition visible nodes. The first count is a conservative set of local motion writers. A fixed fastener on a moving wheel is inherited and needs no separate track. The camera can add one further target. Constant sampled channels are removed. A driver, an ancestor, or a mechanical input can be evaluated without receiving a track.

The base sample count includes the requested frame grid plus authored keys, extrema, returns, cuts and recorded physics ticks. The worker can add times for fast rotation and interpolation error. File and memory estimates are planning values. They can overestimate repeated geometry and underestimate dense nonlinear motion, unusually large metadata or images. The final report contains measured byte counts, adaptive samples, evaluations, channels, fitted keys, draws and detail results.

The dense scenario shows separate ceilings for raw channel arrays and sampled pose buffers at the maximum retained row count. The first assumes every possible animated property is written at every sample. The second covers sampled numeric pose and unwrapped turn arrays. Images, geometry, JSON, object overhead and temporary encoding buffers are additional. Use the dense numbers for cables with many links or a disabled key fit.

The independent limits are 36,001 retained sample times, 2,000,000 target samples and 24,000,000 node and motion visits on the retained grid. Refinement also bounds the number of probes. A large stationary branch contributes geometry but does not multiply the duration cost. Shorten the shot, relax fit tolerances or reduce the base sampling frequency when it dominates. A faster spinning wheel can require the same angular grid even after reducing fps. If the geometry budget is binding, hide unrelated solids, use fewer segments or keep repeated assemblies articulated.

Visible snapshots are limited to 24,000 meshes and 192 MiB of shared mesh and pixel buffers. The writer enforces 160 MiB of unique geometry, 256 MiB per GLB, 128 MiB for a motion file and 512 MiB per archive. Jobs run in a dedicated worker with cancellation and a three-minute deadline, or five minutes for a bundle. In an environment without a worker, or without offscreen image support for a textured file, the fallback executes in the caller and cancellation is cooperative. The Studio model retains ownership of its buffers in either path.

## Sampling and precision

1. Evaluate the complete source once at the first exported pose. Compute the dependency closure of visible local motion writers, enabled constraints, recorded bodies and camera inputs. Keep hierarchy, source ID and mesh information from the complete document.
2. Start from the requested fps. Raise it when an oscillator needs at least eight samples per cycle. Include knots and interpolation extrema, both directions of ping-pong motion, loop range ends, cut boundaries and the final fractional frame.
3. Propagate absolute angular travel through links, additive drives and carrier-relative gears before converting to quaternions. Subdivide intervals above 90 degrees. Winch winding and downstream turns also use unwrapped angles. Aim, two-bone, tether and cable outputs come from the normal scene evaluator. An impossible mechanical sample stops the export with its time and constraint.
4. Probe the midpoint and quarter points of candidate intervals. Subdivide when the evaluated transform diverges from linear translation, scale or shortest-arc quaternion interpolation. Long pivot chains also tighten angle and scale fits based on their authored lever arms.
5. Fit each changing channel independently. The simplifier checks every retained source sample inside a candidate segment, with at most 128 intervals and 120 degrees of accumulated angular travel per candidate. Consecutive quaternion signs stay in the same hemisphere. Repeated, byte-identical animation buffers can be shared without changing samples.

Default game tolerances are **0.02 mm** local translation, **0.0005°** local rotation and **0.00002** absolute scale. About half each budget is reserved for adaptive sampling and half for fitting. Set a tolerance to zero to keep every sampled key on that property. Adaptive probes still use a finite default. The traditional animated GLB control keeps the exact translation grid for directly authored motion and applies the same bounded fit to derived mechanical translations.

These are local fitting criteria. Probe-based refinement does not prove a continuous error bound for arbitrary functions. Hierarchy depth, rotation radius, nonuniform scaling and float32 conversion all affect world error. In particular, a fast shaft at a large absolute timestamp can exceed the angular fit tolerance after time quantization. Inspect world poses at mechanically important times. A step uses adjacent keys within approximately the larger of one microsecond and a few float32 time units. Core glTF interpolates across that tiny interval. An unrepresentable angular interval is rejected.

Baked keys replay transform-driven mechanisms, including rigid cable segments. A player does not need the Studio constraint solver. The exported scene contains the evaluated visibility and surface bindings. Editing history, live simulation, audio synthesis, parametric regeneration and shader-only view effects remain in the project.

## Transforms, materials and framing

A group converts Studio Z-up millimetres to glTF Y-up metres by mapping `[x,y,z]` to `[x,z,-y] / 1000`. Under it each retained node has a transform anchor and a child origin. The anchor position equals local position plus pivot. It carries XYZ rotation and scale. The origin translates by the negative pivot. Descendants and sockets use the origin frame. A camera is already in Y-up metres and sits outside the conversion group.

The default aspect ratio is 16 ÷ 9. Pass the intended width divided by height for other formats. The exporter uses Studio's shorter-axis field of view, including portrait framing and exact vertical views. Use letterboxing or pillarboxing to preserve that composition. Displaying an exported camera in a differently shaped canvas with a forced aspect changes framing.

Core glTF carries animated camera pose and one lens. Variable field of view, projection and orthographic framing are stored in the optional lens timeline in scene extras. The [runtime player](runtime.md) consumes those samples. Generic clients can show the first lens throughout. Use one fixed lens or separate shots if the destination ignores extras.

Standard surfaces include base color and opacity, roughness, metallic, supported normal, emissive and occlusion maps and UVs. Mapping transforms are baked into texture coordinates, including skewed projections. Alpha can be packed with color, and roughness and metallic occupy green and blue in the combined texture. Supported physical surfaces use glTF material extensions for clearcoat, transmission and refractive index. The destination must support those extensions. Environment maps, lighting, shadows, tone mapping and Studio's view-dependent metal highlights vary with renderer settings. Export audio separately for synchronized playback.

## Real-time batches

The runtime writer retains the ancestors of required motion frames, sockets, assembly roots, occurrences, audio anchors, manual explode frames and explicit semantic or selection boundaries. It batches by compatible frame, material, shadow flags and vertex layout. Blended and transmissive primitives stay separate for sorting. Large groups split along their longest local axis. The default cap is 65,535 vertices per batch, adjustable from 256 to 524,288. A smaller cap can improve culling and increase draw calls.

Full detail transforms every original vertex with the full local matrix, including shear. Normals use its inverse transpose. Reflections also correct winding and tangent handedness. Primitive borders and texture seams retain distinct attributes. Identical transformed batches reuse buffers. A batch that appears many times can still need more memory than the source instanced mesh. See [measurements](#measured-coverage) for the observed trade.

A mesh node has `extras.sourceRanges`. Each tuple stores the Studio ID, first vertex, vertex count, first triangle, triangle count and an optional region. Triangle indices are local to the primitive. Test a ray hit with `firstTriangle <= faceIndex && faceIndex < firstTriangle + triangleCount`. An external tool that reorders triangles must also regenerate this map. The example player rebuilds offsets when hiding only part of a batch.

## Detail and suppression

The medium and distant levels use the meshoptimizer simplifier distributed with Three.js. It runs per source primitive with normal, UV and color attributes, protected open boundaries and the original vertex data. Geometry on opposite sides of a material boundary cannot collapse together. The original source and full-detail GLB stay unchanged.

The target fraction is a request. Defaults are 50% for medium and 18% for distant, with an automatic error budget based on each primitive's length and thickness. Topology, minimum face counts, seams, sharp surfaces, required joints and protected details can keep the result above that target. Specify a lower maximum error in millimetres for tight clearances. In a bundle, the explicit budget applies to distant detail. Medium uses the square root of the requested fraction and one third of the maximum error.

Set **Distance detail** on a component or assembly to retain full detail, show only near, or show near and medium. The equivalent one-off selections are `preserveIds` and `suppressIds`. Preservation wins. Direct motion targets, interaction frames and socket owners are protected. Keep small critical fittings explicitly when their visual size understates their function.

The error figure is the simplifier's estimated metric scaled to world millimetres. It excludes intentionally suppressed components. Measure clearances separately if you need a guaranteed tolerance. The suggested viewing distance corresponds to approximately one pixel of error at 1,080 pixels on the shorter axis using the first exported field of view. Check silhouettes and clearances at actual gameplay distances.

## Surface orientation

The export worker bakes the UV transform and computes MikkTSpace tangents for primitives with normal maps. Each reduced detail level uses its own final triangles. Linked users share the chart. Opposite orientations split a shared vertex where necessary. A collapsed UV projection has no well-defined direction, so the exporter chooses a stable perpendicular. Reproject those faces in Studio if the texture requires a particular grain direction.

The negative green scale used by Studio's live derivative shader is folded into the tangent sign on export. Reflected batches reverse that sign as well as the winding. The source image and editable mapping remain unchanged. A viewer can reconstruct the bitangent using the normal, tangent and sign as defined by the [glTF 2.0 mesh specification](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#meshes). Triangles remain in the same source ranges. A normal-mapped vertex typically adds 16 bytes, plus any seam splits.

## Measured coverage

See the [independent round-trip and browser benchmark](interchange-evidence.md) for reproduction, world-space errors and measured rendering costs. See the [runtime reference](runtime.md) for metadata, clips, collision and Three.js integration.
