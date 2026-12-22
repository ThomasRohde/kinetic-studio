import * as T from 'three'
import { DEG, clamp, color, hash, mix, noise, smooth, vec } from './mesh'
import { terrainSchema, type TerrainInput, type Ground, type Terrain, type V3 } from './schema'

export function pathX(y: number) {
  return 6400 * Math.sin(y * 0.000071) + 2200 * Math.sin(y * 0.00019)
}
export function moorLane(y: number, obstacle?: V3) {
  if (!obstacle) return pathX(y) * 0.28
  const [x, b, r] = obstacle
  return pathX(y) * 0.28 + (x + r + 6900) * Math.exp(-((y - b) ** 2) / 110_000_000)
}

/** The stored surface is a regular grid split along the SE to NW diagonal.
 * Ground probes use the very same triangle planes, including the float32
 * quantisation at each vertex. Procedural noise is never sampled again at a
 * different resolution to place a hoof. */
export class GroundField {
  readonly nx: number
  readonly ny: number
  readonly dx: number
  readonly dy: number
  private readonly slope: number
  private readonly values: Float32Array
  constructor(readonly options: Ground) {
    const { width, depth, slope } = options
    this.nx = clamp(Math.ceil(width / 550), 32, 304)
    this.ny = clamp(Math.ceil(depth / 550), 32, 304)
    this.dx = width / this.nx
    this.dy = depth / this.ny
    this.slope = Math.tan(slope * DEG)
    this.values = new Float32Array((this.nx + 1) * (this.ny + 1)).fill(NaN)
  }
  private profile(x: number, y: number) {
    const o = this.options,
      r = o.relief,
      seed = o.seed
    let h = this.slope * y
    if (r > 0) {
      // Correlated low frequencies shape the large landforms. Smoothing
      // damps the high frequencies without moving the slope datum.
      const scale = 1 / Math.max(2600, Math.min(o.width, o.depth) * 0.23)
      const u = x * scale,
        v = y * scale
      h +=
        r *
        ((noise(seed, u, v) - noise(seed, 0, 0)) * 0.74 +
          0.31 * (noise(seed + 1, u * 2.7, v * 2.7) - noise(seed + 1, 0, 0)) +
          (1 - o.smoothing) *
            (0.11 * (noise(seed + 2, u * 7.3, v * 7.3) - 0.5) +
              0.048 * (noise(seed + 3, u * 19.7, v * 19.7) - 0.5)))
    }
    const edge = Math.max(Math.abs(x) - o.levelWidth / 2, Math.abs(y) - o.levelDepth / 2)
    if (o.levelWidth > 0 && o.levelDepth > 0)
      h = mix(o.preset === 'industrial' ? -40 : 0, h, smooth(0, Math.max(6000, r * 1.6), edge))
    for (const hill of o.hills)
      h += hill.delta * smooth(hill.radius, 0, Math.hypot(x - hill.center[0], y - hill.center[1]))
    return h
  }
  vertex(i: number, j: number) {
    const k = j * (this.nx + 1) + i
    if (Number.isNaN(this.values[k]))
      this.values[k] = this.profile((i - this.nx / 2) * this.dx, (j - this.ny / 2) * this.dy)
    return this.values[k]
  }
  inside(x: number, y: number) {
    return Math.abs(x) <= this.options.width / 2 && Math.abs(y) <= this.options.depth / 2
  }
  sample(x: number, y: number, normal?: T.Vector3) {
    const u = clamp(x / this.dx + this.nx / 2, 0, this.nx),
      v = clamp(y / this.dy + this.ny / 2, 0, this.ny)
    const i = Math.min(Math.floor(u), this.nx - 1),
      j = Math.min(Math.floor(v), this.ny - 1)
    const b = this.vertex(i + 1, j),
      c = this.vertex(i, j + 1)
    if (u - i + v - j <= 1) {
      const a = this.vertex(i, j)
      normal?.set((a - b) / this.dx, (a - c) / this.dy, 1).normalize()
      return a + (b - a) * (u - i) + (c - a) * (v - j)
    }
    const d = this.vertex(i + 1, j + 1)
    normal?.set((c - d) / this.dx, (b - d) / this.dy, 1).normalize()
    return d + (c - d) * (i + 1 - u) + (b - d) * (j + 1 - v)
  }
}

export function groundAt(options: TerrainInput, x: number, y: number) {
  const field = new GroundField(terrainSchema.parse(options))
  const n = vec()
  return { height: field.sample(x, y, n), normal: n.toArray(), inside: field.inside(x, y) }
}

