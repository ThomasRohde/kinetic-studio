# Game Ready · From crane to game

Use [Gantry in Studio](https://thomasrohde.github.io/kinetic-studio/?example=gantry) or choose **Examples → Game Ready · Gantry**. This original example includes two nested controls, a moving two-leaf gate, a cabinet and an operator point. The [2.5.0 release](https://github.com/ThomasRohde/kinetic-studio/releases/tag/v2.5.0) includes the editable project, settings, built ZIP and adapter. The game loop, physics policy, UI, navigation and input belong to your application.

## 1 · Make two independent controls

1. Open **Game actions** on the timeline. Inspect **Trolley travel** and **Lift and reeve**. The first moves the parent. The second moves the load locally and changes cable length. Raising the load preserves travel.
2. To recreate them, work in a copy. Delete both definitions, leaving the motions in place. Select **New**, fill in the first row below and use **Add part** for each binding. Set **In (s)** to 0 and **Out (s)** to 4. Choose **Normalized**, **Hold pose**, then **Create action**. Repeat for the second row. Alternatively use **Duplicate** and give each copy a unique ID and name before saving. Export just one pair.
3. **Preview saved action** isolates one. **Layer saved actions** opens a preview of the saved set. Scrub the first control, then the second. Confirm the parent holds its offset. Saving, renaming or deleting is undoable. Reopen the project to check the saved IDs. A rename changes only the display name.

| Name | Stable ID | Part and property |
| --- | --- | --- |
| Trolley travel | `crane.travel` | `truck` · Position |
| Lift and reeve | `crane.lift` | `load` · Position and `cable` · Scale |
| Open safety gate | `gate.open` | `gate0` and `gate2` · Position, Once, Hold pose |

A timeline loop seeds the range. You can also use a named shot. **Add selection** takes the selected parts. **Add branch** expands an assembly or parent into explicit changing channels. Review the list again after adding descendants. An action selects existing motion. Author a change on the timeline first, then select position, rotation, scale or imported bone and morph motion. Keep the range within the export window. The reference pose is the export start.

## 2 · Set a budget and inspect the file

Choose **Export → Game asset**, select the bundle profile and expand **Actions**. Choose **Include all** for the three original definitions. In **Optimization & limits** choose **Balanced**, allow instancing and set full detail to 180 model draws and 40,000 triangles. Select the cabinet and two gate owners for collision. The [release settings](https://github.com/ThomasRohde/kinetic-studio/releases/download/v2.5.0/gantry-options.json) express this as a reproducible 24 fps job.

Choose **Inspect result**. Wait for **Encoded result**. A completed job also lets you review the pinned file. The inspector decodes the artifact and uses an independent playhead. Changing a display setting does not re-export the source.

- Select **Source part → power_box** or click the cabinet. Use **Frame part**. Compare materials, overlay and split views. Inspect the part, parent, frame, ranges, interaction and proxy. Enable wireframe to see obscured faces. Inspect medium and distant detail as well.
- Sweep travel to 0.60 and lift to 0.25. Verify both active IDs. **Compare with evaluator** checks the source at the sampled pose. A pose with two different phases cannot generally be represented by a single source time. Check the per-channel values and use the independent world-space probes for final acceptance.
- Use **Save report** to keep the result identity, selected readings and measured costs. A warning about viewer lighting concerns presentation. Missing target, ambiguous binding, failed fit and unsupported requirements need source or consumer changes.

![Gantry export inspector showing surfaces overlaid with the delivered collision boxes](game-ready/overlay.png)

The inspection image uses the editor's full collision selection after an edit and undo. The release ZIP limits collision to the cabinet and two gate owners. Those settings explain the different file sizes and digests.

### Diagnose a cabinet the player catches on

At the default transform the cabinet measures **1.58 × 1.85 × 0.44 m** in game X/Y/Z. Its box half extents are **0.790, 0.925, 0.220 m**. The source full sizes in X/Y/Z are 1,580, 440 and 1,850 mm. A proxy stretching 1.85 m along the game depth axis usually means the conversion was applied twice or skipped.

In a copy, expand **Edit source part**. Change **Box 1 size Y** from 440 to 460 and choose **Apply to source**. The inspected artifact stays at 0.220 m and becomes stale. Rebuild and expect 0.230 m depth half extent. Undo the edit or restore 440 and rebuild. Verify all eight corners after parent rotation, scale and host placement. Check the full sign of a center offset separately from the positive sizes.

Studio uses right-handed Z-up millimetres. The root maps a free point `[x,y,z]` to `[x,z,-y] / 1000` in Y-up metres before host placement. The adapter applies the full chain to a point, the linear part to a direction and the owner transform to a local proxy basis. Use returned world shapes directly. Substituting a world-aligned visual bounding box loses orientation. Keep matching frame IDs at every level.

| Reading | Frame and meaning |
| --- | --- |
| `part.rest` and `part.baked` | Parent-local millimetres. XYZ Euler degrees, dimensionless signed scale, local pivot in millimetres. The authored transform is translation, pivot, rotation, scale and inverse pivot in that matrix product order. |
| `matrix(id, 'local')` | Maps geometry-origin coordinates to the parent in Studio units. `frame(id)` is the retained pivot node. The two origins can differ. |
| `matrix(id)`, `interactions.require(key).worldMatrix()` | Map local millimetres at the geometry origin into host world metres. Read `point` or `worldPosition()` for a semantic contact offset. A joint axis is a direction, without translation. |
| `socket` | Authored position and XYZ rotation belong to the target frame. Use the resolved socket transform for world placement. |
| `collider.shape` | Source owner ID, fixed or moving state, body type, offset in owner-local mm, rotation in XYZ degrees. Box sizes are full lengths. Radius is a radius. Capsule length is the straight section between hemisphere centers. Cylinder height excludes any caps beyond the flat ends. |
| `collider.matrix`, `center` | The matrix maps shape-local Y-up metres to world metres including owner and host transforms. The center is its world translation. |
| `dimensions`, `halfExtents`, `radius`, `straightLength` | Local primitive dimensions in metres before inherited scale. The capsule's full height includes both radii. Box half extents are half the full size along each local axis. |
| `corners`, `bounds`, `worldSize` | Eight transformed points for boxes, the axis-aligned world bounds and their full XYZ size in metres. Hull or mesh bounds come from the owner geometry. Use vertices for exact surfaces. |

### Choose the trade-off deliberately

The opt-in planner works inside each compatible rigid material and retained frame. It accounts for index expansion, shared buffers and 64 bytes per instance matrix. It checks matching geometry, orientation, positive uniform scale and exact transform reconstruction. Alpha, transmission, reflections and incompatible transforms stay on their safe paths. Animation, semantics, sockets, collision and explicit protection constrain merging. Use `separateIds` for future transforms and individual material changes. A pickable triangle range alone does not provide an independent frame.

| Choice | Behavior when sharing would save geometry bytes |
| --- | --- |
| `low-draw` | Instance an entire eligible group. Keep mixed groups batched. |
| `balanced` | Also split off runs of at least eight identical copies saving at least 32 KiB. |
| `low-memory` | Accept smaller positive savings even if that creates another draw. |
| `instancing: "off"` | Choose the portable geometry path. Check required extensions in every exported file. |

A bundle carries full, medium, distant and collision variants. Use `optimization.budgets` with any corresponding level key. Each takes positive integer `modelDraws`, `triangles` and `geometryBytes` limits. `deliveryBytes` applies to the whole final file. Set `onExceeded` to `warn` or `block`. A level overrides the global policy and `severity` by metric overrides the level. Review estimates, then check the encoded output. A block means adjust the plan, source or budget and submit a new job. No parts are dropped to meet a budget. A model draw is a structural cost. Culling and shadow passes can change actual calls in either direction. [See the measured costs](game-ready-evidence.md).

## 3 · Collect the approved job

**Interactive.** Queue the job, open **Export → Jobs** and review the exact result. Use the normal download flow, or expand **Authorize a local transfer** for a trusted host. Set the intended recipient and scope. **Revoke** invalidates access. Send authorization material only to the intended local consumer using a private channel. Never paste a grant or file payload into chat.

**Unattended.** Use a trusted checkout of this release with dependencies installed and a WebMCP-capable local Chrome. The collector builds an isolated editor, serves only local inputs to an ephemeral context and checks the stamped project. This bootstrap is excluded from the published site. No local HTTP listener, editor profile, picker or download is needed. The runner requires a destination supporting hard links and refuses to replace an existing file.

From the Studio root, save the two release inputs as `gantry.kinetic.json` and `gantry-options.json` in `.test/adapter/`, or generate them with the first two PowerShell lines.

```powershell
$env:KINETIC_GANTRY = "1"
npm test -- tests/game-ready.test.ts
npm run build:collector
npm run collect -- --deny game .test/adapter/gantry.kinetic.json .test/denied gantry.zip .test/adapter/gantry-options.json
npm run collect -- --authorize game .test/adapter/gantry.kinetic.json .test/approved gantry.zip .test/adapter/gantry-options.json 8388608 10
```

The denial is an expected nonzero exit with **zero received bytes**. Run the authorized command separately only with permission for that file, recipient, directory, byte allowance and duration. Example scope is 8 MiB for 10 minutes. Default is 128 MiB for 15 minutes, maximum one hour. Rebuild into a fresh directory. `game`, `project` and `wav` require separate grants. A project can contain editable source and media. Rights checks remain in force. A host without native WebMCP or an artifact exceeding the 128 MiB read cap uses interactive delivery.

The [runner](../scripts/game-ready/collect.mjs) pins the input hash, job and result identity. It checks each independently encoded range, hashes bytes incrementally and publishes only the verified length and SHA-256. A lost reply retries the same offset on the same living job. A different digest, a new process or a released job requires a fresh authorized transfer from zero. A stopped transfer never resumes rendering. Browser hashing reads the capped Blob once. Retain the receipt, which omits credentials, content and paths. See [production jobs](production.md) for stale and pinned handling.

## 4 · Install the adapter in a separate game

Download the tarball from the release. Check its digest before installing. The archive is browser ESM with declarations and corresponding source, licensed GPL-3.0-or-later. Three.js 0.187.0 is a production peer. Use one Three installation. The optional `kinetic-studio-three/physics` import needs a host installation of `@dimforge/rapier3d-compat@0.21.0`. The adapter carries no editor, React or modeling kernel. Review the [package](../adapter/README.md), [license](../LICENSE) and each asset's credits when choosing distribution terms for a game.

```sh
npm install ./kinetic-studio-three-2.5.0.tgz three@0.187.0
npm install --save-dev @types/three@0.187.0
```

Here is the integration boundary. The caller supplies the File, scene and render loop. The [complete browser example](../adapter/consumer) also sets up a camera, lights, picking and controls.

```ts
import { loadGameAsset } from 'kinetic-studio-three'
import type { Scene } from 'three'

export async function mount(file: Blob, scene: Scene, signal?: AbortSignal) {
  const source = await loadGameAsset(file, { signal })
  const crane = source.instantiate()
  scene.add(crane.root)
  crane.actions.sample('crane.travel', 0.60)
  crane.actions.sample('crane.lift', 0.25)
  crane.update(0)
  const operator = crane.interactions.require('hoist')
  console.log(operator.worldPosition(), crane.colliders('power_box'))
  return {
    crane,
    update(seconds: number) { crane.update(seconds) },
    dispose() {
      crane.dispose()
      source.dispose()
    }
  }
}
```

![The original Gantry model in the external Three.js consumer at a different playhead position](game-ready/consumer.png)

### Run the external consumer against your exact result

```sh
npm run adapter:pack
npm run adapter:verify -- .test/approved/gantry.zip
```

Verification installs the archive in a clean temporary directory, builds the TypeScript consumer, renders the collected ZIP, tests interaction and tears it down. It uses the npm cache by default. Allow normal dependency retrieval with `KINETIC_INSTALL_ONLINE=1` if the cache is empty and retrieval is permitted. Set `KINETIC_BROWSER` to a supported installed Playwright channel for the collector and consumer.

To check the separate physics entry, append `--physics` to this Gantry verification command. The script first verifies the core installation on its own. It then installs Rapier 0.21.0 in the disposable consumer and checks cabinet dimensions and motion of both leaves in a stepped world. See [the complete test](../scripts/game-ready/physics.mjs).

### API and ownership

- **Decode once.** `loadGameAsset` accepts Blob, ArrayBuffer or Uint8Array. Use `{signal, clips: [matchingBytes]}` to validate companion files before mounting. `source.report` includes the source stamp, fingerprint, level costs and action list. `verified` concerns embedded ZIP entry digests. Verify the outer file independently. Keep the last working instance until a replacement succeeds.
- **Clone deliberately.** Call `source.instantiate()` four times to get four independent poses. Sample different phases, set visibility and use `overrideMaterial(id, edit)` on an independent surface. Omit the callback to restore it. Do not edit shared materials, textures or geometry directly. A source released first will survive for active instances only. Dispose each instance and source. Inspect `source.resources` during teardown. The application owns the renderer, externally attached objects, extra textures, input handlers and event loop.
- **Query by identity.** `part(id)` reads the descriptor. `occurrence(sourceId, rootId)` disambiguates a reusable part. `findRole` and `interactions.find` return lists. `interactions.require` demands one. Use `matrix(id, 'local')` for the owner-relative frame, `matrix(id)` for the world transform, `point` for the contact, `direction` for the joint axis, `bounds` for geometry and `colliders` for tagged proxies. `socket(id)` reads an exported socket. `attach(ownerId, object)` attaches to a retained owner and returns a detach function. Update transforms before reading. `frame` fails on a merged owner. Re-export it with `separateIds`.
- **Play.** `actions.list` and `actions.active` expose available and current actions. `sample(id, phase)` clamps to 0–1. `seek(id, seconds)` uses clip-relative time. Pause before scrubbing an already playing layer to hold the sample. Use `play(id, {repeat: true, speed: 0.5})`, `speed(id, rate)`, `pause(id)` and `reverse(id)`. Advance each instance with nonnegative elapsed seconds. A one-shot pauses at the end. `stop(id, 'hold')` leaves the pose and `stop(id, 'rest')` restores controlled channels. Omitting the second argument uses the authored stop policy.
- **Compose.** Disjoint owner/property masks combine. A conflict throws before mutation. `play(id, {policy: 'replace'})` removes each conflicting layer as a unit. Unwritten values hold. `crossfade(id, 0.2)` transitions from the current values to the incoming action over 0.2 seconds with shortest-path quaternion interpolation. Use sampled keys for long turns. There is no implicit additive mixing or event system.
- **Bind more motion.** For a matching standalone clip, call `actions.add(await loadGameClip(bytes), alias)` on the instance, importing `loadGameClip` from the package. Across two projects using the identical imported actor, `pairActor(target.rig, source.rig, targetId, sourceId)` checks source hash, controls and hierarchy. Bind before sampling. For each pose, reset the pair, sample both actors and call `mix(weight)` in [0,1]. Pair each level you drive. This preserves independent root placement. Different skeletons require separate authoring.
- **Pick and switch detail.** Pass a normal Three intersection to `instance.resolveHit(hit)`. Ignore undefined results. Keep the original intersection, including `instanceId` and triangle index. `setVisible(id, false)` filters a subtree. Force a delivered level with `setDetail('medium')` or choose `setDetail('auto')` and supply `{distanceM, viewportHeight, fovDeg}` as the second argument to `update` each frame. Projected error uses 1 pixel and 0.15 hysteresis by default. Use actual drawing-buffer height and vertical FOV. A GLB has just its exported level. A ZIP can keep all levels resident, with a corresponding memory cost. Collision remains a separate query.
- **Recover.** Treat unknown capabilities, damaged entries, conflicting channels and missing target IDs as errors. Log the diagnostic and source revision without file contents. Rebuild a matched model and clip when a new channel needs a previously merged owner. Do not substitute similarly named meshes.

### Move an older game across in stages

Load the unchanged 2.4.1 files first. Retain the single take and ordinary clip workflow. Record screenshots and ray hits. Replace metadata lookups with typed queries, then replace custom grouping with a protected runtime export. Add independent masks and remove custom animation splitting. Check at least one close and one distant camera before selecting a policy. Measure both buffer size and renderer counters with your own shadows and effects.

For another engine, read the [interchange format](interchange.md) and [runtime reference](runtime.md). An animation-capable glTF viewer can play a selected named take. It needs to implement every declared required extension, plus any application-specific picking, wind, contact and LOD semantics you rely on. For older players omit new options and test the resulting file. New optional authoring fields are not a guarantee of backward editing support. Keep the original editable file.

See [WebMCP](webmcp.md), the [engineering ledger](game-ready-ledger.md) and [measurement report](game-ready-evidence.md) for automation, migration evidence and limitations.
