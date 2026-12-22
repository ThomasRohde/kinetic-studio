import type { Command, SceneDocument } from '../../core'
import { invalid } from '../../core/errors'
import type { ModelAsset, ModelInfo, ModelOptions } from './schema'

export type BindingKind = 'scene' | 'clip' | 'material' | 'joint'
export type Remap = Record<BindingKind, Record<number, number>>
export type Option = { index: number; name: string }
export type MappingRow = {
  kind: BindingKind
  origin: Option
  candidates: Option[]
  suggested: number
  reason: 'stable' | 'name' | 'missing' | 'ambiguous'
}
export function bindings(model: ModelInfo) {
  return {
    scene: model.scenes.map(({ name }, index) => ({ index, name })),
    clip: model.clips.map(({ name }, index) => ({ index, name })),
    material: model.slots.map((name, index) => ({ index, name })),
    joint: model.joints.map(({ node, name }) => ({ index: node, name })),
  }
}

export function proposeReplacement(old: ModelAsset, next: ModelAsset) {
  const before = bindings(old.model),
    after = bindings(next.model)
  const map: Remap = { scene: {}, clip: {}, material: {}, joint: {} }
  const changes: MappingRow[] = []
  for (const kind of Object.keys(before) as BindingKind[]) {
    const candidates = after[kind]
    for (const origin of before[kind]) {
      const matches = candidates.filter((n) => n.name === origin.name)
      const stable = matches.find((n) => n.index === origin.index)
      const unique = matches.length === 1 && before[kind].filter((n) => n.name === origin.name).length === 1
      const ambiguous = matches.length > 0 && !unique
      const suggested = ambiguous ? -2 : (stable?.index ?? (unique ? matches[0].index : -2))
      map[kind][origin.index] = suggested
      if (!stable || ambiguous)
        changes.push({
          kind,
          origin,
          candidates,
          suggested,
          reason: ambiguous ? 'ambiguous' : matches.length ? 'name' : 'missing',
        })
    }
  }
  return { map, changes }
}

function remapped(options: ModelOptions, old: ModelAsset, next: ModelAsset, map: Remap): ModelOptions {
  const lookup = (kind: BindingKind, index: number) => {
    const target = map[kind][index]
    if (target === undefined || target < -1 || (target === -1 && kind === 'scene'))
      invalid('Resolve the ' + kind + ' mapping for #' + index + ' or keep the existing asset.')
    return target
  }
  const link = { ...options }
  const scene = lookup('scene', options.scene ?? old.model.scene)
  if (options.scene !== undefined || scene !== next.model.scene) link.scene = scene
  const current = options.clip ?? (old.model.clips.length ? 0 : -1)
  const clip = current < 0 ? -1 : lookup('clip', current)
  if (options.clip !== undefined || clip !== (next.model.clips.length ? 0 : -1)) link.clip = clip
  if (clip < 0) {
    delete link.start
    delete link.end
  }
  if (options.materials)
    link.materials = options.materials.flatMap((o) => {
      const slot = lookup('material', o.slot)
      return slot < 0 ? [] : [{ ...o, slot }]
    })
  if (options.retarget?.map)
    link.retarget = {
      ...options.retarget,
      map: options.retarget.map.map((m) => ({ ...m, node: m.node < 0 ? -1 : lookup('joint', m.node) })),
    }
  return link
}

// One transaction for the replacement and every dependent occurrence.
// Rejection, undo and redo cannot leave a scene with mismatched indices.
export function replacementCommands(doc: SceneDocument, asset: ModelAsset, map?: Remap): Command[] {
  const commands: Command[] = [{ op: 'asset', asset }]
  if (!map) return commands
  const old = doc.assets?.find((a): a is ModelAsset => 'model' in a && a.id === asset.id)
  if (!old) invalid('The earlier model is no longer present. Reopen this project and retry.')
  for (const node of doc.nodes) {
    const l = node.living
    if (l?.kind !== 'model' || l.options.assetId !== asset.id) continue
    const options = remapped(l.options, old, asset, map)
    if (JSON.stringify(options) !== JSON.stringify(l.options))
      commands.push({ op: 'update', id: node.id, patch: { living: { kind: 'model', options } } })
  }
  return commands
}
