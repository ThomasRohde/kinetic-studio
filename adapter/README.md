# Kinetic Studio Three adapter

Install the local archive alongside `three@0.187.0`. TypeScript users also need `@types/three@0.187.0`. This ESM package is supplied as a local archive. Its only required peer is the host's Three.js installation. Rapier 0.21.0 is a separate optional peer for `kinetic-studio-three/physics`.

```ts
import { loadGameAsset } from 'kinetic-studio-three'
const source = await loadGameAsset(await file.arrayBuffer(), { signal })
const crane = source.instantiate()
scene.add(crane.root)
crane.actions.sample('crane.travel', 0.6)
crane.actions.sample('crane.lift', 0.25)
crane.update(0)
const control = crane.interactions.require('hoist')
console.log(control.worldPosition())
crane.dispose()
source.dispose()
```

All updates use seconds. Positions returned in world space are Y-up metres. Owner-local transforms use Z-up millimetres. Clones share immutable geometry, textures and base materials. Use overrideMaterial on separately exported owners. The host owns the renderer and any attached objects. Release all instances and their source. A source released first stays valid for existing instances only.

See the [integration guide](https://github.com/ThomasRohde/kinetic-studio/blob/v2.5.0/docs/game-ready.md) for action masks, error handling, level selection, local collection and compatibility. Source modules and compiler settings accompany this archive. Compile with TypeScript 7.1.2 and the listed peers, running `tsc -p tsconfig.json` in the extracted directory.
