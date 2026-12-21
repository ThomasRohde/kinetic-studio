# Mechanical constraints

Use **Motion → Mechanics** to connect moving parts. Each relationship has a stable ID and owns specific local transform channels. The same solver runs for a timeline seek, a physics driver, a sound binding, an inspected pose, a still, a film frame and an animated export.

## Try RIGGER 07

Open **Examples → RIGGER**, choose **Motion**, then type `Three-sheave` in the mechanism search. Follow the input lines from the level head and arm through the rope eye and three bearings. The lower branches select the cable group, the winch or a turning sheave. Expand **Pulley contacts** to read feed, wrap, entry bearing and shaft angle.

| Time      | What to check                                                                                                               |
| --------- | --------------------------------------------------------------------------------------------------------------------------- |
| 0 s       | The hoist starts at 473.265 mm with zero take-up.                                                                           |
| 1.6 s     | The arm folds back. The two cylinders slide in opposite directions and the return hoses follow their ports.                 |
| 4.9 s     | The hoist has paid out 46 mm. The winding drum reads 351.414° with its reversed drive.                                      |
| 5.4–8.6 s | The mirrored pads close on the 28 mm square valve stem. The tool turns once and drives the valve through a linked rotation. |
| 10.6 s    | The drum has taken up 50 mm since the dwell. The carriage rises and the jaws clear the fixture.                             |
| 14 s      | The machine returns to its starting pose. The tool and spindle have each made a complete turn.                              |

Try **Edit**, change **Drum radius** from 7.5 to 12, then select **Check** at 6.5 s. The same 46 mm of payout now needs 219.634°. **Apply** creates one undoable edit. **Cancel** leaves the rig alone. To see the reach solve, move the `Tool path` target or edit one of its position keys. The target carries both the IK goal and an offset sightline that keeps the wrist level.

The moving sheaves and their witness marks are instances of one machined block. Both jaws come from a single mirrored finger assembly, including its grip socket and angular track. The drum turns from cable length, each sheave turns from entry feed, and the cylinder ends follow four separate pins. The only authored timing inputs are the Cartesian target, the carriage slide, the jaw angle and the tool spindle. Closing contacts, sliding metal, winding, torque and the detent ticks drive the procedural soundtrack.

## Author a joint

1. Select the part that carries the attachment. In **Motion → Mechanics**, choose **Add mechanism → Attachment**. Name the pin, enter a role such as `rod eye`, then set its position, orientation and local axis. The pin follows the part and its ancestors.
2. Select the part you want to drive and choose **Aim**, **Two-bone IK**, **Tether** or **Cable**. For a camera aim, clear the selection first. For a cable, the editor makes a new group and starts the route at a selected part or its first socket.
3. For each endpoint, choose a world point, local point, part with local offset or named attachment. Search by name or ID. Order the guides and pulleys from the fixed rope label toward the winch. Use **Check** to test the current frame. During a long edit, concurrent changes are protected by the document revision.
4. **Related** filters by the selected part and its ancestors. **All** shows the scene graph and **Pins** lists the attachment points. Select a connected item to inspect it. A linked occurrence leads back to its master. Disable a constraint to release its transform channels. Remove a consumer before deleting the pin it needs.

All distances are in millimetres. Times use seconds. Rotations use XYZ degrees and Z points up. Offsets act in the selected frame. If an endpoint changes parents, its local offset and orientation stay attached to the new frame. A world point stays fixed.

| Endpoint value                     | Frame                                                                                                 |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `[x,y,z]`                          | World                                                                                                 |
| `{"local":[x,y,z]}`                | Parent of the driven part, or the route group itself for a cable                                      |
| `{"nodeId":"hub","point":[x,y,z]}` | A point on a moving part. Omit `point` for its origin.                                                |
| `{"attachmentId":"eye"}`           | Origin of the attachment in its owner's local frame. The attachment's XYZ rotation defines its basis. |

## Public tools

