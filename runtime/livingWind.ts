import * as T from 'three'

/** Standalone post-load extension for Studio vegetation. No project, editor
 * state, shader registry, network request or animation loop required. */
export type WindClimate = {
  speed: number
  gust: number
  direction: number
  keys?: readonly { time: number; speed: number }[]
}
type Basis = 'studio' | 'glTF'
const DEG = Math.PI / 180
function bounded(n: unknown, min: number, max: number, fallback = 0) {
  return typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}
function speedAt(c: WindClimate, t: number) {
  let value = bounded(c.speed, 0, 35),
    prev = 0
  if (Array.isArray(c.keys))
    for (const key of c.keys.slice(0, 256)) {
      const time = bounded(key?.time, 0, 86400, prev)
      const speed = bounded(key?.speed, 0, 35, value)
      if (t < time) {
        const u = Math.max(0, (t - prev) / (time - prev))
        value += (speed - value) * u * u * (3 - 2 * u)
        break
      }
      value = speed
      prev = time
    }
  return Math.min(
    35,
    value * (1 + bounded(c.gust, 0, 1) * (0.65 * Math.sin(t * 0.89) + 0.35 * Math.sin(2.51 * t))),
  )
}

/** Attribute values are authored mm/(m/s) in the source mesh. The GLB wraps
 * that mesh in an ordinary Y-up metre conversion, including instanced TRS.
 * Reconstruct the phase in Studio coordinates before sampling the gust. */
export function bindCanopy(material: T.MeshStandardMaterial, response: number, basis: Basis) {
  const wind = { value: new T.Vector4(0, 0, 0, 0) }
  const depth = new T.MeshDepthMaterial({
    depthPacking: T.RGBADepthPacking,
    side: material.side,
    map: material.map,
    alphaTest: material.alphaTest,
  })
  const gltf = basis === 'glTF'
  const attr = gltf ? '_flex' : 'flex'
  const sway =
    /* glsl */ `
    mat4 flora = modelMatrix;
    #ifdef USE_INSTANCING
      flora *= instanceMatrix;
    #endif
    vec3 worldRest=(flora*vec4(position,1.0)).xyz;
    ` +
    (gltf ? 'worldRest=vec3(worldRest.x,-worldRest.z,worldRest.y)*1000.0;' : '') +
    `
    float phase=.00038*dot(livingWind.xy,worldRest.xy)-livingWind.w*1.72;
    float gust=.57+.28*sin(phase)+.15*sin(.63*phase+.00021*worldRest.y+.036*livingWind.w);
    float flutter=sin(dot(worldRest,vec3(.0043,-.009,.0061))+livingWind.w*5.);
    mat3 axes=mat3(normalize(flora[0].xyz),normalize(flora[1].xyz),normalize(flora[2].xyz));
    vec3 field=vec3(livingWind.xy*gust,.09*flutter);
    ` +
    (gltf ? 'field=vec3(field.x,field.z,-field.y);' : '') +
    `
    transformed+=(field*axes)*livingWind.z*` +
    attr +
    ';'
  for (const m of [material, depth]) {
    m.onBeforeCompile = (shader) => {
      shader.uniforms.livingWind = wind
      shader.vertexShader =
        'uniform vec4 livingWind;\nattribute float ' +
        attr +
        ';\n' +
        shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + sway)
      if (m === material) {
        shader.vertexShader =
          'varying float leafFlex;\n' +
          shader.vertexShader.replace(
            '#include <color_vertex>',
            '#include <color_vertex>\nleafFlex=' + attr + ';',
          )
        shader.fragmentShader =
          'varying float leafFlex;\n' +
          shader.fragmentShader.replace(
            '#include <opaque_fragment>',
            `
            if(!gl_FrontFacing) outgoingLight+=diffuseColor.rgb*min(.13,leafFlex*.019);
            #include <opaque_fragment>`,
          )
      }
    }
    m.customProgramCacheKey = () => basis + (m === material ? '-living-canopy-2' : '-living-canopy-depth-2')
    m.needsUpdate = true
  }
  return {
    material,
    depth,
    seek(seconds: number, speed = 0, direction = 225) {
      wind.value.set(
        -Math.sin(direction * DEG),
        -Math.cos(direction * DEG),
        bounded(speed * response, 0, 18),
        seconds,
      )
    },
  }
}

