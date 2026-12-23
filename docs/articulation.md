# Hinges, mirrored panels and contact checks

Start with a blank project for each exercise. In each call below use the active tab’s site tool. For a write, add the latest `projectId` and `revision`. If the person’s selection matters, also supply `selectionRevision`. Leave their lens, playhead and selection alone when testing. The [agent guide](agent-guide.md) covers discovery, permissions and recovery.

For shared moving groups, start with [linked assemblies](assemblies.md). For solved linkages, see [constraints and routing](mechanics.md). The short spatial queries below are useful for spot checks. For a study with many samples, see [production jobs](production.md) and [investigating clearances](inspection.md).

## Mount a camera on a vehicle door

1. Read `studio_describe({"topic":"rigging"})`. Send its `commands` array unchanged to `scene_apply` with the label “Fold the inspection arm”. This creates a 40 mm vehicle door, a driven elbow, a short arm and a camera with two shields. It also supplies the timing and soundtrack.
2. Read `scene_inspect` with `detail:"world"`, `ids:["door","probe"]` and the times in the table, one call per time. Compare `worldOrigin`, in millimetres. To inspect with images, send the guide's `sample` to `scene_capture` for twelve cells.
3. Read `scene_inspect` with `detail:"motionSummary"`, then `detail:"keys", motionId:"open"`. The first key uses `easeInOut`. The two vectors describe a 90° turn. A single `pingPong` with `hold:[4,6]` and `returnEnd:10` handles both strokes.
4. Read `sound_inspect` with `detail:"bindings"` and then `detail:"events"`. A motor on the elbow reads the door's angular velocity. A crossing at −90° of **elbow** rotation fires at 2 s and at 8 s. The two seconds of rest separate the strokes. Use `sound_render` with current stamps, `start:0` and `duration:10` to measure the whole mix silently.

| Time | Door origin in van | Door origin in world | Elbow local Z | Probe origin in world |
| --- | --- | --- | ---: | --- |
| 0 s | [20, 0, 0] | [50, 30, 6] | 0° | [50, 63, 16] |
| 4 s and 6 s | [0, 20, 0] | [30, 10, 6] | −180° | [23, 10, 16] |
| 10 s | [20, 0, 0] | [50, 30, 6] | 0° | [50, 63, 16] |

The van origin is [50, 10, 6] with a +90° yaw. Its local +X points along world +Y. The door center sits at [20, 0, 0] before rotation. Its local pivot [−20, 0, 0] puts the hinge at the van origin. The hinge stays fixed, even though the transformed origin moves. For local point `q`, compute its parent-space position as

```text
position + pivot + Rxyz × scale × (q − pivot)
```

Then apply the parent matrix. Put a hinge in `pivot` when you know its offset in the part. Alternatively put the pivot at an empty group origin and offset the child solid. Keep each physical axis in one local frame. The `link` in this example reads the door's local Z rotation and multiplies it by −2. The elbow also rotates with its parent. Multiplying the world's yaw by −2 would give the wrong answer.

Both shields use one offset, bevelled solid. The second keeps the same parent and reflects local Y. The [contract tests](../src/agent/tools.test.ts) check the positions, trigger times and Sculta definition.

## A pair of sliding covers

In another blank project, preview the right panel with `geometry_eval`. Use the following array as `scene_apply.commands`. The right panel rises and moves out along X. The opposite copy shares the exact profile but has its own travel. Both return to their starting positions after the hold.