export function landBuffers(field: GroundField, o: Terrain) {
  const { nx, ny, dx, dy } = field
  const positions = new Float32Array((nx + 1) * (ny + 1) * 3)
  const colors = new Float32Array(positions.length)
  const uv = new Float32Array((nx + 1) * (ny + 1) * 2)
  const indices: number[] = []
  const soil = color(o.preset === 'industrial' ? 0x65594c : 0x71624e)
  const stone = color(0x706e68)
  const frost = o.season === 'winter'
  const meadow = o.preset === 'meadow'
  const moss = color(frost ? 0xbcc4bd : meadow ? 0x686b40 : 0x535b36)
  const light = color(frost ? 0xf9fded : o.season === 'autumn' ? 0xb3a472 : 0x90904f)
  const n = vec(),
    tone = new T.Color()
  for (let j = 0; j <= ny; j++)
    for (let i = 0; i <= nx; i++) {
      const k = j * (nx + 1) + i
      const x = (i - nx / 2) * dx,
        y = (j - ny / 2) * dy,
        z = field.vertex(i, j)
      positions[k * 3] = x
      positions[k * 3 + 1] = y
      positions[k * 3 + 2] = z
      uv[k * 2] = x / 2900
      uv[k * 2 + 1] = y / 2900
      field.sample(x, y, n)
      const patch = noise(o.seed + 9, x / 4700, y / 4700),
        detail = noise(o.seed - 1, x / 1100, y / 1100)
      const path = o.pathWidth > 0 ? smooth(o.pathWidth * 0.7, o.pathWidth * 0.4, Math.abs(x - pathX(y))) : 0
      const wear =
        o.preset === 'industrial'
          ? (1 - smooth(18000, 32000, Math.abs(x))) * (1 - smooth(19000, 30000, Math.abs(y)))
          : 0
      const rock = smooth(0.99, 0.88, n.z)
      const altitude = clamp((z / Math.max(2000, o.relief)) * 0.5)
      tone
        .copy(moss)
        .lerp(light, clamp((patch - 0.27) * 1.3 + altitude * 0.39))
        .lerp(soil, clamp((0.36 - detail) * 1.7 + 0.61 * wear + path))
        .lerp(stone, rock)
        .multiplyScalar(0.64 + 0.46 * detail + 0.24 * hash(o.seed, i, j))
      tone.toArray(colors, 3 * k)
      if (i < nx && j < ny) indices.push(k, k + 1, k + nx + 1, k + 1, k + nx + 2, k + nx + 1)
    }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3))
  geometry.setAttribute('color', new T.BufferAttribute(colors, 3))
  geometry.setAttribute('uv', new T.BufferAttribute(uv, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  // Tileable flecks. Vertex colour keeps the wet soil, slope and snow blend
  // intact in viewers without derivatives or a browser canvas.
  const side = 128,
    pixels = new Uint8Array(side * side * 4)
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      const c = hash(o.seed, x, y)
      const k = 4 * (y * side + x)
      const grain = 176 + 50 * c + 19 * hash(o.seed, x >> 2, y >> 2) + 9 * hash(o.seed, x >> 4, y >> 4)
      pixels[k] = grain
      pixels[k + 1] = grain
      pixels[k + 2] = grain * 0.98
      pixels[k + 3] = 255
    }
  const normal = geometry.getAttribute('normal').array as Float32Array
  const index = geometry.index!.array as Uint16Array | Uint32Array
  geometry.dispose()
  return { positions, colors, uv, normal, index, pixels, side }
}
export function restoreLand(data: ReturnType<typeof landBuffers>, o: Terrain) {
  const { positions, colors, uv, normal, index, pixels, side } = data
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3))
  geometry.setAttribute('color', new T.BufferAttribute(colors, 3))
  geometry.setAttribute('uv', new T.BufferAttribute(uv, 2))
  geometry.setAttribute('normal', new T.BufferAttribute(normal, 3))
  geometry.setIndex(new T.BufferAttribute(index, 1))
  const material = new T.MeshStandardMaterial({ roughness: 0.99, vertexColors: true })
  material.name = 'Peat • heath • stone'
  const map = new T.DataTexture(pixels, side, side)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  map.needsUpdate = true
  material.map = map
  const land = new T.Mesh(geometry, material)
  land.receiveShadow = true
  land.name = 'Land • ' + o.preset
  land.userData.surface = 'height-grid'
  return land
}