/** Install only on meshes carrying the generated extension. Material clones
 * borrow the original textures. Detach this adapter before disposing a GLB. */
export function attachLivingWind(root: T.Object3D, climate?: WindClimate) {
  const c: WindClimate = climate ??
    root.userData.kineticLiving?.climate ?? { speed: 0, direction: 225, gust: 0 }
  const installed = new Map<T.MeshStandardMaterial, ReturnType<typeof bindCanopy>>()
  const undo: (() => void)[] = []
  const geometries = new Set<T.BufferGeometry>()
  let meshes = 0
  const maps = new Set<T.Texture>()
  root.traverse((m) => {
    if (!(m instanceof T.Mesh) || !(m.material instanceof T.MeshStandardMaterial)) return
    const g = m.geometry as T.BufferGeometry
    const flex = g.getAttribute('_flex')
    const source = m.material
    if (
      !flex ||
      flex.itemSize !== 1 ||
      flex.count !== g.getAttribute('position')?.count ||
      (!m.userData.canopy && source.userData.wind?.attribute !== '_FLEX')
    )
      return
    if (source.map && !maps.has(source.map)) {
      const map = source.map
      maps.add(map)
      const anisotropy = map.anisotropy
      map.anisotropy = 4
      map.needsUpdate = true
      undo.push(() => {
        map.anisotropy = anisotropy
        map.needsUpdate = true
      })
    }
    let adapter = installed.get(source)
    if (!adapter) {
      adapter = bindCanopy(source.clone(), bounded(source.userData.wind?.response, 0, 2, 1), 'glTF')
      installed.set(source, adapter)
    }
    if (!geometries.has(g)) {
      geometries.add(g)
      let max = 0
      for (let i = 0; i < flex.count; i++) max = Math.max(max, bounded(flex.getX(i), 0, 10000))
      const box = g.boundingBox,
        sphere = g.boundingSphere
      if (!box) g.computeBoundingBox()
      if (!sphere) g.computeBoundingSphere()
      g.boundingBox = g.boundingBox!.clone().expandByScalar(18.1 * max)
      g.boundingSphere = g.boundingSphere!.clone()
      g.boundingSphere.radius += 18.1 * max
      undo.push(() => {
        g.boundingBox = box
        g.boundingSphere = sphere
      })
    }
    const prior = m.customDepthMaterial
    m.material = adapter.material
    m.customDepthMaterial = adapter.depth
    if (m instanceof T.InstancedMesh) {
      m.boundingBox = null
      m.boundingSphere = null
    }
    meshes++
    undo.push(() => {
      m.material = source
      m.customDepthMaterial = prior
      if (m instanceof T.InstancedMesh) {
        m.boundingBox = null
        m.boundingSphere = null
      }
    })
  })
  function seek(t: number, overrideSpeed?: number, overrideDirection?: number) {
    const seconds = bounded(t, 0, 86400)
    const direction = bounded(overrideDirection ?? c.direction, 0, 360, 225)
    const speed = overrideSpeed === undefined ? speedAt(c, seconds) : bounded(overrideSpeed, 0, 35)
    for (const a of installed.values()) a.seek(seconds, speed, direction)
  }
  function dispose() {
    for (const fn of undo) fn()
    undo.length = 0
    for (const a of installed.values()) {
      a.material.dispose()
      a.depth.dispose()
    }
    installed.clear()
    maps.clear()
    geometries.clear()
  }
  seek(0)
  return { seek, dispose, meshes }
}
