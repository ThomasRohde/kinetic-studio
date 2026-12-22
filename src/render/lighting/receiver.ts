import * as T from 'three'
import { resolveFragment } from './contactShader'

export class Receiver {
  readonly image = { value: null as T.Texture | null }
  readonly field = { value: new T.Vector4(0, 0, 0, 0) }
  readonly depth = { value: new T.Vector4() }
  clear() {
    this.image.value = null
    this.field.value.set(0, 0, 0, 0)
  }
}

// Mesh catalogs can outlive a quality switch. Keep all uniforms local to
// their GL context and compile the contact variant only on first opt-in.
// Opening an existing project pays no shader / sampler cost.
const active = new WeakSet<T.Material>()
const bindings = new WeakMap<T.WebGLRenderer, Receiver>()
export function receiver(renderer: T.WebGLRenderer) {
  let state = bindings.get(renderer)
  if (!state) {
    state = new Receiver()
    bindings.set(renderer, state)
  }
  return state
}

export function contactVariant(m: T.Material) {
  return active.has(m)
}

// Living meshes can use their own material plugin (skin, imported PBR).
// Keep that program and add the same local shading as solid finishes.
const prepared = new WeakSet<T.Material>()
export function livingContact(m: T.Material) {
  if (!(m instanceof T.MeshStandardMaterial) || prepared.has(m)) return
  prepared.add(m)
  const original = m.onBeforeCompile,
    prior = m.customProgramCacheKey()
  m.onBeforeCompile = function (shader, renderer) {
    original.call(this, shader, renderer)
    // The broad studio environment otherwise gives the ground under a
    // dense canopy as much sky energy as an open clearing.
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <shadowmap_pars_fragment>',
        '#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>',
      )
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
      float skyAccess = getShadowMask();
      reflectedLight.indirectDiffuse *= mix(.74,1.,skyAccess);
      reflectedLight.indirectSpecular *= mix(.66,1.,skyAccess);
    `,
      )
    featherKey(shader, renderer)
    if (contactVariant(m)) applyContact(shader, renderer)
  }
  m.customProgramCacheKey = () => prior + (contactVariant(m) ? '.body-contact' : '.body')
}
export function enableContact(m: T.Material) {
  if (!active.has(m)) {
    active.add(m)
    m.needsUpdate = true
  }
}

export function featherKey(shader: T.WebGLProgramParametersWithUniforms, renderer: T.WebGLRenderer) {
  if (renderer.shadowMap.type !== T.PCFShadowMap) return
  // Feather the orthographic map border in light coordinates. Only the
  // directional PCF overload uses this kernel in the studio.
  const patch = T.ShaderChunk.shadowmap_pars_fragment.replace(
    'return mix( 1.0, shadow, shadowIntensity );',
    'vec2 d = abs(shadowCoord.xy - 0.5); return mix( 1.0, shadow, shadowIntensity * (1.0 - smoothstep(.33, .495, max(d.x,d.y))) );',
  )
  shader.fragmentShader = shader.fragmentShader.replace('#include <shadowmap_pars_fragment>', patch)
}
export function applyContact(shader: T.WebGLProgramParametersWithUniforms, renderer: T.WebGLRenderer) {
  const state = receiver(renderer)
  shader.uniforms.uContactField = state.image
  shader.uniforms.uField = state.field
  shader.uniforms.uReceiver = state.depth
  shader.vertexShader =
    'varying vec4 vFieldClip;\n' +
    shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\n vFieldClip = gl_Position;',
    )
  // Three unrolls this loop after include resolution. Our sole shadow-casting
  // directional light is first. Leave the edge light and emission untouched.
  const key = 'getDirectionalLightInfo( directionalLight, directLight );'
  const lights = T.ShaderChunk.lights_fragment_begin.replace(
    key,
    key +
      `
    #if defined(USE_SHADOWMAP) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
      if(receiveShadow) directLight.color *= 1. - localContact.y;
    #endif
  `,
  )
  shader.fragmentShader =
    resolveFragment +
    shader.fragmentShader
      .replace(
        '#include <lights_fragment_begin>',
        'vec2 localContact = surfaceContact(vViewPosition.z);\n' + lights,
      )
      .replace(
        '#include <aomap_fragment>',
        `
      #include <aomap_fragment>
      reflectedLight.indirectDiffuse *= 1. - localContact.x;
      reflectedLight.indirectSpecular *= 1. - localContact.x * (.48 + .42 * roughnessFactor);
    `,
      )
}
