# Runtime player and integration

For new games use [the supported Three.js package](../adapter/README.md) and [Gantry integration guide](game-ready.md). Install the tagged archive with Three 0.187.0. It exposes the same reader as the player without an editor dependency. Keep the raw contracts below for direct integrations and other engines.

Use `loadGameAsset` for a Studio GLB or ZIP, `source.instantiate()` per actor and `instance.update(seconds)` on your clock. The instance owns pose, material overrides and filtered views. Shared resources survive until the last instance and source are released. Read `source.report` before replacing a live asset. Force a delivered level or use projected error and hysteresis. Use `resolveHit` with a complete Three intersection, including the instance index. Use `colliders()` to get world shapes after updating the pose.

With named actions, enumerate `instance.actions.list`. Do not start every animation or infer a mask from array order. The original complete take can coexist with named glTF animations. Use an explicit policy for conflicting channels. The package checks action indices, relationships between bundle levels and optional entry digests. A legacy bundle can be readable without embedded hashes. Verify the outer file separately.

Open the runtime page at `/kinetic-studio/runtime/` on the local Vite server after `npm run dev`. The page has its own Three.js entry point and uses local files. It has no dependency on an open editor, a Studio document, the modeling kernel or a physics engine.

## Try it with the original example

1. Play **Press cycle** and turn on **Camera** to follow the exported shot. Use the framing icon to return to inspection.
2. Click the flywheel or search for `drive`. Check its role, joint axis and Studio ID. Isolate that subtree, frame it, then show all parts.
3. Choose the **Punch face** socket. Switch to **Tool change** and watch the world readout as the head lifts. Scrub backwards to check the return path.
4. Switch between **Full**, **Medium**, **Distant** and **Collision**. Amber proxies move and teal proxies stay fixed. Click a shape to inspect its owner and dimensions.
5. Choose **Measure playback** for a local frame-time sample. The canvas size, browser, GPU, quality and shadows all affect this result. **Draws** counts the loaded model primitives. Live render calls can also include shadow passes, the floor and selection helpers.

Use **Open files** for a Studio runtime ZIP, an individual 2.3 GLB, several matching levels or a model and a set of motion files. Add more takes by opening just their `.kinetic.clip.json` files after the model. A bundle already embeds its primary take in each GLB. The player skips the duplicate JSON take inside the ZIP. Camera playback and level changes use the same local clock. A screen with reduced motion starts paused.

**Marlow 06** is an original bench press example built from Studio commands in [tests/runtime-machine.ts](../tests/runtime-machine.ts). It contains 118 solids, eight finishes, four sockets, a driven slide and a named service take. Its geometry, motion and metadata come from that recipe. No external model or image was used. Rebuild the two example files with the following PowerShell commands in a working copy.

```powershell
$env:KINETIC_DEMO_WRITE = '1'
npm test -- tests/interchange-demo.test.ts
Remove-Item Env:KINETIC_DEMO_WRITE
```

The generator writes `runtime/marlow.zip` and `runtime/service.kinetic.clip.json`. The ordinary test reads the checked-in assets and verifies both takes across every level. The [browser test](../tests/browser/runtime.spec.mjs) exercises picking, controls, invalid imports and a narrow viewport.

## Minimal Three.js integration

Use the repository's [runtime directory](../runtime/) as a reference. `format.ts` defines the metadata and file types. `kinetic.ts`, `checks.ts`, `archive.ts` and `motion.ts` can be used without the example UI. The examples below assume a TypeScript module alongside those files and a Three.js scene called `scene`.

```ts
import * as THREE from 'three'
import { readArchive } from './archive'
import {
  readGlb,
  indexAsset,
  originalPart,
  partMatrix,
  setVisible,
  socketWorld,
  subtree,
  disposeGlb,
} from './kinetic'
import { Player, readMotion, bindMotion, followCamera } from './motion'

const bundle = await readArchive(await (await fetch('./marlow.zip')).blob())
const rig = indexAsset(await readGlb(bundle.get('full.glb')!))
scene.add(rig.asset.scene)
const player = new Player(rig)
const service = await readMotion(await (await fetch('./service.kinetic.clip.json')).blob())
const takes = [player.base()!, bindMotion(rig, service)]
function trigger(name: string) {
  const take = takes.find((t) => t.clip.name === name)
  if (!take) throw Error('Unknown take ' + name)
  player.use(take)
  player.seek(0)
}
trigger('Tool change')
player.seek(4)
const tool = socketWorld(rig, 'tool-face')
console.log(tool.position, tool.axis)
```

Call `player.seek(seconds)` before rendering each frame. It updates the animation mixer and the world matrices. The example uses explicit time for deterministic seeking, including the last frame. Follow `timing.loop` and `timing.loopRange` in your clock. The supplied [main.ts](../runtime/main.ts) shows this along with loading a new variant at the previous time. For a conventional glTF player, load a GLB with Three.js `GLTFLoader` and play its embedded `animations[0]` directly when present.

