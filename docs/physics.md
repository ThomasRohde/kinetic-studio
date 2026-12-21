# Rigid-body simulation

Use physics for parts that should fall, roll, slide or collide. Use authored motion for precise mechanical relationships. A moving gate can follow keys while a loose marble responds to the gate and the track. Studio computes a bounded recording from time zero, then lets you seek it with the regular timeline.

## Try a moving gate

Start in an empty project. Ask a connected agent to build the following scene, or reproduce the dimensions in the Object and Physics panels. The [complete command batch](../src/physics/gate.fixture.ts) creates all four solids, their collision shapes and a single motion track for the gate.

> Make a 360 × 40 × 6 mm brass ramp centred at [0, 0, 50] and rotated 7° around Y. Add a blue marble of radius 8 at [−130, 0, 78]. Put a 6 × 40 × 32 gate at [0, 0, 68] and a matching stop at [148, 0, 46]. Use fixed boxes for the ramp and stop, a kinematic box for the gate, and a dynamic sphere weighing 0.012 kg for the marble. Set friction to 0.6 and restitution to zero on all four. Key the gate's Z position from 68 at 1.15 seconds to 96 at 1.5 seconds with smooth interpolation. Run three seconds at 120 Hz with downward gravity of 9,810 mm/s². Report the marble's gate contact window and final position, then pause where it clears the gate.

1. Turn on **Show colliders** to check that the outlines meet the visible surfaces. The sphere should start just above the ramp.
2. Choose **Run** and use timeline playback, pause or scrub. **Step** advances by a physics tick. **Reset** returns to the authored start, so you can change the gate timing and run again.
3. When the result looks right, choose **Bake**. Save the project to keep the result editable or export an animated GLB or video. **Discard bake** removes the recording while preserving the original poses, colliders and gate motion.

The [integration test](../src/physics/engine.test.ts) checks these approximate results on the tested build. They are useful checkpoints when debugging a new layout.

| Time (s) | Marble X (mm) | What to look for                                             |
| -------- | ------------: | ------------------------------------------------------------ |
| 0        |          −130 | The marble is at its authored starting point.                |
| 0.53     |           −11 | The marble reaches the closed gate.                          |
| 1.00     |           −11 | The ramp still supports the marble while the gate blocks it. |
| 1.33     |           −11 | The rising gate loses contact.                               |
| 1.75     |            75 | The marble rolls down the second half of the ramp.           |
| 3.00     |           137 | The end stop holds the marble near Z = 44 mm.                |

For a correction exercise, add a fixed 8 × 40 × 30 mm box named `barrier` at [64, 0, 50]. The marble should stall near X = 52. Inspect active contacts, remove the obstruction and rerun. `gateFixture(true)` includes this fault. The test checks that fixing it preserves the camera, selection and ramp geometry.

## Hearing the take

The **Sound** lane is built from recorded pressure, body motion and authored triggers. Give a body an [acoustic material](acoustics.md) and click **Enable sound**. Run the experiment, then click a strike to inspect both bodies, the step, closing speed, impulse and world point. The preview and accepted recording both support listening. Bake before exporting. A 2.0 recording contains poses only. Rerun and bake to capture contacts.

The [acoustic recorder](physics-sound.md) is independent of the short diagnostic contact list. Editing a voice, note, recording, threshold, gain or loop range leaves the underlying take intact.

## Which system moves each part?

| Body type   | Source of motion                                                      | Typical use                         |
| ----------- | --------------------------------------------------------------------- | ----------------------------------- |
| `fixed`     | Authored transform at rest                                            | Track, housing, stop                |
| `kinematic` | Studio's existing deterministic motion, evaluated at every fixed tick | Gate, driven wheel, moving platform |
| `dynamic`   | Gravity, initial velocities, impulse, collisions and physical joints  | Marble, loose block, pendulum       |

A part without a body has no independent collisions. It can still follow a parent, so several decorative children can share a single moving body. Hidden physics bodies continue to collide. A linked instance needs its own body if it should collide independently.

The [authority checks](../src/physics/authority.ts) reject competing motion when the world is enabled. A fixed or dynamic body cannot have active authored tracks on itself or an ancestor. A kinematic body can inherit and use authored motion, including a mechanical drive. A dynamic body cannot be an authored motion driver or carrier, or an ancestor of another body. Use a joint or attach multiple collision shapes to one body. Bodies and ancestors require constant uniform scale. Change the dimensions of the geometry and its proxies to stretch a part.

## Coordinates and parameters

