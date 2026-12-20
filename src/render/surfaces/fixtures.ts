import { createRequire } from 'node:module'
import { vi } from 'vitest'
import type { ImageAsset, Material } from '../../core'

interface Raster {
  width: number
  height: number
  data: Uint8Array | Uint8ClampedArray
}
const png = createRequire(import.meta.url)('pngjs').PNG.sync as {
  read(bytes: Buffer): Raster
  write(raster: Raster): Buffer
}
const blob = (raster: Raster) =>
  new Blob([Uint8Array.from(png.write({ ...raster, data: Buffer.from(raster.data) }))], { type: 'image/png' })

// Only provide the browser image primitives missing from Node. GLTFExporter
// writes real embedded PNGs, read back via GLTFLoader's object URLs.
export function installImageFixture() {
  vi.stubGlobal('self', globalThis)
  vi.stubGlobal('createImageBitmap', async (image: Blob) => {
    const bytes = Buffer.from(await image.arrayBuffer())
    // GLB buffer views include up to three zero padding bytes after IEND.
    const end = bytes.lastIndexOf('IEND') + 8
    return { ...png.read(bytes.subarray(0, end)), close() {} }
  })
  vi.stubGlobal(
    'ImageData',
    class {
      constructor(
        readonly data: Uint8ClampedArray,
        readonly width: number,
        readonly height: number,
      ) {}
    },
  )
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      image!: Raster
      getContext() {
        return this
      }
      drawImage(image: Raster) {
        this.image = image
      }
      getImageData() {
        return this.image
      }
      putImageData(image: Raster) {
        this.image = image
      }
      async convertToBlob() {
        return blob(this.image)
      }
    },
  )
}

export function paintFixture() {
  const files = new Map<string, Blob>()
  const image = (id: string, data: number[]) => {
    const file = blob({ width: data.length / 4, height: 1, data: new Uint8Array(data) })
    const hash = files.size.toString(16).repeat(64)
    files.set(hash, file)
    return {
      id,
      name: id,
      hash,
      size: file.size,
      width: data.length / 4,
      height: 1,
      mime: 'image/png',
    } satisfies ImageAsset
  }
  const assets = [
    image('print', [0, 0, 0, 128, 255, 255, 255, 255]),
    image('mask', [11, 128, 199, 255]),
    image('metal', [19, 28, 239, 255]),
    image('normal', [128, 191, 255, 255]),
  ]
  const material: Material = {
    color: '#fffafa',
    metalness: 0.7,
    roughness: 0.5,
    maps: {
      baseColor: 'print',
      opacity: 'mask',
      ao: 'mask',
      roughness: 'mask',
      metalness: 'metal',
      emissive: 'print',
      normal: 'normal',
    },
    mapping: { mode: 'cylindrical', size: [20, 40], rotation: 23, offset: [0.1, -0.2], mirror: true },
    emissive: '#ffaa33',
    emissiveIntensity: 2,
    normalScale: 0.6,
    aoIntensity: 0.4,
    opacity: 0.8,
    mapIntensity: 0.5,
    clearcoat: 0.4,
  }
  const read = vi.fn(async (asset: ImageAsset) => {
    const file = files.get(asset.hash)
    if (!file) throw Error('Missing fixture')
    return file
  })
  return { assets, material, read, image }
}