Use a raycaster after the pose is updated. The returned part can own a region inside a single shared draw.

```ts
function pick(ray: THREE.Raycaster) {
  const candidates = rig.surfaces.filter(({ mesh }) => mesh.visible).map(({ mesh }) => mesh)
  const [hit] = ray.intersectObjects(candidates, false)
  const selected = hit && originalPart(rig, hit)
  if (!selected) return
  const { part, region } = selected
  console.log(part.id, part.name, region, part.semantic?.interactionId)
  if (part.semantic?.point) {
    const point = new THREE.Vector3(...part.semantic.point).applyMatrix4(partMatrix(rig, part.id))
    console.log(point)
  }
}
const wheel = subtree(rig, ['drive'])
setVisible(rig, (id) => wheel.has(id))
setVisible(rig, () => true)
```

`setVisible` filters a shared triangle index and updates the hit offsets. It leaves the original geometry and other instances intact. Use it when visibility changes. For a high-frequency animated switch, keep its frames separate at export.

```ts
const perspective = new THREE.PerspectiveCamera()
const orthographic = new THREE.OrthographicCamera()
function cameraAt(seconds: number) {
  player.seek(seconds)
  const timing = player.current?.timing
  return (
    followCamera(perspective, rig.camera, timing, seconds) ??
    followCamera(orthographic, rig.camera, timing, seconds) ??
    rig.camera
  )
}
```

Fit the camera's aspect into the canvas with a centered viewport. For an example see [viewport.ts](../runtime/viewport.ts). To switch detail, load the replacement GLB, bind the same take, seek to the same time and reapply any filters by Studio ID. Only release the old level after the new one succeeds.

```ts
setVisible(rig, () => true)
scene.remove(rig.asset.scene)
player.dispose()
disposeGlb(rig.asset)
```

## Version 1 companion data

Each GLB is self-contained. A bundle is an ordinary stored ZIP containing `full.glb`, `medium.glb`, `distant.glb`, `collision.glb`, `manifest.json`, `README.txt` and optionally `motion.kinetic.clip.json`. The manifest identifies the source, clip, fingerprint, level statistics, sizes and conversion warnings. The example accepts generated bundles up to 512 MiB and individual GLBs up to 256 MiB. Keep assets self-contained and use trusted exports. The bounded ZIP reader accepts only the files and layout emitted by Studio.

Read `asset.scene.userData.kinetic` after loading a GLB. Its format is `kinetic-model`. See the [complete types](../runtime/format.ts) for field names and optional properties.

| Field                                    | Meaning                                                                                                                                 |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `source`, `fingerprint`                  | Project ID, name, revision, document version and structural SHA-256 digest.                                                             |
| `frame`, `camera`                        | Studio-local millimetres, Z up, XYZ Euler degrees. Camera and final glTF world use metres and Y up.                                     |
| `parts`                                  | Visible IDs, names, original parents, instance references, mirror state, authored `rest`, optional starting `baked` pose and semantics. |
| `assemblies`, `occurrences`              | Definition IDs with root IDs, and occurrence root IDs with definition IDs.                                                              |
| `sockets`, `audioAnchors`, `cameraShots` | Local attachment frames, source IDs for sound, shot names and intervals. Audio must be delivered separately.                            |
| `groups`, `explodes`                     | Named source selections and manual offsets.                                                                                             |
| `timing`, `view`                         | Clip name, seconds, requested fps, loop settings, aspect, optional lens changes and the starting camera.                                |
| `level`, `colliders`                     | Detail or collision level and optional body-local shape records.                                                                        |

