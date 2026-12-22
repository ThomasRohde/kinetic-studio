import { createRequire } from 'node:module'
import { vi } from 'vitest'

// Node has Blob, object URLs and fetch but lacks DOM pixels. Exercise the
// actual glTF exporter, embedded PNG bytes and decoder with lossless RGBA.
// Reject unsupported draw paths instead of faking a successful raster.
type Raster = { width: number, height: number, data: Uint8Array | Uint8ClampedArray }
const { PNG } = createRequire(import.meta.url)('pngjs') as {
  PNG:{ sync:{ write:(im:Raster)=>Buffer,read:(bytes:Buffer)=>Raster } }
}
export function imageGlobals() {
  vi.stubGlobal('self',globalThis)
  vi.stubGlobal('ImageData',class ImageData {
    constructor(public data:Uint8ClampedArray,public width:number,public height:number){}
  })
  vi.stubGlobal('OffscreenCanvas',class Canvas {
    private image?:Raster
    constructor(public width:number,public height:number){}
    getContext(type:string){
      if(type!=='2d') throw Error('Only 2D pixel copies are available')
      return {putImageData:(im: Raster,x:number,y:number)=>{
        if(im.width!==this.width || im.height!==this.height || x!==0 || y!==0) throw Error('Image size mismatch')
        this.image=im
      }}
    }
    async convertToBlob({type}:{type:string}){
      if(!this.image || type!=='image/png')throw Error('Missing PNG pixels')
      return new Blob([Uint8Array.from(PNG.sync.write(this.image))],{type})
    }
  })
  vi.stubGlobal('createImageBitmap',async(blob:Blob)=>{
    const source=PNG.sync.read(Buffer.from(await blob.arrayBuffer()))
    return {...source,close(){}}
  })
}