Studio and the solver share a right-handed world with Z up. The [schemas](../src/physics/schema.ts) define the following values.

- `gravity` defaults to [0, 0, −9810] mm/s². `hz` accepts 60, 120 or 240 and defaults to 120. Keep display fps and physics rate independent. Select a higher simulation rate for small, fast mechanisms.
- A body's `targetId` is its scene node ID. `mass` defaults to 0.1 kg. A dynamic compound distributes that mass according to primitive volumes. Overlapping shapes contribute independently.
- `friction` defaults to 0.5 and accepts 0–5. `restitution` defaults to 0.1 and accepts 0–1. For a gentle stop, reduce restitution on both contacting surfaces.
- Dynamic bodies take world-space `linearVelocity` in mm/s, `angularVelocity` in degrees/s and an initial centre-of-mass `impulse` in kg·mm/s. Each defaults to [0, 0, 0]. The impulse acts once per run. For example, 1 kg·mm/s gives a 0.01 kg ball an additional 100 mm/s along that axis. `linearDamping` and `angularDamping` default to zero. Continuous collision detection (`ccd`) defaults to true.
- Node rotation and collider rotation use XYZ Euler degrees. Colliders use node-local coordinates before the authored scale and pivot transform. A cylinder's axis is local Z. A box takes full dimensions in `size`, and a cylinder takes full `height`. Primitive `offset` and `rotation` default to zero.

The solver warns if a dynamic body spins fast enough to turn at least 180° in a tick. The recorded orientations can then play back in the wrong direction. Increase the physics rate or reduce spin. Animated exports can show the same effect between display frames, so choose an appropriate timeline fps for fast rotation.

### Collision proxies

Use a sphere for a marble, boxes for rails and stops, or a cylinder for an axle. A body's `colliders` array forms a compound proxy. A channel can use a box for the bed and two narrower boxes for its edges. A curved channel can use short, slightly overlapping boxes placed tangent to its curve. The proxy dimensions are explicit. If you resize the visual model, check them again.

