import * as T from 'three'
import { pixelsTexture, maxTexturePixels } from './images'
import { textureSlots } from './material'

// The live shader interpolates base color in linear light. Blending the
// original PNG bytes would darken intermediate strengths on reimport.
const fromSRGB = Float32Array.from(
  { length: 256 },
  (_, i) => new T.Color().setRGB(i / 255, 0, 0, T.SRGBColorSpace).r,
)
const toSRGB = Uint8Array.from({ length: 65536 }, (_, i) => {
  const c = i / 65535
  return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055))
})

function pixels(texture: T.Texture) {
  if (!(texture instanceof T.DataTexture) || !(texture.image.data instanceof Uint8Array))
    throw Error('This image cannot be embedded. Choose a project texture and export again.')
  const { width, height, data } = texture.image
  return { width, height, data }
}

/** Bilinear sampling at pixel centres for differently sized color and mask
 * images. Match repeat and mirrored repeat at the outermost half texel. */
function sample(texture: T.Texture | null, channel: number, width: number, height: number, color = false) {
  if (!texture) return () => 1
  const { data, width: w, height: h } = pixels(texture)
  const read = color ? (i: number) => fromSRGB[data[i + channel]] : (i: number) => data[i + channel] / 255
  if (width === w && height === h) return (i: number) => read(i)
  const mirror = texture.wrapS === T.MirroredRepeatWrapping
  const edge = (x: number, n: number) => (x < 0 ? (mirror ? 0 : n - 1) : x >= n ? (mirror ? n - 1 : 0) : x)
  return (_: number, x: number, y: number) => {
    const u = ((x + 0.5) * w) / width - 0.5,
      v = ((y + 0.5) * h) / height - 0.5
    const ix = Math.floor(u),
      iy = Math.floor(v)
    const s = u - ix,
      t = v - iy
    const a = 4 * edge(ix, w),
      b = 4 * edge(ix + 1, w)
    const top = 4 * w * edge(iy, h),
      bottom = 4 * w * edge(iy + 1, h)
    return (
      (1 - t) * ((1 - s) * read(top + a) + s * read(top + b)) +
      t * ((1 - s) * read(bottom + a) + s * read(bottom + b))
    )
  }
}

async function compose(
  color: boolean,
  a: T.Texture | null,
  b: T.Texture | null,
  strength: number,
  width: number,
  height: number,
  signal: AbortSignal,
) {
  const data = new Uint8Array(width * height * 4)
  const r = sample(a, 0, width, height, true),
    g = sample(a, 1, width, height, color)
  const blue = sample(color ? a : b, 2, width, height, color)
  const alpha = sample(a, 3, width, height),
    mask = sample(b, 1, width, height)
  const tint = (c: number) => toSRGB[Math.round(65535 * (1 - strength + strength * c))]
  let lastYield = performance.now()
  for (let y = 0, i = 0; y < height; y++) {
    if (y % 16 === 0 && performance.now() - lastYield > 10) {
      await new Promise((resolve) => setTimeout(resolve, 0))
      signal.throwIfAborted()
      lastYield = performance.now()
    }
    for (let x = 0; x < width; x++, i += 4) {
      if (color) {
        data[i] = tint(r(i, x, y))
        data[i + 1] = tint(g(i, x, y))
        data[i + 2] = tint(blue(i, x, y))
        data[i + 3] = Math.round(255 * alpha(i, x, y) * mask(i, x, y))
      } else {
        data[i] = 255
        data[i + 1] = Math.round(255 * g(i, x, y))
        data[i + 2] = Math.round(255 * blue(i, x, y))
        data[i + 3] = 255
      }
    }
  }
  const texture = pixelsTexture(
    { data, width, height, alpha: color && Boolean(b || a?.userData.alpha) },
    color,
  )
  texture.wrapS = texture.wrapT = (a ?? b)!.wrapS
  return texture
}