```json
[
  { "op": "material", "id": "enamel", "material": { "color": "#ce651d", "metalness": 0.42, "roughness": 0.28, "clearcoat": 0.55 } },
  { "op": "create", "node": { "id": "deck", "name": "Roof cassette", "position": [0,0,20] } },
  { "op": "create", "node": {
    "id": "panel-R", "name": "Right cover", "parentId": "deck", "materialId": "enamel",
    "geometry": { "kind": "source", "source": "panel = extrude2d([(.6,-18),(9,-18),(15,-8),(15,14),(11,18),(.6,18)],z0=0,z1=2) | bevel(vertical,.24,2)" }
  } },
  { "op": "create", "node": { "id": "panel-L", "name": "Left cover", "parentId": "deck", "sourceId": "panel-R", "mirror": "x" } },
  { "op": "motion", "motion": {
    "kind": "keys", "id": "slide-R", "targetId": "panel-R", "property": "position",
    "keys": [
      { "time": 0, "value": [0,0,0], "interpolation": "easeInOut" },
      { "time": 0.5, "value": [0,0,3], "interpolation": "settle" },
      { "time": 2, "value": [12,0,3] }
    ],
    "pingPong": { "hold": [2,3], "returnEnd": 5 }
  } },
  { "op": "motion", "motion": {
    "kind": "keys", "id": "slide-L", "targetId": "panel-L", "property": "position",
    "keys": [
      { "time": 0, "value": [0,0,0], "interpolation": "easeInOut" },
      { "time": 0.5, "value": [0,0,3], "interpolation": "settle" },
      { "time": 2, "value": [-12,0,3] }
    ],
    "pingPong": { "hold": [2,3], "returnEnd": 5 }
  } },
  { "op": "lighting", "patch": { "environment": "showroom", "elevation": 48, "envIntensity": 0.85 } },
  { "op": "timeline", "patch": { "duration": 5, "loop": true } }
]
```

A mirror affects geometry only. It never flips the pivot, children or motion. Set it in the source solid's local axes before any node rotation. See the [complete axle](geometry.md#a-turbine-wheel-and-its-opposite) for a wheel with its outboard face on local +Z.