A fixed solid can use `{ "kind": "mesh" }` for a detailed track surface. The [mesh extractor](../src/physics/mesh.ts) applies internal Sculta scene and instance transforms exactly once. It uses only that node's own visual geometry. Triangle surfaces have no useful interior volume. [Rapier's collider guide](https://rapier.rs/docs/user_guides/javascript/colliders/) explains the limitations of mesh contacts. Studio restricts mesh collision to fixed solids. For moving concave parts use a compound proxy.

Mesh extraction includes the node's local mirror and corrected winding. Primitive proxy positions, axes and joint anchors remain authored coordinates. For a changed or mirrored solid, review the overlay, use **Refit to solid** where appropriate and adjust asymmetric compound shapes manually. To review render geometry throughout a transformation, [sample ground and panel gaps](articulation.md#spatial-checks) independently of a physics run.

The wire overlay follows the current pose and samples dense triangle meshes at up to 10,000 faces per part. Missing or unsupported mesh outlines are omitted. Running the simulation checks the actual mesh budget and reports the failing definition.

### Joints

Use two distinct body node IDs, including at least one dynamic body. `anchorA` and `anchorB` are points in each body's local coordinates. `axis` is the direction in both local frames and defaults to local Z. Start with aligned axes and matching hinge anchors. The solver normalizes the axis. The two directly joined bodies do not collide with each other.

This [command](webmcp.md) creates a hinge on existing bodies. With an unrotated support at the origin and a 40 mm arm centred at X = 20, both anchor points coincide.

```json
{
  "op": "joint",
  "joint": {
    "id": "pivot",
    "kind": "hinge",
    "a": "support",
    "b": "arm",
    "anchorA": [0, 0, 0],
    "anchorB": [-20, 0, 0],
    "axis": [0, 1, 0],
    "limits": [0, 30]
  }
}
```

Hinge limits are in degrees within [−180, 180]. A `slider` constrains translation along its axis, with optional travel limits in millimetres. Limits are ordered low to high. Removing a body removes its attached joints.

## Agent workflow

Get a fresh `projectId` and `revision` from `studio_describe` or `scene_inspect`. Submit project edits through `scene_apply`. The `physics` operation patches world properties. The `body` and `joint` operations upsert complete definitions by `targetId` and `id`, respectively. Keep the existing fields when editing a single setting. `removeBody` takes `targetId` and `removeJoint` takes `id`.

A typical batch for an existing marble uses the following commands.

```json
[
  { "op": "physics", "patch": { "enabled": true, "hz": 120, "gravity": [0, 0, -9810] } },
  {
    "op": "body",
    "body": {
      "targetId": "ball",
      "type": "dynamic",
      "mass": 0.012,
      "friction": 0.6,
      "restitution": 0,
      "colliders": [{ "kind": "sphere", "radius": 8 }]
    }
  }
]
```

Pass the current project stamp and an `action` to `simulation_control`. Use the latest returned stamp after each change. The [tool reference](webmcp.md) describes the host contract.

| Action                    | Purpose                                                                                                                                         |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `run`                     | Compute from the authored start through the requested `steps`, or through the timeline duration by default. Set `play: true` to start playback. |
| `step`, `reset`, `cancel` | Advance one physics tick, return to the start, or interrupt computation.                                                                        |
| `inspect`                 | Read states and contacts. Use `ids`, `offset` and `limit` to narrow the response.                                                               |
| `overlay`                 | Set `visible` to show or hide the collision proxies. Set `selectedOnly: true` to follow the current selection.                                  |
| `bake`, `discard`         | Commit the accepted recording to the project or remove the saved recording.                                                                     |

Under **Physics**, select **Run**, pause, select a body and turn on **Only selected bodies**. Click a contact to jump to its start. **Show colliders** can limit the wire outlines to your selection. The colored timeline lanes plot local Z against time, or the larger horizontal excursion for level travel. Each lane scales independently. Hover for its physical range and drag to seek. Heights are display samples. The recording retains every solver tick.

Use `timeline_control` for play, pause and seeking. Check a frame with `scene_capture` if supported by the host. A collision episode identifies body IDs `a` and `b`, zero-based collider indices, start and end times in seconds, and whether contact continued through the final step. A contact point in world millimetres and a normal may be available. Very brief impacts can end within a solver substep. Several shape pairs on one compound can produce several rows.

## What survives a change?

**A bake records dynamic poses and leaves the authored scene intact.** A fresh run always starts from the saved inputs, even when the previous bake is still visible. The optional `physics.bake` in the [project format](format.md) holds a rate, step count and one dense track for each dynamic body. Each track stores the initial pose and every subsequent tick as local X, Y, Z plus quaternion X, Y, Z, W. Translation is interpolated linearly and orientation by shortest-arc spherical interpolation. Seeking beyond a short recording holds its last pose.

A change to the physics world, body or joint definitions, timeline duration, a participating node's geometry or reflection, a linked source shape, an ancestor pose or a driving motion clears the affected simulation recording. A change to one body can affect all the others through contacts. Undo restores the previous project snapshot, including its recording. Material, lighting, camera, selection, visibility, playback fps and unrelated decorative changes leave the recording in place.

## Runtime and limits

[Rapier 0.21.0](https://github.com/dimforge/rapier/tree/b716d375efc0201003f0cd9ef7168eee0b62c177) is distributed under Apache-2.0. Studio loads the compatibility build with embedded WebAssembly inside an [ES module worker](../src/physics/worker.ts). The worker receives only the transforms, motion dependencies, collision definitions and required mesh buffers. A run constructs a fresh world and releases it together with its event queue. Cancelling an active solve terminates the worker. An idle worker is released after 30 seconds.

The [solver](../src/physics/engine.ts) uses eight solver iterations, up to four continuous collision detection substeps and tolerances tuned for desktop-scale parts. The internal length scale is 10 mm, with 0.025 mm allowed linear error and 0.5 mm prediction distance. These [solver settings](https://rapier.rs/docs/user_guides/javascript/integration_parameters/) are numerical parameters. Allow physical clearance and test actual contacts. Simulation is intended for visual mechanisms. Keep precision gearing and clockwork on the deterministic motion system.

| Budget                                                |          Limit |
| ----------------------------------------------------- | -------------: |
| Bodies / colliders / joints                           | 128 / 512 / 64 |
| Fixed mesh triangles across the world                 |        100,000 |
| Fixed steps per run                                   |         14,400 |
| Recorded dynamic poses, including the initial samples |         48,000 |
| Detailed contact episodes                             |          2,048 |
| Worker time per run                                   |           30 s |

The pose budget is `(steps + 1) × dynamic body count`. Reduce rate, step count or dynamic bodies if needed. Project file size and export budgets still apply. The report counts additional contacts even when the detailed log fills. Identical tests on this build replayed consistently on the same machine. Floating-point results can vary across engines, releases and platforms. Keep a baked project to carry an accepted take between machines.
