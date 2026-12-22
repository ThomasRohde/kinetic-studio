import * as T from 'three'
import { hash, mix, clamp } from './mesh'

// An original, deterministic cutout atlas. Rasterise elliptical pairs of
// leaflets and tapered twigs in memory. Works in a worker without a canvas.
// The lower-left quadrant stays solid for stems, grass blades and stones.
let pixels:Uint8Array|undefined
function samples() {
  const size=512
  const p=new Uint8Array(size*size*4).fill(255)
  // Keep the edge RGB through premultiplied-alpha canvas PNG export.
  // One byte of coverage still falls far below the alpha-test threshold.
  for(let i=0;i<size*size;i++)
    if(i%size>=256||i/size>=256)p[i*4+3]=1
  for(let cell=1;cell<4;cell++) {
    const pine=cell===3, oak=cell===2
    const base=(cell%2)*256+Math.floor(cell/2)*256*size
    function oval(x:number,y:number,a:number,length:number,width:number,light:number) {
      const c=Math.cos(a),s=Math.sin(a)
      const w=Math.ceil(Math.abs(c)*length+Math.abs(s)*width)
      const h=Math.ceil(Math.abs(s)*length+Math.abs(c)*width)
      for(let j=Math.max(7,Math.floor(y-h));j<Math.min(249,y+h);j++) {
        for(let i=Math.max(7,Math.floor(x-w));i<Math.min(249,x+w);i++) {
          const u=((i-x)*c+(j-y)*s)/length
          const v=(-(i-x)*s+(j-y)*c)/width
          const d=u*u+v*v
          if(d>1)continue
          const k=(base+j*size+i)*4
          const vein=Math.abs(v)<.07
          const L=clamp(light*(.79+.18*Math.sqrt(1-d)+.12*u+(vein?.15:0)),.36,1)
          p[k]=255*L
          p[k+1]=255*L
          p[k+2]=247*L
          p[k+3]=255
        }
      }
    }
    function shoot(x:number,y:number,a:number,length:number,r:number,L:number) {
      oval(x+Math.cos(a)*length*.5,y+Math.sin(a)*length*.5,a,length*.57,r,L)
    }
    shoot(127,0,Math.PI/2,233,4,.63)
    let id=1
    for(let b=0;b<10;b++)for(const side of [-1,1]) {
      const r=()=>hash(77227,cell,id++)
      const t=(b+.1)/10
      const x=127,y=26+t*180
      const a=Math.PI/2+side*(.66+.48*r())
      const length=(106+.22*y)*(1-.68*t)*mix(.8,1.15,r())
      shoot(x,y,a,length,2.4,.74)
      for(let j=0;j<(pine?15:7);j++) {
        const d=length*(j+.3)/(pine?15:7)
        const phi=a+(j%2?1:-1)*mix(.34,1.26,r())
        const size=pine?mix(12,24,r()):oak?mix(25,41,r()):mix(17,35,r())
        const shade=mix(.73,1.2,r())
        const u=x+d*Math.cos(a),v=y+d*Math.sin(a)
        shoot(u,v,phi,size,pine?2.45:oak?11:7.8,shade)
        if(oak)for(const d of [-1,1])
          shoot(u+.3*size*Math.cos(phi),v+.3*size*Math.sin(phi),phi+d*.68,size*.59,6.6,shade)
      }
    }
  }
  return p
}
export function foliageAtlas() {
  pixels??=samples()
  const map=new T.DataTexture(pixels,512,512)
  map.name='Procedural branch sprays • birch • oak • pine'
  map.magFilter=T.LinearFilter
  map.minFilter=T.LinearMipmapLinearFilter
  map.generateMipmaps=true
  map.colorSpace=T.SRGBColorSpace
  map.anisotropy=4
  map.needsUpdate=true
  return map
}
