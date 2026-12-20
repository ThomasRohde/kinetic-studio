import * as T from 'three'
import { makeStudio } from '../render/finish'
import { loadPreviewFinish } from '../render/surfaces'
import { AssetPool } from '../assets'
import { recipes, resolveRecipe } from './recipes'

// Cache only small rendered thumbnails. No preview GPU contexts, materials or
// full-resolution images need to survive closure of the library.
const cache = new Map<string, string>()
export async function renderSwatches(signal: AbortSignal, update: (s: Map<string, string>) => void) {
  signal.throwIfAborted()
  update(new Map(cache))
  if (cache.size === recipes.length) return
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true })
  renderer.setSize(180, 180, false)
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.04
  const env = makeStudio(renderer)
  const scene = new T.Scene()
  scene.environment = env.texture
  scene.environmentIntensity = 1.18
  scene.environmentRotation.set(0.9, -0.24, -0.36)
  const key = new T.DirectionalLight('#fff8e6', 2.2)
  key.position.set(-4, 6, 6)
  const fill = new T.DirectionalLight('#e2efff', 1.25)
  fill.position.set(6, 3, -4)
  scene.add(key, fill)
  const camera = new T.PerspectiveCamera(36, 1, 0.001, 1)
  camera.position.z = 0.067
  const ball = new T.SphereGeometry(0.02, 80, 48)
  // A split card behind transmissive finishes shows actual refraction.
  const cards = ['#8197ac', '#162333'].map((color, index) => {
    const card = new T.Mesh(
      new T.CircleGeometry(0.0274, 80, 0.54 + index * Math.PI, Math.PI),
      new T.MeshBasicMaterial({ color }),
    )
    card.position.z = -0.021
    scene.add(card)
    return card
  })
  const pool = new AssetPool()
  try {
    for (const recipe of recipes) {
      signal.throwIfAborted()
      if (cache.has(recipe.id)) continue
      await new Promise(requestAnimationFrame)
      try {
        const { material, added } = await resolveRecipe(recipe, pool, [], signal)
        const surface = await loadPreviewFinish(material, added, pool.read, signal)
        const mesh = new T.Mesh(ball, surface.material)
        mesh.rotation.z = -0.22
        scene.add(mesh)
        try {
          signal.throwIfAborted()
          for (const card of cards) card.visible = !!material.transmission
          renderer.render(scene, camera)
          cache.set(recipe.id, renderer.domElement.toDataURL('image/png'))
          update(new Map(cache))
        } finally {
          scene.remove(mesh)
          surface.dispose()
        }
      } catch (e) {
        if (signal.aborted) throw e
      }
    }
  } finally {
    for (const card of cards) {
      card.geometry.dispose()
      card.material.dispose()
    }
    ball.dispose()
    env.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