Call `studio_describe` with `{"topic":"mechanics"}` for a complete executable mini-arm with all four constraint types. Its `commands` run together in a fresh scene. Use `scene_apply` with the project's current `projectId` and `revision`. Include `dryRun:true` to stage a batch without saving. Retain the same stable ID when replacing a full `attachment` or `constraint`. Use `removeAttachment` or `removeConstraint` with `id` to remove one.

Use `scene_inspect` with `{"detail":"mechanics","time":2}`. Each constraint item includes its definition, references, channel ownership, dependency order and an evaluated reading when enabled. Each attachment item includes its definition, world position, world axis, column-major matrix and consumers. Top-level `ids` scope results by participating nodes, including generated spans and pin owners. Pass `nextOffset` as `offset` to read another page. Each page contains at most twelve items. A summary includes the issue count for all matching rows. Use the dependencies inspection for longer lists of uses.

### Wind a line through one pulley

Send this array as the `commands` field of one fresh-scene transaction. The marked wheel and drum are separate from their fixed pivot points. The traveler rises 60 mm in two seconds. The guide rotates −343.775° and the drum rotates +687.549°. Those angles remain unwrapped when seeking in either direction.

```json
[
  { "op": "camera", "patch": { "position": [16, -100, 175], "target": [0, -45, 0], "fov": 43 } },
  { "op": "create", "node": { "id": "line", "name": "Load line" } },
  {
    "op": "create",
    "node": {
      "id": "hook",
      "name": "Traveler",
      "position": [-10, -80, 0],
      "geometry": { "kind": "box", "width": 9, "depth": 8, "height": 6 }
    }
  },
  {
    "op": "create",
    "node": { "id": "wheel", "name": "Guide", "geometry": { "kind": "cylinder", "radius": 9, "height": 6 } }
  },
  {
    "op": "create",
    "node": {
      "id": "drum",
      "name": "Winch",
      "position": [15, -100, 0],
      "geometry": { "kind": "cylinder", "radius": 4, "height": 8 }
    }
  },
  {
    "op": "create",
    "node": {
      "id": "wheelIndex",
      "name": "Guide mark",
      "parentId": "wheel",
      "position": [5, 0, 3.2],
      "geometry": { "kind": "box", "width": 6, "depth": 2, "height": 0.5 },
      "material": { "color": "#173644" }
    }
  },
  {
    "op": "create",
    "node": {
      "id": "drumIndex",
      "name": "Drum mark",
      "parentId": "drum",
      "position": [2, 0, 4.2],
      "geometry": { "kind": "box", "width": 3, "depth": 1, "height": 0.5 },
      "material": { "color": "#173644" }
    }
  },
  {
    "op": "material",
    "id": "braid",
    "material": { "color": "#ed6728", "roughness": 0.52, "metalness": 0.15 }
  },
  {
    "op": "attachment",
    "attachment": { "id": "eye", "name": "Traveling eye", "targetId": "hook", "role": "dead end" }
  },
  {
    "op": "motion",
    "motion": {
      "kind": "keys",
      "id": "lift",
      "targetId": "hook",
      "property": "position",
      "axis": "y",
      "keys": [
        { "time": 0, "value": -80, "interpolation": "smooth" },
        { "time": 2, "value": -20 }
      ]
    }
  },
  {
    "op": "constraint",
    "constraint": {
      "kind": "cable",
      "id": "hoist",
      "name": "Hoist",
      "targetId": "line",
      "from": { "attachmentId": "eye" },
      "to": [10, -100, 0],
      "via": [
        {
          "center": [0, 0, 0],
          "radius": 10,
          "wrap": "cw",
          "shaft": { "targetId": "wheel", "referenceLength": 80, "referenceAngle": 180 }
        }
      ],
      "winch": { "targetId": "drum", "radius": 5, "referenceLength": 211.41592653589794 },
      "materialId": "braid",
      "radius": 1,
      "segments": 24
    }
  }
]
```