Inspect `palette` with `materialId:"enamel"` to find both users. On the left panel, `patch:{"material":{"color":"#205573"}}` in an `update` command makes a local copy. Rejoin using `patch:{"inheritMaterial":true}`. The [format guide](format.md#finishes-and-inheritance) explains when to choose a direct reference or a follower.

## Observe the stroke

Call `scene_capture` with this object. Read the actual PNG and the individual cell metadata. Set `inline:false` when the host only carries text and use the numeric checks below. Each row samples the two views at one time. The 1.52 s row captures the first overshoot, 68% through the second interval.

```json
{
  "views": ["top","iso"], "times": [0,0.5,1.52,2.5,4.5,5],
  "projection": "orthographic", "fit": ["deck"],
  "width": 372, "height": 248, "labels": true, "inline": true
}
```

For a fixed scale, replace `views` and `fit` with a temporary `camera` such as `{"position":[0,-94,96],"target":[0,0,22],"fov":34}`. Fit normally reframes each pose independently. Other parts stay visible. A [live lens](webmcp.md#visual-feedback) and a camera evaluated at an explicit time may differ. Use `camera_control` only if a person actually wants to change the editor view.

## Spatial checks

Start with `scene_inspect` and `detail:"world",ids:["deck"],time:1.52`. The conservative world box includes both covers. Compare `center`, `size`, `min` and `max`. Combining individually transformed local boxes avoids repeatedly rotating a group box. A circular profile or a rotated triangle can still occupy much less volume than this estimate.

Next send this to `scene_validate` to measure the seam and the lift from a deck at Z = 20 mm.

```json
{
  "ids": ["deck"], "times": [0,0.5,1.52,2.5,4.5,5],
  "ground": { "normal": [0,0,1], "height": 20, "tolerance": 0.05, "ids": ["panel-L","panel-R"] },
  "interference": { "mode": "mesh", "pairs": [["panel-L","panel-R"]], "clearance": 1, "maxGap": 26 }
}
```

Expect a 1.2 mm seam while closed, 25.2 mm when fully open and **26.52 mm** at 1.52 s. The last measurement intentionally exceeds the limit, producing a `detached` warning. The lower faces lift 3 mm. Check 3.48 s for the symmetric overshoot on return. A collision-free endpoint alone cannot rule out a bad fit. Change the departing key at 0.5 s on each track from `settle` to `smooth` and resubmit both complete tracks, keeping their IDs. Repeat the check. The seam should remain within the 26 mm budget.

### How to read the report

- Read `valid` for the base project checks. Read `spatial.samples` for times, boxes, signed plane gaps and counts. Read `spatial.interference.findings` for one row per explicit pair and time. The spatial search can warn while `valid` is true.
- Top-level `ids` restricts the search. A solid ID means that solid. A group expands to its descendant solids. The worker considers hidden solids. Use disjoint targets for each explicit pair. Pair and ground targets must fit the scope.
- A plane satisfies `dot(vertex, normalize(normal)) = height`. The smallest signed vertex distance is `below`, `grounded` within tolerance or `above`. With no ground IDs or overall filter the lowest point of the scene wins. List every foot separately to find a floating foot. Defaults are +Z, 0 mm and 0.05 mm.
- An open search, without `pairs`, gives `spatial.interference.pairs` instead. Each pair has one line with its worst state, the depth of the overlap or the gap in mm, the world point, the time range and the number of samples. Set `detail` to `"positions"` or `"pairs"` to choose the form.
- `overlap` is the depth of the deepest surface point inside the other solid. It is an estimate, and it is not the shortest move that separates the parts. If the work limit is reached, `overlapMeasuredAt` gives the number of samples with a measured depth. The pair then stays an `intersection`, also if it is an intended fit.
- With `mode:"mesh"` and two or more times, an open search looks again between the samples near the smallest gap of each pair. `betweenSamples` marks a contact that only this step found. `closerLook.skipped` counts the pairs that did not get this step. The result is still a set of samples. `closer:false` turns it off.
- `linkages` lists each [constraint](mechanics.md) that does not reach its target, with the largest miss in mm.
- Use `interference.mode:"bounds"` first. The box distance is a lower bound. Overlap and nearby candidates need review. Use `"mesh"` for actual surface separation, triangle crossings and interior probes. `intersection` reports crossing or interior evidence. `contact` includes near-touches within tolerance and coplanar faces. `close` falls below the requested clearance. `detached` exceeds `maxGap`. The default interference tolerance is 0.001 mm.
- Without `pairs`, the worker searches near pairs and omits clear ones. Use `movingOnly:true` to skip pairs sharing the same nearest animated or recorded carrier, including stationary pairs. For explicit pairs omit that flag. Each assembly pair reports the nearest included pair of solids, even when clear. `maxGap` requires explicit pairs and must be at least `clearance`. Store a known intentional contact as a [fit](#intended-fits). `exclude:[["pin","bush"]]` skips a pair completely, in either order.
- Check `total` and `truncated`. The returned list prioritizes severe findings across all times. A `limit` of 1–240 defaults to 60. Use 1–96 sample times within the timeline, up to 100 IDs, 64 target pairs, 64 excluded pairs and at most 480 ground rows. One request can include up to 1.5 million potential pair checks. Mesh and ground jobs admit 700,000 triangles and 20,000 meshes per pose, 24 million sampled triangles in total. Dense triangle searches also have independent work limits. Split the time sequence or isolate the joint on a budget error. One worker job runs at a time with a 45 s deadline.

This tests the rendered triangle surfaces at discrete times. Thin or fast crossings between samples can be missed. Containment uses a limited set of probes. Coplanar contact and floating-point tolerances make small gaps ambiguous. Several disconnected shells can share one node, and this tool compares different nodes. It does not certify fit, balance, forces or safety. For motion under loads use [Rapier previews](physics.md) with appropriate proxies and compare the results with the intended motion.

### Intended fits

Some parts touch or overlap by design, such as a pin in its hole. Store them in the project with `scene_apply`:

```json
{ "op": "fit", "fit": { "id": "elbow-pin", "a": "pin", "b": "arm", "kind": "pin", "overlap": 0.05 } }
```

`kind` is `pin`, `slide`, `press` or `mesh` for gear teeth. `overlap` is the permitted depth in mm. The default is 0.05. A check still measures each fit. It lists a good one under `fits`, and reports an intersection when the overlap is too large. `removeFit` with the `id` removes it. A project can hold 256 fits. Studio removes a fit when one of its parts is deleted.

[Inspect Kestrel's lift and clearances](metamorphosis.md) · [Read all tool arguments](webmcp.md)
