import * as T from 'three'
import { applyContact, featherKey, contactVariant } from './lighting/receiver'
import type { Lighting } from '../core/schema'

/** PBR is still driven by the document's color, roughness and metalness.
 * Modulate the metal lobe in local mesh space. Filter the grooves against the
 * screen footprint so highlights do not sparkle as the camera moves. */
export function machined<TMaterial extends T.MeshStandardMaterial>(surface: TMaterial) {
  surface.onBeforeCompile = (shader, renderer) => {
    shader.uniforms.uMapStrength = { value: surface.userData.mapIntensity ?? 1 }
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vMetalPoint; varying vec3 vRadius; varying float vFace;',
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vMetalPoint=position*1000.;
        vec3 radius=vec3(position.x,0.,position.z);
        #ifdef USE_INSTANCING
          mat3 basis=mat3(instanceMatrix);
          radius=basis*(radius/vec3(dot(basis[0],basis[0]),dot(basis[1],basis[1]),dot(basis[2],basis[2])));
        #endif
        vRadius=normalMatrix*radius;
        vFace=abs(normal.y);`,
      )
    shader.fragmentShader = shader.fragmentShader
      // The sampled albedo is already linear. Only mix RGB, leaving a PNG's
      // alpha independent of the selected color-map strength.
      .replace(
        '#include <map_fragment>',
        T.ShaderChunk.map_fragment.replace(
          'diffuseColor *= sampledDiffuseColor;',
          'diffuseColor *= vec4(mix(vec3(1.),sampledDiffuseColor.rgb,uMapStrength),sampledDiffuseColor.a);',
        ),
      )
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uMapStrength; varying vec3 vMetalPoint; varying vec3 vRadius; varying float vFace;',
      )
      .replace(
        '#include <shadowmap_pars_fragment>',
        '#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>',
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
      float brushed = smoothstep(.5,.85,metalnessFactor);
      float rMetal=length(vMetalPoint.xz);
      float grain=sin(rMetal*6.8)*exp(-fwidth(rMetal)*2.8)
              +sin(rMetal*39.0)*exp(-fwidth(rMetal)*15.);
      float face=brushed*smoothstep(.88,.99,vFace);
      roughnessFactor=clamp(roughnessFactor+face*.037*grain,.03,1.);
      diffuseColor.rgb*=1.+face*.055*grain;
    `,
      )
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
      float bounceLight=mix(.37,1.,getShadowMask());
      reflectedLight.indirectSpecular*=bounceLight;
      reflectedLight.indirectDiffuse*=mix(.45,1.,bounceLight);
      // Directional polish is strongest when looking along a lathe groove.
      vec3 radial=vRadius/max(length(vRadius),.0000001);
      float radialCos=dot(radial,normalize(vViewPosition));
      float glint=exp(-radialCos*radialCos*22.);
      reflectedLight.indirectSpecular*=mix(1.,.52+glint*.93,face);
    `,
      )
    featherKey(shader, renderer)
    if (contactVariant(surface)) applyContact(shader, renderer)
  }
  surface.customProgramCacheKey = () =>
    contactVariant(surface) ? 'kinetic-steel-contact-1' : 'kinetic-steel-3'
  return surface
}

/** A local photographic studio with graded softboxes. The six light cards are
 * convolved once at start-up. Their reflections respond to orbit and azimuth. */
export function makeStudio(
  renderer: T.WebGLRenderer,
  environment: Lighting['environment'] = 'studio',
  detail = 0,
) {
  const pmrem = new T.PMREMGenerator(renderer)
  const room = new T.Scene()
  room.background = new T.Color(0.17, 0.18, 0.21)
  const panel = new T.PlaneGeometry(1, 1)
  const materials: T.ShaderMaterial[] = []
  const card = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    intensity: number,
    color: string,
    roll = 0,
  ) => {
    const material = new T.ShaderMaterial({
      uniforms: {
        radiance: { value: new T.Color(color).multiplyScalar(intensity) },
        detail: { value: detail },
      },
      vertexShader:
        'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `uniform vec3 radiance; uniform float detail; varying vec2 v;
    void main(){
      vec2 p=abs(2.*v-1.);
      float edge=(1.-smoothstep(.88,1.,p.x))*(1.-smoothstep(.89,1.,p.y));
      gl_FragColor=vec4(radiance*edge*(.23+1.15*v.x),1.);
      // A black flag alongside a narrow luminous strip reveals small changes
      // in normal on turned edges. Offset the bright band with negative fill.
      if(detail > 0.) {
        float strip = (v.x-.747)/.073;
        float flag = (v.x-.59)/.069;
        float profile = .84 + 1.25*exp(-strip*strip) - .56*exp(-flag*flag);
        gl_FragColor.rgb *= mix(1.,profile,detail);
      }
    }`,
    })
    materials.push(material)
    const light = new T.Mesh(panel, material)
    light.position.set(x, y, z)
    light.scale.set(w, h, 1)
    light.up.set(0, 0, 1)
    light.lookAt(0, 0, 0)
    light.rotateZ(roll)
    room.add(light)
  }
  if (environment === 'showroom') {
    // Long neutral strips define body curvature. A low card returns
    // readable detail into undersides and wheel barrels.
    room.background = new T.Color(0.26, 0.29, 0.34)
    card(-2, 2, 9, 16, 11, 3.8, '#fff9ee', -0.18)
    card(9, 1, 3, 2, 14, 9.3, '#ecf6ff', 0.14)
    card(-9, 2, 2, 4.6, 15, 5.6, '#eff7ff', -0.11)
    card(2, -8, 2, 16, 1.8, 5.7, '#e5efff', 0.08)
    card(-5, -6, 5, 4, 10, 3.8, '#fff4e1', 0.3)
    card(2, 8, 2, 10, 3, 5, '#c7e4ff')
    card(1, -2, -9, 16, 15, 0.94, '#d7e3f4')
    card(7, 4, -4, 9, 1.3, 1.8, '#fcfff5')
  } else if (environment === 'darkRim') {
    room.background = new T.Color(0.028, 0.039, 0.061)
    card(7, 5, 3, 1.65, 14, 16, '#7fdaff', -0.34)
    card(-8, 2, 2, 2.4, 16, 9.4, '#ffb96a', 0.19)
    card(-1, 5, 9, 15, 1.2, 12, '#bfd9ff', 0.18)
    card(0, -6, 6, 9, 5, 2.1, '#c4deff', -0.05)
    card(4, -9, 1, 10, 0.64, 4.5, '#b1ceff', 0.15)
    card(2, -4, -7, 11, 9, 0.53, '#747f9c')
  } else if (environment === 'warm') {
    room.background = new T.Color(0.21, 0.156, 0.13)
    card(-6, -4, 7, 9, 12, 5.3, '#ffdbb0', 0.24)
    card(4, -5, 9, 10, 2.6, 5, '#ffebda', -0.19)
    card(6, 7, 2, 3.7, 14, 7.3, '#c1dfff', 0.36)
    card(0, 7, 7, 11, 4, 5.9, '#ffb357', 0.22)
    card(8, -5, 0, 9, 0.8, 4.3, '#ffdda6', -0.05)
    card(2, -4, -7, 12, 14, 0.91, '#b6cee0')
  } else {
    card(-2, 6, 9, 10, 14, 3.8, '#fff9ec', -0.22)
    card(6, 0, 6, 1.25, 12, 10, '#dcf0ff', 0.26)
    card(-9, -5, 2, 6, 13, 4.2, '#d7eaff', -0.15)
    card(0, -6, 9, 11, 4, 5.3, '#f1f5ff', -0.16)
    card(1, 9, 1, 7, 3, 7, '#c8dfff', 0.1)
    card(8, -5, -1, 6, 9, 2.4, '#fff1dc', 0.1)
  }
  const env = pmrem.fromScene(room, (environment === 'darkRim' ? 0.028 : 0.05) * (1 - detail * 0.23))
  for (const m of materials) m.dispose()
  panel.dispose()
  pmrem.dispose()
  return env
}
