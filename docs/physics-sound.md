# Contact sound from a physical simulation

The [physics worker](../src/physics/engine.ts) records the motion and the forces in the same solve. Assigning a different sound to the marble, tuning a bell or adjusting the mix reuses that take. A physical change such as moving the bell, changing the marble's mass or retiming the gate clears the affected simulation. See [physics and baking](physics.md) for the full invalidation rules.

## Try it

1. Open a copy of Cascade or build the [moving gate](physics.md#try-a-moving-gate) in an empty scene. Give the moving object and the struck surface acoustic presets. Enable audio through the studio controls.
2. Choose **Run** and play the result. Listen for an impact when the marble reaches the closed gate. A held marble exerts force but contributes no rolling motion. Lifting the gate allows it to roll again.
3. Choose **Bake**, save the project and reopen it. Try a different material, pitch or gain. The recorded contact times and body trajectories stay fixed.
4. Change the ramp angle. Run and bake again to keep the changed physical performance. Use undo to recover the earlier take.

**Older projects** can contain a valid transform bake with no sound evidence. The poses remain playable. Save a copy if the old result matters, then run from the authored initial conditions and bake the new result to obtain contacts. Computing a new take with a different engine or version can change the motion. Loading an old take never invents impacts from proximity.

## What the recording means

At every fixed tick, the [recorder](../src/physics/acoustic-recorder.ts) reads Rapier's [contact force events](https://rapier.rs/javascript3d/classes/TempContactForceEvent.html) separately from the diagnostic collision list. It keeps one row per loaded collider pair. The first step ends at tick 1. Its time in seconds is `1 / hz`. No wall clock, display rate or playback frame counter enters this calculation.

- **Impact** uses the positive closing velocity along the contact normal before the solver changes the dynamic bodies' velocities. A position-driven gate contributes the velocity of its prescribed move for this tick. Velocity at a surface includes the angular term `ω × radius` for both bodies.
- **Load** uses normal impulses summed across the [contact manifolds](https://rapier.rs/javascript3d/classes/TempContactManifold.html). For several continuous collision detection substeps or a contact that ends before manifold inspection, the estimate uses mean reported force times the tick duration. Load is force in millinewtons, obtained by dividing the recorded impulse by duration. Contact area is unknown, so pressure per square millimetre is unavailable.
- **Position** is the mean solver point on the most heavily loaded manifold. For an encounter ending within a step, the recorder falls back to the closest point on the partner or the dynamic collider centre. A compound shape can have several distinct loaded contacts on the same body.
- **Slip** is relative surface speed projected into the contact plane after the solve. **Roll** estimates the tangential motion cancelled by rotation. It is half the difference between the sum of the three tangential speeds (relative translation and two rotations) and the residual slip. For a sphere, the known radius gives a stable contact lever arm even when a solver point lags a moving centre.
- **Rest and release** preserve support force while zeroing speeds below 1 mm/s to suppress numerical jitter. Sound generators can distinguish a static load from a strike. A row represents one tick only. Do not extend rubbing or rolling across a gap in contact. Free resonance may still decay after release.

These are visual simulation measurements. Fast impacts within a tick share one row per collider pair. Solver residuals can create small positive closing speeds during sustained travel. Impact thresholds and repeat suppression belong to the sound planner. Increase the physics rate when a short interaction needs finer timing.

## Portable format

The optional `physics.bake.acoustic` carries a version, a pair dictionary, a flat integer array named `values` and an `overflow` count. Version 1 uses the following order for each row.

| Offset | Value                 | Decode                                                |
| ------ | --------------------- | ----------------------------------------------------- |
| 0      | Fixed tick            | Divide by the bake's Hz for seconds                   |
| 1      | Pair index            | Zero-based index into `pairs`                         |
| 2–4    | World contact X, Y, Z | Divide by 100 for mm                                  |
| 5–7    | World normal X, Y, Z  | Stored at 10,000 units per component, then normalized |
| 8      | Closing speed         | Divide by 10 for mm/s                                 |
| 9      | Normal impulse        | Divide by 100,000 for kg·mm/s                         |
| 10–11  | Roll and slip         | Divide by 10 for mm/s                                 |

Each pair holds body IDs `a`, `b` and zero-based `colliderA`, `colliderB`. The normal points from `a` toward `b`. Body `a` is dynamic. For two dynamic bodies, the first one in the physics body's array comes first. The [decoder](../src/physics/acoustic.ts) yields world coordinates and physical units in tick order without constructing a second copy of the recording.

The independent budgets are 64,000 contact frames and 8,192 distinct collider pairs. A nonzero `overflow` reports skipped pair-ticks and produces a simulation warning. Shorten the take or simplify compound colliders if this happens. Pose recording continues. The existing 2,048 diagnostic episodes and the 16 MiB project size limit still apply. The diagnostic list can fill while the sound recording continues to capture later impacts.

The [tests](../src/physics/acoustic.test.ts) exercise both limits, bounce and free flight, rolling, pure sliding, a moving plate, two dynamic bodies, legacy replay and a full Cascade run. The five-marble Cascade fixture at 240 Hz produced 25,394 contact frames over 15 seconds, including ten strong gate encounters, in about 1.4 MB of acoustic JSON on the tested build.
