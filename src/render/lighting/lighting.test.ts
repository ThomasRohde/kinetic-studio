import { expect, test, vi } from 'vitest'
import * as T from 'three'
import { applyCommands, createDocument, parseDocument } from '../../core'
import { LightStage } from '../lights'
import { ContactMatte } from '../matte'
import { machined } from '../finish'
import { previewQuality, planContacts, renderingSchema } from './settings'
import { Transparency, contactMesh } from './transparency'
import { SectionShadows } from './sections'
import { SurfaceContacts } from './contacts'
import { contactVariant, enableContact, receiver } from './receiver'

test('quality is opt-in and null removes it, preserving the original lighting document', () => {
  const d = createDocument('Unchanged')
  expect(d.lighting).not.toHaveProperty('rendering')
  expect(parseDocument(JSON.parse(JSON.stringify(d))).lighting).toEqual(d.lighting)
  const rendering = {
    quality: 'high' as const,
    toneMapping: 'neutral' as const,
    radiusMm: 0.002,
    contactShadows: 1,
    occlusion: 0,
    reflection: 0.55,
  }
  const upgraded = applyCommands(d, [{ op: 'lighting', patch: { rendering } }])
  expect(upgraded.lighting).toEqual({ ...d.lighting, rendering })
  const restored = applyCommands(upgraded, [{ op: 'lighting', patch: { rendering: null } }])
  expect(restored.lighting).toEqual(d.lighting)
  expect(restored.lighting).not.toHaveProperty('rendering')
  for (const bad of [
    { radiusMm: 0 },
    { occlusion: -1 },
    { reflection: 1.01 },
    { contactShadows: 2 },
    { quality: 'ultra' },
    { toneMapping: 'xyz' },
    { unknown: true },
  ]) {
    expect(renderingSchema.safeParse({ ...rendering, ...bad }).success).toBe(false)
  }
})

test('fixed output caps cannot increase project quality and retain the original shadow budget', () => {
  expect([0, 1, 2].map((n) => previewQuality(undefined, n).shadowSize)).toEqual([1024, 640, 384])
  expect(previewQuality(undefined, 3).shadowSize).toBe(256)
  expect(previewQuality({ quality: 'high' }, 3)).toMatchObject({
    effective: 'draft',
    shadowSize: 256,
    reasons: ['Slow playback preview'],
  })
  expect([0, 1, 2].map((n) => previewQuality({ quality: 'high' }, n).effective)).toEqual([
    'high',
    'standard',
    'draft',
  ])
  expect([0, 1, 2].map((n) => previewQuality({ quality: 'standard' }, n).effective)).toEqual([
    'standard',
    'standard',
    'draft',
  ])
  expect([0, 1, 2].map((n) => previewQuality({ quality: 'draft' }, n).effective)).toEqual([
    'draft',
    'draft',
    'draft',
  ])
  for (const quality of ['high', 'standard', 'draft'] as const) {
    for (const [w, h, limit] of [
      [1920, 1080, 8192],
      [7680, 4320, 4096],
      [2160, 3840, 1024],
      [8192, 216, 512],
    ]) {
      const report = previewQuality({ quality }, 0)
      planContacts(report, w, h, limit)
      expect(report.fieldWidth * report.fieldHeight).toBeLessThanOrEqual(
        quality === 'high' ? 2_100_000 : quality === 'standard' ? 600_000 : 0,
      )
      expect(Math.max(report.fieldWidth, report.fieldHeight)).toBeLessThanOrEqual(limit)
      if (w === 1920)
        expect(report.fieldWidth).toBe(quality === 'high' ? 1920 : quality === 'standard' ? 960 : 0)
      if (w >= 7680 && quality !== 'draft') expect(report.reasons).toContain('Contact field resolution cap')
    }
  }
})

test('preserves clear panes, thin alpha and transmissive materials outside the depth proxy', () => {
  const geometry = new T.BoxGeometry()
  const solid = new T.MeshStandardMaterial()
  expect(contactMesh(new T.Mesh(geometry, solid))).toBe(true)
  for (const m of [
    new T.MeshBasicMaterial(),
    new T.MeshStandardMaterial({ transparent: true }),
    new T.MeshStandardMaterial({ depthWrite: false }),
    new T.MeshStandardMaterial({ alphaTest: 0.5 }),
    new T.MeshPhysicalMaterial({ transmission: 0.22 }),
  ]) {
    expect(contactMesh(new T.Mesh(geometry, m))).toBe(false)
    expect(contactMesh(new T.Mesh(geometry, [solid, m]))).toBe(false)
  }
})

