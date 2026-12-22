import * as T from 'three'
import type { Cast } from '../../living/runtime'
import type { Drawing } from './group'

export function rigLayers(cast: Cast | undefined, plan: Drawing) {
  const joints: T.Bone[] = [],
    sockets: T.Object3D[] = []
  const rows: { owner: string; mesh: T.Mesh }[] = []
  for (const [owner, o] of cast ?? []) {
    if (o.source.hidden) continue
    o.frame.traverseVisible((node) => {
      if (node.userData.diagnostic) return
      if (node instanceof T.Mesh) rows.push({ owner, mesh: node })
      if (!plan.primary.has(owner) && !plan.secondary.has(owner)) return
      if (node instanceof T.Bone) joints.push(node)
      if (node.userData.socket) sockets.push(node)
    })
  }
  const weights = new Map<T.SkinnedMesh, number>()
  if (plan.mode === 'weights') {
    const target = plan.bone?.toLowerCase()
    let found = false
    for (const { mesh, owner } of rows) {
      if (!plan.primary.has(owner) && !plan.secondary.has(owner)) continue
      if (!(mesh instanceof T.SkinnedMesh)) continue
      const index = target
        ? mesh.skeleton.bones.findIndex((b) =>
            [b.name, b.userData.semantic, b.userData.joint, b.userData.sourceName].some(
              (n) => typeof n === 'string' && n.toLowerCase() === target,
            ),
          )
        : -1
      if (!target || index >= 0) found = true
      weights.set(mesh, target && index < 0 ? -2 : index)
    }
    if (!found)
      throw Error(
        plan.bone
          ? 'No skinned joint named ' + plan.bone + '. Check the joint list or use strongest influence.'
          : 'Choose an actor with skin weights.',
      )
  }
  if (plan.mode === 'skeleton' && !joints.length && !sockets.length)
    throw Error('Choose a rigged actor or mechanism with sockets.')
  function pose(group: T.Group) {
    if (plan.mode !== 'skeleton') return
    const points: number[] = [],
      edges: number[] = [],
      anchors: number[] = []
    const tmp = new T.Vector3()
    for (const j of joints) {
      const p = tmp.setFromMatrixPosition(j.matrixWorld).toArray()
      points.push(...p)
      if (j.parent instanceof T.Bone)
        edges.push(...p, ...tmp.setFromMatrixPosition(j.parent.matrixWorld).toArray())
    }
    for (const a of sockets) anchors.push(...tmp.setFromMatrixPosition(a.matrixWorld).toArray())
    const geometry = (v: number[]) =>
      new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(v, 3))
    const common = { depthWrite: false, depthTest: false, toneMapped: false, transparent: true }
    const line = new T.LineSegments(geometry(edges), new T.LineBasicMaterial({ ...common, color: '#36eafb' }))
    line.renderOrder = 90
    group.add(line)
    for (const [arr, size, color, order] of [
      [points, 4, '#e1fcff', 91],
      [anchors, 9, '#ff912a', 92],
    ] as const) {
      if (!arr.length) continue
      const marks = new T.Points(
        geometry(arr),
        new T.PointsMaterial({ ...common, size, sizeAttenuation: false, color }),
      )
      marks.renderOrder = order
      group.add(marks)
    }
  }
  return { rows, pose, weights }
}

// Read the live attributes in the vertex shader. No modified color buffer,
// duplicated skeleton or rest-pose mesh, including on a change of wildlife LOD.
export function weightLayer(joint: number) {
  const m = new T.MeshBasicMaterial({ side: T.DoubleSide, toneMapped: false })
  m.customProgramCacheKey = () => 'kinetic-influences-1'
  m.onBeforeCompile = (shader) => {
    shader.uniforms.focusJoint = { value: joint }
    shader.vertexShader =
      'uniform float focusJoint; varying float weightValue;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          'weightValue=focusJoint==-1.0 ? max(max(skinWeight.x,skinWeight.y),max(skinWeight.z,skinWeight.w)) : dot(skinWeight,vec4(equal(skinIndex,vec4(focusJoint))));',
        ].join('\n'),
      )
    shader.fragmentShader =
      'varying float weightValue;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        [
          '#include <color_fragment>',
          'float q=clamp(weightValue,0.0,1.0);',
          'vec3 cool=mix(vec3(.012,.032,.17),vec3(.04,.77,.85),smoothstep(0.0,.38,q));',
          'vec3 warm=mix(vec3(1.,.89,.1),vec3(.94,.028,.01),smoothstep(.59,.98,q));',
          'diffuseColor.rgb=mix(cool,warm,smoothstep(.35,.65,q));',
        ].join('\n'),
      )
  }
  return m
}