An independently retained transform is a node with `userData.kineticId`. Under it a node with `userData.kineticOrigin` applies the negative pivot. `partMatrix` reconstructs the current origin for retained and batched parts. `mesh.userData.sourceRanges` stores rows `[id, firstVertex, vertexCount, firstTriangle, triangleCount, region?]`. All offsets are zero-based. See [batching and coordinates](interchange.md#real-time-batches).

A standalone `kinetic-clip` file is versioned JSON for a compatible receiver. It contains the same source, hierarchy, timing and rest data plus `channels`. Each channel has an ID, a property, strictly increasing times in seconds and a flat values array. Position and scale use three values per key. A unit quaternion uses `[x,y,z,w]`. Use linear interpolation and shortest-arc spherical interpolation respectively. Transform positions are anchor translations, including the pivot. The special ID `$camera` uses world metres. Lens tuples contain time, projection, short-axis field of view in degrees and target distance in metres.

The fingerprint covers the ordered structural descriptors of visible nodes and directly used source geometry, including IDs, parents, instance and mirror references, rest transforms and geometry recipes. It intentionally excludes changes in paint, playback, display names, revision and project title. A matching copy can receive a new action. Structural changes or visibility edits generally require a new model. A batched model with no independent anchor for a newly animated part must be exported again with that frame kept separate. The loader also checks IDs, hierarchy, rest pose, time ordering, channel sizes and quaternion lengths. Binding uses resolved Three.js object UUIDs. A clip by itself contains no model geometry and cannot be opened as an animated GLB.

The clip format version and the editable document version are separate. A model and take from document versions 2, 3 or 4 can work together when both exports use the version 1 companion contract and the same rig. For example, adding a crease setting to a part promotes the project to v4 without changing its rest pose or pivot. Adding a child, changing its geometry or moving its pivot changes the structural fingerprint. Re-export the GLB and clip together after such changes.

### Author semantics

Set **Game properties** on parts or groups. A `role` can identify a switch, seat, door, maintenance panel, moving platform, camera position or sound emitter. Use `interactionId` to associate behavior in game code. The optional `point` and `jointAxis` are local to the part. Set `independent` for future control and `category` to classify collision. Use an attachment for a named, oriented socket. A nonzero axis is required for a joint. Custom keys are unique and limited to 32 entries. Values may be bounded text, numbers or booleans. Interpret them as data.

For example, the following node patch works with the ordinary `update` command. To remove the semantics pass `semantic: null`.

```json
{
  "op": "update",
  "id": "selector",
  "patch": {
    "semantic": {
      "role": "Switch",
      "interactionId": "start",
      "point": [0, 0, 5],
      "category": "controls",
      "independent": true,
      "lod": "preserve",
      "custom": [{ "key": "clip", "value": "Press cycle" }],
      "collision": "manual",
      "proxies": [{ "kind": "cylinder", "height": 9, "radius": 8 }]
    }
  }
}
```

## Collision and optional Rapier adapter

Set a collision kind in the export panel and narrow the scope to chosen subtrees if needed. Local rules override inherited rules. **None** omits geometry. **Manual** uses explicit semantic shapes or an existing Studio physics body's colliders. Manual shapes can sit on an otherwise empty frame. Multiple shapes on one owner form a compound. Automatic compound fitting separates connected islands into boxes. A hull can fall back to an enclosing box above 8,192 unique points or on degenerate geometry. Compound fitting falls back above 32 islands or 500,000 input vertices. Conversions appear in the report.

Static meshes use reduced geometry. A moving triangle mesh becomes convex. This can fill gaps and changes contact behavior. Inspect the result, especially around doors and bearings. Use multiple manual shapes for important cavities or clearances. Fixed, dynamic and kinematic records are separate. A moving descendant can have a kinematic proxy even if only its ancestor has a track.

Proxy offsets, size, radius, length and height are in owner-local millimetres. XYZ rotation uses degrees. A box stores full extents. A capsule's `length` is its straight span, excluding hemispheres. Cylinders and capsules point along local Z before the shape rotation. Surface shapes use their corresponding range labels `proxy-0`, `proxy-1` and so on. The integer indexes `colliders`. A single shape can span more than one fragment.

[physics.ts](../runtime/physics.ts) is a separate optional adapter. It accepts an initialized Rapier module and creates body and collider descriptors in Y-up metres. It reconstructs triangles from original ranges, handles compound ownership and converts the axial orientation and half extents. The player ships without importing Rapier at runtime. The example below uses the version pinned in this project's package manifest.

Rapier's `halfExtents()` are local to the collider. The body can carry the change of basis. Rotate the eight signed corners by the collider's world rotation and add its world translation before comparing them with `instance.colliders(id)[0].corners`. The [standalone physics check](../scripts/game-ready/physics.mjs) does this for the Gantry cabinet.

```ts
import R from '@dimforge/rapier3d-compat'
import { rapierDescriptors } from './physics'

await R.init()
const world = new R.World({ x: 0, y: -9.81, z: 0 })
const proxy = indexAsset(await readGlb(bundle.get('collision.glb')!))
const clock = new Player(proxy)
const bodies = rapierDescriptors(R, proxy).map((spec) => {
  const body = world.createRigidBody(spec.desc)
  for (const shape of spec.colliders) world.createCollider(shape, body)
  return { spec, body }
})
function step(nextSeconds: number) {
  clock.seek(nextSeconds)
  for (const { spec, body } of bodies) {
    if (spec.body === 'kinematic') spec.next(body)
  }
  world.step()
}
```

Run `step` at your fixed physics timestep. A simulated dynamic body is controlled by the engine. A baked animation needs an explicit choice of simulation or playback authority. Set game-specific mass, collision filtering, friction, joints and triggers yourself. Primitive owners need uniform scale without shear. Use a hull for fixed nonuniform scaling. If scale changes over time, rebuild the proxy or use rigid motion. When finished, dispose the clock and GLB and call `world.free()`. The integration test in [tests/interchange.test.ts](../tests/interchange.test.ts) creates and advances a real Rapier world.