test('pane ordering survives a reversed allocation order and transparency changes are always unwound', () => {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera()
  const m = new T.MeshStandardMaterial({ transparent: true, opacity: 0.5, depthWrite: true })
  const geometry = new T.BoxGeometry()
  const b = new T.Mesh(geometry, m)
  const a = new T.Mesh(geometry, m)
  const c = new T.Mesh(geometry, new T.MeshPhysicalMaterial({ transmission: 0.78 }))
  for (const o of [a, b, c]) {
    o.position.z = o === c ? -20 : -10
    o.castShadow = o.receiveShadow = true
  }
  scene.add(a, b, c)
  scene.updateMatrixWorld(true)
  let sort: ((a: T.RenderItem, b: T.RenderItem) => number) | null = null
  const renderer = {
    setTransparentSort(fn: typeof sort) {
      sort = fn
    },
  } as T.WebGLRenderer
  const item = (object: T.Object3D) =>
    ({ object, id: object.id, renderOrder: 0, groupOrder: 0 }) as T.RenderItem
  expect(() =>
    new Transparency().paint(scene, renderer, camera, () => {
      expect(sort!(item(a), item(b))).toBeLessThan(0)
      expect(sort!(item(c), item(a))).toBeLessThan(0)
      expect(m.depthWrite).toBe(false)
      for (const o of [a, b, c]) expect([o.castShadow, o.receiveShadow]).toEqual([false, false])
      throw Error('Cancelled')
    }),
  ).toThrow('Cancelled')
  expect(sort).toBeNull()
  expect(m.depthWrite).toBe(true)
  for (const o of [a, b, c]) expect([o.castShadow, o.receiveShadow]).toEqual([true, true])
})

test('section shadows reflect active planes without replacing local clipping or retaining stale shadows', () => {
  const scene = new T.Scene()
  const surface = new T.MeshStandardMaterial()
  const existing = [new T.Plane()]
  surface.clippingPlanes = existing
  const o = new T.Mesh(new T.BoxGeometry(), surface)
  o.castShadow = true
  scene.add(o)
  const renderer = {
    shadowMap: { needsUpdate: false },
    clippingPlanes: [new T.Plane()],
    localClippingEnabled: false,
  } as T.WebGLRenderer
  const sections = new SectionShadows()
  expect(() =>
    sections.paint(scene, renderer, () => {
      expect(renderer.localClippingEnabled).toBe(true)
      expect(surface.clippingPlanes).toHaveLength(2)
      expect(surface.clipShadows).toBe(true)
      throw Error('Cancelled')
    }),
  ).toThrow('Cancelled')
  expect(surface.clipShadows).toBe(false)
  expect(surface.clippingPlanes).toBe(existing)
  expect(renderer.localClippingEnabled).toBe(false)
  renderer.clippingPlanes = []
  renderer.shadowMap.needsUpdate = false
  sections.paint(scene, renderer, () => expect(renderer.shadowMap.needsUpdate).toBe(true))
})

function fakeRenderer() {
  const previous = new T.WebGLRenderTarget()
  const gl = { FRAMEBUFFER: 1, FRAMEBUFFER_COMPLETE: 2, checkFramebufferStatus: vi.fn(() => 2) }
  const renderer = {
    extensions: { has: () => false },
    capabilities: { maxTextureSize: 2048 },
    sortObjects: true,
    localClippingEnabled: false,
    clippingPlanes: [],
    shadowMap: { enabled: true, autoUpdate: false, needsUpdate: false },
    getRenderTarget: () => previous,
    setRenderTarget: vi.fn(),
    render: vi.fn(),
    getContext: () => gl,
    getDrawingBufferSize: (v: T.Vector2) => v.set(640, 360),
  } as unknown as T.WebGLRenderer
  return { renderer, gl, previous }
}

test('the depth pass restores visibility, masks, camera state and render targets, even on failure', () => {
  const { renderer, gl, previous } = fakeRenderer()
  const field = new SurfaceContacts(renderer)
  const scene = new T.Scene()
  const source = new T.Color('#ee7755')
  scene.background = source
  const solid = machined(new T.MeshStandardMaterial())
  const pane = new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial({ transparent: true }))
  pane.layers.mask = 17
  const child = new T.Mesh(new T.BoxGeometry(), solid)
  pane.add(child)
  scene.add(pane)
  const camera = new T.PerspectiveCamera()
  const key = new T.DirectionalLight()
  const plan = previewQuality({ quality: 'standard' }, 0)
  planContacts(plan, 640, 360, 2048)
  const run = () => field.write(scene, camera, key, { radius: 20, occlusion: 0.68, contact: 0.6 }, plan)
  const restored = () => {
    expect(renderer.setRenderTarget).toHaveBeenLastCalledWith(previous)
    expect(renderer.shadowMap.enabled).toBe(true)
    expect(renderer.sortObjects).toBe(true)
    expect(scene.background).toBe(source)
    expect(scene.overrideMaterial).toBeNull()
    expect(pane.layers.mask).toBe(17)
    expect(child.layers.mask).toBe(1)
  }
  gl.checkFramebufferStatus.mockReturnValueOnce(0)
  expect(run()).toBe(false)
  restored()
  vi.mocked(renderer.render).mockImplementationOnce(() => {
    expect(renderer.sortObjects).toBe(false)
    expect(scene.overrideMaterial).toBeInstanceOf(T.ShaderMaterial)
    expect(pane.layers.mask).toBe(0)
    expect(child.layers.mask).toBe(1)
    throw Error('GPU interrupted')
  })
  expect(run).toThrow('GPU interrupted')
  restored()
  expect(run()).toBe(true)
  restored()
  expect(contactVariant(solid)).toBe(true)
  expect(receiver(renderer).image.value).toBeInstanceOf(T.Texture)
  expect(receiver(renderer).field.value.toArray()).toEqual([320, 180, 0.68, 0.6])
  const calls = gl.checkFramebufferStatus.mock.calls.length
  expect(run()).toBe(true)
  expect(gl.checkFramebufferStatus).toHaveBeenCalledTimes(calls)
  field.dispose()
  expect(receiver(renderer).image.value).toBeNull()
})