function withUV(source: T.BufferGeometry, matrix: T.Matrix3) {
  // KHR_texture_transform cannot express every skewed cylindrical mapping.
  // Bake only the UV attribute. GLTFExporter reuses the other accessors.
  const geometry = new T.BufferGeometry()
  geometry.name = source.name
  geometry.setIndex(source.index)
  for (const [name, value] of Object.entries(source.attributes)) geometry.setAttribute(name, value)
  for (const group of source.groups) geometry.addGroup(group.start, group.count, group.materialIndex)
  const uv = source.getAttribute('uv'),
    e = matrix.elements
  const data = new Float32Array(uv.count * 2)
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i),
      v = uv.getY(i)
    data[2 * i] = e[0] * u + e[3] * v + e[6]
    data[2 * i + 1] = e[1] * u + e[4] * v + e[7]
  }
  geometry.setAttribute('uv', new T.BufferAttribute(data, 2))
  return geometry
}

/** Run only on a private clone. All seven maps share one chart per finish.
 * glTF uses one RGBA base + opacity image and a combined metallic/roughness
 * texture. Match those conventions without changing the editable originals. */
export async function embedSurfaces(root: T.Object3D, availableBytes: number, signal: AbortSignal) {
  signal.throwIfAborted()
  const charts = new Map<string, T.BufferGeometry>()
  const used = new Set<T.BufferGeometry>()
  const materials = new Set<T.MeshStandardMaterial>()
  const textures = new Set<T.Texture>()
  root.traverseVisible((o) => {
    if (!(o instanceof T.Mesh) || !(o.material instanceof T.MeshStandardMaterial)) return
    const m = o.material
    const view = textureSlots.map((key) => m[key]).find((t) => t instanceof T.DataTexture)
    if (!view) return
    materials.add(m)
    const source = o.geometry as T.BufferGeometry
    const key = source.uuid + '/' + view.matrix.elements.join(',')
    let projected = charts.get(key)
    if (!projected) {
      if (used.has(source)) availableBytes -= source.getAttribute('uv').count * 8
      if (availableBytes < 0)
        throw Error('GLB exceeds 160 MiB of projected geometry. Share mapping settings or hide some solids.')
      used.add(source)
      projected = withUV(source, view.matrix)
      charts.set(key, projected)
    }
    o.geometry = projected
  })

  let remaining = maxTexturePixels
  const images = new Set<T.Texture['source']>()
  const packed = new Map<string, T.Texture>()
  function reserve(width: number, height: number) {
    remaining -= width * height
    if (remaining < 0)
      throw Error(
        'Embedded textures exceed 50,331,648 pixels. Share map strengths or reduce image dimensions.',
      )
  }
  async function combine(color: boolean, a: T.Texture | null, b: T.Texture | null, strength = 1) {
    const first = a ?? b!
    const key = JSON.stringify([color, a?.source.uuid, b?.source.uuid, strength, first.wrapS])
    let output = packed.get(key)
    if (!output) {
      const size = pixels(first)
      const other = pixels(b ?? first)
      const width = Math.max(size.width, other.width),
        height = Math.max(size.height, other.height)
      reserve(width, height)
      output = await compose(color, a, b, strength, width, height, signal)
      packed.set(key, output)
      images.add(output.source)
    }
    return output
  }
  for (const m of materials) {
    signal.throwIfAborted()
    const strength = m.userData.mapIntensity ?? 1
    if (m.alphaMap || (m.map && strength !== 1)) {
      m.map = await combine(true, m.map, m.alphaMap, strength)
      m.alphaMap = null
      delete m.userData.mapIntensity
    }
    if (m.roughnessMap !== m.metalnessMap) {
      m.metalnessMap = m.roughnessMap = await combine(false, m.roughnessMap, m.metalnessMap)
    }
    for (const slot of textureSlots) {
      const view = m[slot]
      if (!view || textures.has(view)) continue
      textures.add(view)
      view.matrix.identity()
      if (!images.has(view.source)) {
        images.add(view.source)
        const { width, height } = pixels(view)
        reserve(width, height)
      }
    }
  }
}