## Choosing a solve

**Aim** rotates a part around its pivot. Set the local forward and up axes, then choose a reference up in world, parent or target coordinates. The default local forward is +X and up is +Z. An XYZ offset follows alignment. The swing limit is measured from the authored rotation and blend interpolates toward the limited result. Coincident targets preserve the rest orientation. A parallel up vector uses the shortest turn from rest and raises a warning. A `$camera` aim uses Studio's fixed world-Z up and rotates its heading toward the target. An active cinematic shot has final camera authority.

**Two-bone IK** expects a direct root → intermediate joint → endpoint hierarchy with distinct pivots. The solver measures both lengths in the moving root mount, projects the pole onto the bend plane and solves the triangle analytically. Reverse the bend to choose the other side. Flexion is zero when straight. Set `flex:[min,max]` and `maxSwing` in degrees. Keep the two bone scales constant and uniform. A `stretch` factor above one permits additional reach by translating the child pivots. Bearings keep their size. Place the pole well off the reach line to maintain a preferred side. Degenerate poles and a target at the root use deterministic fallback directions. Inspect `reachable`, `achieved`, `residual`, `flexion` and `stretch` for clamped cases.

**Tether** places a housing at the first pin and aims its forward axis toward the second. Build the telescoping rod backward from its own pivot at the second pin. The default rod axis follows the housing axis. Select `rodForward` if the rod uses a different convention. The pose clamps to the travel limits while the reading retains actual pin separation, requested stroke, applied extension and residual. For a rigid brace, omit the rod and specify `restLength`. The user models the housing, rod and fittings at their proper dimensions. The solver moves their pivots and preserves their scale.

**Cable** routes a centerline through up to 16 ordered guides. Each free straight span uses one link. A prescribed sag or slack span uses 4–64 links per interval. Sag sets the displacement at the midpoint of a parabola in the span's downward normal direction. Slack distributes extra length by straight span length and solves the drop against the rendered chords. For a vertical span the plane is ambiguous, so the solver uses local X with a warning. Specify sag or slack individually. Pulleys require a taut run. A separate service loop can be slack.

**Hose** under Shape sets `smooth:true`. A centripetal Catmull–Rom curve passes through each moving point guide. Place the first and last guides along the socket axes to aim the hose. Moving the guides can change the total length. Treat it as a variable-length geometric connection. A fixed amount of hose, contact, tension, strain and self-collision are outside this model. Use separate routes for pulleys, sag or slack. Coincident anchors and exact internal reversals are errors. Check the bend reading across the movement, particularly with close guides.

Hose length is integrated from the curve speed with 32 Simpson subintervals per span, independently of display segments. Minimum radius is sampled from the first two derivatives at those same stations, including both sides of each interior guide. A local minimum between stations can be smaller. The solver warns if this estimate reaches the hose radius, or falls below a specified minimum. Increase segments when the rendered chord sum is too short. Keep (guide count + 1) × segments at or below 192.

### Pitch circles and winding