test('the local floor pass skips elevated solids while preserving nested receivers and restoring state', () => {
  const { renderer } = fakeRenderer()
  const scene = new T.Scene()
  const g = new T.BoxGeometry(1, 1, 1)
  g.computeBoundingBox()
  const upper = new T.Mesh(g)
  const foot = new T.Mesh(g)
  upper.castShadow = foot.castShadow = true
  upper.position.z = 40
  foot.position.z = -40
  upper.add(foot)
  scene.add(upper)
  scene.updateMatrixWorld()
  const matte = new ContactMatte()
  matte.locate(new T.Vector3(), 0, 100, true)
  vi.mocked(renderer.render).mockImplementationOnce(() => {
    expect(renderer.sortObjects).toBe(false)
    expect(upper.layers.mask).toBe(0)
    expect(foot.layers.mask).toBe(1)
  })
  matte.write(scene, renderer)
  expect(renderer.sortObjects).toBe(true)
  expect(upper.layers.mask).toBe(1)
  matte.locate(new T.Vector3(), 0, 100, false)
  vi.mocked(renderer.render).mockImplementationOnce(() => {
    expect(upper.layers.mask).toBe(1)
    expect(foot.layers.mask).toBe(1)
    throw Error('Cancelled')
  })
  expect(() => matte.write(scene, renderer)).toThrow('Cancelled')
  expect(renderer.sortObjects).toBe(true)
  matte.dispose()
})

test('shader injection targets key, indirect and specular terms only on opted-in surfaces', () => {
  const surface = machined(new T.MeshStandardMaterial())
  const { renderer } = fakeRenderer()
  const compile = () => {
    const shader = { ...T.ShaderLib.standard, uniforms: {} } as T.WebGLProgramParametersWithUniforms
    surface.onBeforeCompile(shader, renderer)
    return shader
  }
  const prior = surface.customProgramCacheKey()
  expect(compile().fragmentShader).not.toContain('localContact')
  enableContact(surface)
  expect(surface.customProgramCacheKey()).not.toBe(prior)
  const shader = compile()
  expect(shader.fragmentShader).toContain('directLight.color *= 1. - localContact.y')
  expect(shader.fragmentShader).toContain('reflectedLight.indirectDiffuse *= 1. - localContact.x')
  expect(shader.fragmentShader).not.toContain('totalEmissiveRadiance *=')
  expect(shader.uniforms.uContactField).toBe(receiver(renderer).image)
})

test('unsupported float targets retain a lit scene, explicit PCF shadows and exposure without HDR', () => {
  vi.stubGlobal(
    'OffscreenCanvas',
    class Canvas {
      getContext() {
        return { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {} }
      }
    },
  )
  try {
    const { renderer, gl } = fakeRenderer()
    const scene = new T.Scene()
    const lights = new LightStage(scene, renderer)
    const source = createDocument('Fallback').lighting
    lights.update(
      {
        ...source,
        exposure: 1.35,
        rendering: { quality: 'draft', toneMapping: 'neutral' },
        bloom: { enabled: true },
      },
      new T.Box3(),
    )
    lights.render(new T.PerspectiveCamera())
    expect(renderer.toneMapping).toBe(T.NeutralToneMapping)
    expect(renderer.toneMappingExposure).toBe(1.35)
    expect(renderer.shadowMap.type).toBe(T.PCFShadowMap)
    expect(lights.quality.reasons.join(' ')).toMatch(/Hemisphere fill.*No HDR bloom target/)
    expect(scene.children.some((o) => o instanceof T.HemisphereLight)).toBe(true)
    lights.update({ ...source, rendering: { quality: 'high' } }, new T.Box3())
    gl.checkFramebufferStatus.mockReturnValueOnce(0)
    lights.render(new T.PerspectiveCamera())
    expect(lights.quality.reasons).toContain('Contact field unavailable')
    expect(lights.quality.fieldWidth).toBe(0)
    lights.render(new T.PerspectiveCamera())
    expect(gl.checkFramebufferStatus).toHaveBeenCalledTimes(1)
    lights.update({ ...source, rendering: { quality: 'standard' } }, new T.Box3())
    lights.render(new T.PerspectiveCamera())
    expect(lights.quality.fieldWidth).toBe(320)
    expect(scene.matrixWorldAutoUpdate).toBe(true)
    lights.update(source, new T.Box3())
    expect(renderer.toneMapping).toBe(T.ACESFilmicToneMapping)
    expect(renderer.toneMappingExposure).toBe(1.02)
    lights.dispose()
    expect(scene.children.some((o) => o instanceof T.HemisphereLight)).toBe(false)
  } finally {
    vi.unstubAllGlobals()
  }
})
