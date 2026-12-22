import { invalid } from '../../core/errors'
import { array, get, integer, label, object, type Access, type Row } from './check'
import {
  MODEL_MAX_BONES,
  MODEL_MAX_CLIPS,
  MODEL_MAX_MATERIALS,
  MODEL_MAX_MORPHS,
  MODEL_MAX_NODES,
  MODEL_MAX_SCENES,
  MODEL_MAX_TRACKS,
  MODEL_MAX_TRIANGLES,
  MODEL_MAX_VERTICES,
  type ModelInfo,
} from './schema'

export function checkGraph(d: Row, specs: Access[]) {
  const nodes = array(d.nodes, MODEL_MAX_NODES, 'nodes', true)
  const meshes = array(d.meshes, MODEL_MAX_NODES, 'meshes', true)
  const materials = array(d.materials, MODEL_MAX_MATERIALS, 'materials')
  const scenes = array(d.scenes, MODEL_MAX_SCENES, 'scenes', true)
  const animations = array(d.animations, MODEL_MAX_CLIPS, 'animation clips')
  const skins = array(d.skins, MODEL_MAX_BONES, 'skins')
  const scene = integer(d.scene ?? 0, scenes.length - 1, 'default scene')
  const slots = materials.map((m, i) => {
    object(m, 'material')
    if (m.alphaMode !== undefined && !['OPAQUE', 'MASK', 'BLEND'].includes(m.alphaMode))
      invalid('Unsupported alpha mode.')
    for (const key of ['metallicFactor', 'roughnessFactor']) {
      const factor = m.pbrMetallicRoughness?.[key]
      if (factor !== undefined && (typeof factor !== 'number' || factor < 0 || factor > 1))
        invalid('Invalid metallic or roughness factor.')
    }
    function textures(row: Row) {
      for (const [key, value] of Object.entries(row)) {
        if (key.endsWith('Texture')) {
          object(value, 'material texture')
          get(d.textures ?? [], value.index, 'material texture')
          integer(value.texCoord ?? 0, 3, 'UV channel')
        } else if (value && typeof value === 'object' && !Array.isArray(value)) textures(value)
      }
    }
    textures(m)
    return label(m.name, 'Material ' + (i + 1))
  })
  let morphs = 0,
    primitives = 0,
    expandedMorphs = 0,
    renormalized = 0,
    sourceVertices = 0,
    sourceTriangles = 0
  const meshStats = meshes.map((mesh) => {
    object(mesh, 'mesh')
    const parts = array(mesh.primitives, 1024, 'primitives', true)
    let vertices = 0,
      triangles = 0,
      maxJoint = -1,
      targetCount = -1
    for (const p of parts) {
      if (++primitives > 8192) invalid('Model exceeds 8,192 mesh primitives.')
      object(p, 'primitive')
      if ((p.mode ?? 4) !== 4) invalid('Triangulate strips, fans, lines and points before import.')
      if (p.material !== undefined) get(materials, p.material, 'material slot')
      const a = object(p.attributes, 'vertex attributes')
      const position = get(specs, a.POSITION, 'POSITION')
      if (position.shape !== 'VEC3' || position.count > MODEL_MAX_VERTICES)
        invalid('Invalid POSITION vertex count or type.')
      const indices = p.indices === undefined ? undefined : get(specs, p.indices, 'triangle indices')
      if (
        indices &&
        (indices.shape !== 'SCALAR' ||
          ![5121, 5123, 5125].includes(indices.component) ||
          indices.max >= position.count)
      )
        invalid('Triangle indices must be unsigned scalars within the vertex count.')
      const count = indices?.count ?? position.count
      if (count % 3) invalid('Triangles require complete triples of indices or vertices.')
      vertices += position.count
      triangles += count / 3
      sourceVertices += position.count
      sourceTriangles += count / 3
      if (sourceVertices > MODEL_MAX_VERTICES || sourceTriangles > MODEL_MAX_TRIANGLES)
        invalid('Source geometry exceeds 2 million vertices or triangles.')
      if (a.JOINTS_1 !== undefined || a.WEIGHTS_1 !== undefined)
        invalid('Limit skin influences to four per vertex and normalize weights.')
      if ((a.JOINTS_0 === undefined) !== (a.WEIGHTS_0 === undefined)) invalid('Pair JOINTS_0 with WEIGHTS_0.')
      for (const [kind, id] of Object.entries(a)) {
        const attr = get(specs, id, 'attribute ' + kind)
        if (attr.count !== position.count) invalid('Vertex attribute count mismatch for ' + kind + '.')
        if (
          !/^(POSITION|NORMAL|TANGENT|TEXCOORD_[0-3]|COLOR_0|JOINTS_0|WEIGHTS_0|_[A-Za-z0-9_]+)$/.test(kind)
        )
          invalid('Unsupported attribute ' + kind + '. Use up to four UV sets and one color set.')
        const shape = kind.startsWith('TEXCOORD')
          ? 'VEC2'
          : kind === 'POSITION' || kind === 'NORMAL'
            ? 'VEC3'
            : 'VEC4'
        if (!kind.startsWith('_') && attr.shape !== shape && !(kind === 'COLOR_0' && attr.shape === 'VEC3'))
          invalid('Invalid attribute shape for ' + kind + '.')
        if (kind === 'JOINTS_0') {
          if (![5121, 5123].includes(attr.component) || d.accessors[id as number].normalized)
            invalid('Joint indices must be unsigned, unnormalized bytes or shorts.')
          maxJoint = Math.max(maxJoint, attr.max)
        }
        if (kind === 'WEIGHTS_0') {
          if (
            attr.min < 0 ||
            ![5121, 5123, 5126].includes(attr.component) ||
            (attr.component !== 5126 && !d.accessors[id as number].normalized)
          )
            invalid('Invalid skin weights.')
          const max = attr.component === 5126 ? 1 : attr.component === 5121 ? 255 : 65535
          for (let index = 0; index < attr.count; index++) {
            const sum = attr.read(index) + attr.read(index, 1) + attr.read(index, 2) + attr.read(index, 3)
            if (sum <= 0 || attr.max > max + 0.00001)
              invalid('Skin weights need positive totals and values between 0 and 1.')
            if (Math.abs(sum / max - 1) > 0.0005) renormalized++
          }
        }
      }
      const targets = array(p.targets, MODEL_MAX_MORPHS, 'morph targets')
      if (targetCount !== -1 && targetCount !== targets.length)
        invalid('All primitives in a mesh need the same morph count.')
      targetCount = targets.length
      expandedMorphs += targetCount * position.count
      if (expandedMorphs > 4_000_000)
        invalid('Model exceeds four million morph vertices. Reduce target count or mesh detail.')
      for (const t of targets)
        for (const [kind, id] of Object.entries(object(t, 'morph target'))) {
          const attr = get(specs, id, 'morph target ' + kind)
          if (
            !['POSITION', 'NORMAL', 'TANGENT'].includes(kind) ||
            attr.count !== position.count ||
            attr.shape !== 'VEC3'
          )
            invalid('Morph targets require matching POSITION, NORMAL or TANGENT deltas.')
        }
    }
    if (mesh.weights !== undefined) checkVector(mesh.weights, targetCount, 'mesh weights')
    morphs += targetCount
    return { vertices, triangles, maxJoint, targetCount, parts: parts.length }
  })
  const parents = new Map<number, number>()
  const boneIds = new Set<number>()
  for (const s of skins) {
    object(s, 'skin')
    const joints = array(s.joints, MODEL_MAX_BONES, 'skin joints', true)
    if (new Set(joints).size !== joints.length) invalid('A skin cannot repeat a joint.')
    for (const n of joints) {
      get(nodes, n, 'joint node')
      boneIds.add(n)
    }
    if (s.skeleton !== undefined) get(nodes, s.skeleton, 'skeleton root')
    if (s.inverseBindMatrices !== undefined) {
      const attr = get(specs, s.inverseBindMatrices, 'inverse bind matrices')
      if (attr.shape !== 'MAT4' || attr.component !== 5126 || attr.count < joints.length)
        invalid('Each joint needs a float MAT4 inverse bind matrix.')
    }
  }
  if (boneIds.size > MODEL_MAX_BONES) invalid('Model exceeds 512 joints.')
  let vertices = 0,
    triangles = 0,
    draws = 0
  const names = nodes.map((node, i) => {
    object(node, 'node')
    if (node.matrix !== undefined) {
      if (node.rotation || node.translation || node.scale)
        invalid('A node may use a matrix or TRS, not both.')
      checkVector(node.matrix, 16, 'matrix')
    }
    if (node.rotation !== undefined) {
      checkVector(node.rotation, 4, 'rotation')
      if (Math.abs(Math.hypot(...node.rotation) - 1) > 0.002)
        invalid('Expected a normalized rotation quaternion.')
    }
    if (node.scale !== undefined) checkVector(node.scale, 3, 'scale')
    if (node.translation !== undefined) checkVector(node.translation, 3, 'translation')
    if (node.mesh !== undefined) {
      const stats = get(meshStats, node.mesh, 'node mesh')
      vertices += stats.vertices
      triangles += stats.triangles
      draws += stats.parts
      if (vertices > MODEL_MAX_VERTICES || triangles > MODEL_MAX_TRIANGLES || draws > 8192)
        invalid('Model exceeds 2 million vertices, 2 million triangles or 8,192 draws.')
      if (node.weights !== undefined) checkVector(node.weights, stats.targetCount, 'node weights')
      if (node.skin !== undefined) {
        const skin = get(skins, node.skin, 'skin')
        if (
          stats.maxJoint < 0 ||
          stats.maxJoint >= skin.joints.length ||
          meshes[node.mesh].primitives.some((p: Row) => p.attributes.JOINTS_0 === undefined)
        )
          invalid('Missing skin weights or out-of-range joint index.')
      }
    } else if (node.skin !== undefined) invalid('A skin needs a mesh.')
    for (const child of array(node.children, MODEL_MAX_NODES, 'children')) {
      get(nodes, child, 'child node')
      if (parents.has(child)) invalid('Each node must have one parent at most.')
      parents.set(child, i)
    }
    const original = label(node.name, 'Node ' + (i + 1))
    // Mixer bindings must be unique and cannot include path syntax. Retain
    // source names separately for the inspector and interchange.
    node.name = 'gltf_node_' + i
    return original
  })
  for (let i = 0; i < nodes.length; i++) {
    let current: number | undefined = i
    for (let depth = 0; current !== undefined; depth++) {
      if (depth > 96) invalid('Cyclic node graph or hierarchy deeper than 96 levels.')
      current = parents.get(current)
    }
  }
  const members = scenes.map((s) => {
    object(s, 'scene')
    const roots = array(s.nodes, MODEL_MAX_NODES, 'scene roots', true)
    const seen = new Set<number>()
    function add(index: number) {
      if (seen.has(index)) invalid('Duplicate scene root or cyclic graph.')
      seen.add(index)
      const n = get(nodes, index, 'scene node')
      for (const child of n.children ?? []) add(child)
    }
    for (const root of roots) {
      if (parents.has(root)) invalid('Scene root has a parent.')
      add(root)
    }
    for (const index of seen) {
      const s = nodes[index].skin
      if (s !== undefined && skins[s].joints.some((n: number) => !seen.has(n)))
        invalid('All joints of a skinned mesh must belong to its scene.')
    }
    return seen
  })
  const joints = [...boneIds].map((node) => ({
    node,
    name: names[node],
    ...(parents.has(node) ? { parent: parents.get(node) } : {}),
  }))
  const sockets = names.flatMap((name, node) =>
    !boneIds.has(node) &&
    nodes[node].mesh === undefined &&
    /(?:^|[_. -])(socket|attachment|mount|locator|pivot|pin)(?:$|[_. -])/i.test(name)
      ? [{ node, name, ...(parents.has(node) ? { parent: parents.get(node) } : {}) }]
      : [],
  )
  let channelCount = 0,
    keyCount = 0
  const clips: ModelInfo['clips'] = animations.map((animation, clipIndex) => {
    object(animation, 'animation')
    if (animation.parameters !== undefined) invalid('Convert legacy animation parameters to glTF 2.0.')
    const channels = array(animation.channels, MODEL_MAX_TRACKS, 'animation channels', true)
    const samplers = array(animation.samplers, MODEL_MAX_TRACKS, 'animation samplers', true)
    const written = new Set<string>(),
      interpolation = new Set<'STEP' | 'LINEAR' | 'CUBICSPLINE'>()
    let start = Infinity,
      end = 0
    for (const channel of channels) {
      if (++channelCount > MODEL_MAX_TRACKS) invalid('Model exceeds 8,192 animation channels.')
      object(channel, 'animation channel')
      const target = object(channel.target, 'animation target')
      const node = get(nodes, target.node, 'animation node')
      if (node.matrix !== undefined) invalid('Animated nodes must use TRS.')
      if (!['translation', 'rotation', 'scale', 'weights'].includes(target.path))
        invalid('Unsupported animation target path.')
      const destination = target.node + '.' + target.path
      if (written.has(destination)) invalid('Duplicate animation target ' + destination + '.')
      written.add(destination)
      const sampler = object(get(samplers, channel.sampler, 'animation sampler'), 'sampler')
      const input = get(specs, sampler.input, 'key times')
      const output = get(specs, sampler.output, 'key values')
      const method = sampler.interpolation ?? 'LINEAR'
      if (!['STEP', 'LINEAR', 'CUBICSPLINE'].includes(method)) invalid('Unsupported animation interpolation.')
      interpolation.add(method)
      keyCount += input.count
      if (keyCount > 2_000_000) invalid('Model exceeds two million animation keys.')
      if (input.component !== 5126 || input.shape !== 'SCALAR' || input.min < 0 || input.max > 86400)
        invalid('Use nonnegative float key times up to one day.')
      for (let j = 1; j < input.count; j++)
        if (input.read(j) <= input.read(j - 1)) invalid('Key times must increase strictly.')
      const shape = target.path === 'rotation' ? 'VEC4' : target.path === 'weights' ? 'SCALAR' : 'VEC3'
      const width =
        target.path === 'weights' ? get(meshStats, node.mesh, 'animated morph mesh').targetCount : 1
      const factor = method === 'CUBICSPLINE' ? 3 : 1
      if (output.shape !== shape || output.count !== input.count * factor * width)
        invalid('Animation keys and output values do not match for ' + destination + '.')
      if (target.path === 'rotation' && output.component === 5126) {
        for (let i = factor === 3 ? 1 : 0; i < output.count; i += factor) {
          if (
            Math.abs(
              Math.hypot(output.read(i), output.read(i, 1), output.read(i, 2), output.read(i, 3)) - 1,
            ) > 0.002
          )
            invalid('Use normalized animation quaternions.')
        }
      }
      start = Math.min(start, input.min)
      end = Math.max(end, input.max)
    }
    return {
      name: label(animation.name, 'Clip ' + (clipIndex + 1)),
      start,
      end,
      duration: end - start,
      tracks: channels.length,
      interpolation: [...interpolation],
    }
  })
  return {
    scene,
    names,
    members,
    renormalized,
    stats: {
      triangles,
      vertices,
      nodes: nodes.length,
      meshes: meshes.length,
      materials: slots.length,
      slots,
      bones: joints.length,
      joints,
      ...(sockets.length ? { sockets } : {}),
      skins: skins.length,
      morphs,
      clips,
    },
  }
}

function checkVector(input: unknown, length: number, kind: string) {
  if (!Array.isArray(input) || input.length !== length || !input.every(Number.isFinite))
    invalid('Invalid ' + kind + ' components.')
}