- Specify each pulley by center, pitch radius and wrap as seen looking along the axis toward the center from its positive end. The axis is expressed in the center's frame and defaults to the socket axis or +Z. Pitch radius runs to the cable centerline. The winding radius also runs to the cable centerline.
- A continuous run supports disjoint coplanar circles, parallel or antiparallel axes, unequal radii, external tangents and crossed tangents. Use an ordinary guide between changes of plane. A coincident span, zero wrap, overlap, anchor inside a pulley, skew shared tangent, intersecting straight centerlines or wrong-side span through a guide produces an error. Runs that cross in projection can occupy separate planes. Invalid spans collapse at the mount in the viewport. The reading identifies the failed geometry. A renderer or exporter checking that sample rejects it.
- A guide may turn a separate shaft. Place the shaft pivot on the pitch axis. The center must stay independent of the spinning shaft. Measure entry distance `feed` along the line from its first point, and entry `bearing` in the shaft mount. Set the shaft's `referenceLength` and `referenceAngle` near the middle of the working motion. Rotation adds the bearing change and the signed change in feed divided by pitch radius. Choose a bearing reference that keeps the excursion inside ±180°. Multiple full orbits of the entry bearing around the same shaft need separate staging.
- For a powered drum, set `winch.targetId`, axis, radius and `referenceLength`. The winding angle in degrees is `rest + phase + direction × (referenceLength − pathLength) × 180 / (π × radius)`. The first point labels the retained end of the line. The last point leads onto the drum. Model that lead and its drum tangent explicitly. This is a geometric, single-layer drive in which the moving endpoint determines take-up. It does not simulate force, elasticity, helical layering or collision.
- Dimensions are authored in route-group millimetres. Keep its world scale uniform. World readings include the uniform scale. Taut length uses the exact tangent spans and circular arcs. `sampledLength` reports the chord sum. Minimum bend guidance checks pulley radii, parabolic curvature and sharp changes at intermediate guides. A guide with a sharp corner has zero bend radius.

### Topology, drivers and export

Generated cable children use stable IDs such as `line.link000` and `line.joint000`. Closed cylinders and rounded joints follow the sampled path with parallel transport. This preserves a bounded mesh count and avoids an inflection-driven twist. Curves use the selected segment count per span or pulley. A route supports up to 192 links with a joint between adjacent links. The solids overlap at joins. They are individually closed and suitable for ordinary selection, spatial bounds, material assignment and transform animation. Exclude neighboring links from interference checks intended for separate parts. Edit the route to change its radius, direction or segment count.

The graph resolves ordinary keys and procedural motion, applies a recorded dynamic pose, then evaluates ordered constraints and any dependent legacy drivers. Each seek starts from the authored pose. Two writers for one local channel fail together with their IDs. Channels are position, rotation and scale. An aim owns rotation. An arm owns the first two rotations and additionally the two child positions when stretching is allowed. A tether owns housing and rod positions and rotations. A cable owns its generated links and any assigned winding rotations. A legacy gear can follow a drum, and a wrist can aim after a reach solve.

An attached kinematic collider follows the same evaluated driver graph at fixed simulation steps. A moving collider must retain constant uniform scale. Use an independent kinematic proxy for a changing cable span. A dynamic body can supply a recorded target to a visual follower. A kinematic driver cannot depend on a dynamic body in the same solve. Editing a participating socket or its upstream motion invalidates the dependent recording. Renaming a socket preserves the take.

Project format 4 stores authoring definitions and ordinary generated geometry. Animated interchange samples the result over the requested clip. Precision between samples depends on the selected export settings. Retain the project for editable solver relationships.

## Engineering checks

The RIGGER regression checks all 421 endpoint-inclusive samples at 30 fps after save and reopen. It measures the two moving grip faces in valve coordinates during the torque dwell and compares them with the square stem. It independently checks the 50 mm travel against the drum angle, then compiles every distinct shape under Sculta's closed-mesh checks.

The industrial suspension regression reconstructs one pitch-line lane at the dimensions of the Leviathan lift with an explicit outgoing lead. Two boom pitch keys and a slewing parent replace manually sampled fall positions. Across 673 samples the two straight falls shorten by 13,275.883 mm. Including the changing wraps gives 13,455.121 mm of take-up on this route. Those quantities differ because the earlier reference counted the straight portions. The test measures tangent orthogonality and radial contact on both moving and fixed sheaves independently of the displayed cable chords. The analytic contact errors stay below 0.0000001 mm in this numerical test. The 32-chord arcs lose up to 2.531 mm over roughly 206 metres of line. These checks cover geometric animation accuracy and make no fabrication or load-rating claim.

Run `npm test -- src/mechanics` for the mechanical, physics, geometry and published-example checks. Run `npm run test:browser -- tests/browser/mechanics.spec.mjs` against a built Studio to exercise authoring, protected transactions and live graph inspection.
