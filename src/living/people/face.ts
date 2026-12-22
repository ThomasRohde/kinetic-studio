import { clamp, directions, rot, sideName, smooth, vec, type Measures, type Side } from './math'
import type { Rig } from './rig'
import type { Person, Point } from './schema'
import { shade, Surface, tint, type Row } from './surface'

const profile: Row[] = [
  [-1, 0, 0, 0, 48],
  [0.5, 13, 16, 0, 47],
  [4, 24, 27, 0, 43],
  [9, 33, 36, 0, 39],
  [15, 41, 46, 0, 33],
  [21, 47, 56, 0, 24],
  [27, 52, 61, 0, 19],
  [32, 55, 64, 0, 16],
  [36, 57, 67, 0, 14],
  [42, 59, 71, 0, 11],
  [46, 60, 74, 0, 8],
  [51, 61, 76, 0, 6],
  [56, 62, 78, 0, 4],
  [60, 62.5, 80, 0, 2],
  [63, 63, 81, 0, 0.7],
  [64,63.2,81,0,.65],
  [65, 63.4, 81, 0, 0.6],
  [66,63.65,81.5,0,.15],
  [67, 63.9, 82, 0, -0.3],
  [68,64.2,82.25,0,-.65],
  [69, 64.5, 82.5, 0, -1],
  [70,64.75,82.75,0,-1.15],
  [71, 65, 83, 0, -1.3],
  [72.5,65.5,83.5,0,-1.65],
  [74, 66, 84, 0, -2],
  [76, 67, 85, 0, -3],
  [79, 68, 85.5, 0, -4],
  [82, 69, 87, 0, -6],
  [85, 70, 88, 0, -7],
  [90, 72, 89, 0, -9],
  [96, 73, 91, 0, -10],
  [101, 73, 92, 0, -11],
  [105, 73, 93, 0, -12],
  [109, 73, 93, 0, -13],
  [114, 73, 94, 0, -14],
  [120, 73, 95, 0, -15],
  [126, 74, 96, 0, -15],
  [131, 75, 97, 0, -16],
  [138, 76, 98, 0, -17],
  [149, 77, 99, 0, -19],
  [162, 77, 100, 0, -20],
  [172, 76, 99, 0, -21],
  [183, 73, 95, 0, -23],
  [195, 68, 89, 0, -25],
  [208, 59, 78, 0, -25],
  [219, 43, 59, 0, -24],
  [225, 31, 43, 0, -23],
  [229, 17, 26, 0, -22],
  [230, 0, 0, 0, -22],
]
const bell = (v: number, mid: number, width: number) => Math.exp(-(((v - mid) / width) ** 2))

/** One shared facial surface for the features, orbital folds, lips and
 * hairline. The shoulders and skull remain independently proportioned. */
function sculpt(p: Person) {
  const lean = Math.sin(p.seed * 1.221)
  const asymmetry = Math.cos(p.seed * 0.648)
  const width = (z: number) =>
    1 + (p.jaw - 1) * (1 - smooth(z, 27, 84)) + (p.cheeks - 1) * bell(z, 82, 18) * 0.4
  const rows: Row[] = profile.map(([z, w, d, x, y]) => [z, w * width(z), d, x, y])
  const cross = (z: number) => {
    const j = clamp(
      rows.findIndex((r) => r[0] >= Math.min(z, 230)),
      1,
      rows.length - 1,
    )
    const a = rows[j - 1],
      b = rows[j]
    const u = clamp((z - a[0]) / (b[0] - a[0]), 0, 1)
    return { rx: a[1] + u * (b[1] - a[1]), ry: a[2] + u * (b[2] - a[2]), mid: a[4]! + u * (b[4]! - a[4]!) }
  }
  const nostril=(x:number,z:number)=>{
    const dx=Math.abs(x-lean*1.14)-9.8*p.nose
    return bell(dx,0,3.8)*bell(z,67.1+dx*.22,1.56)
  }
  const relief = (x: number, z: number) => {
    const u = Math.abs(x)
    const eye = bell(z, 109, 11) * bell(u, 32, 18)
    const orbital = bell(z, 125 + lean * x * 0.029, 9) * bell(u, 30, 23)
    const cheek = bell(z, 88 + asymmetry * x * 0.031, 19) * bell(u, 37, 22)
    const groove = bell(z, 96, 6) * bell(u, 27, 14)
    const nose = x - lean * 1.35 * bell(z, 77, 27)
    const ridge = bell(z, 95, 23) * bell(nose, 0, 10.4)
    const tip = bell(z, 76, 8.7) * bell(nose, 0, 11.3)
    const alar = bell(z, 71.4, 7.3) * bell(Math.abs(nose), 12.8 * p.nose, 6.7)
    const column = bell(z, 68, 5.6) * bell(nose, 0, 4.7)
    const philtrum = bell(z, 56, 8) * (bell(u, 4, 2.4) - 0.62 * bell(x, 0, 2.8))
    const corner = bell(z, 43 + asymmetry * x * 0.04, 6) * bell(u, 25, 5.3)
    const chin = bell(z, 15, 10) * bell(x, 0, 22)
    const hollow = bell(z, 60, 13) * bell(u, 43, 11)
    const fold = bell(z, 58, 14) * bell(u, 20 - (z - 58) * 0.44, 4)
    return (
      -6 * eye +
      4.4 * orbital +
      6.35 * p.cheeks * cheek -
      .95 * groove +
      (12.7 * ridge + 15.2 * tip + 9 * alar + 3.1 * column) * p.nose -2.35*nostril(x,z)+
      1.25 * philtrum -
      1.8 * corner +
      3.2 * chin -
      1.3 * hollow -
      .94 * fold +
      3 * bell(z, 41, 14) * bell(x, 0, 31) -
      1.5 * bell(z, 30, 4) * bell(x, 0, 17)
    )
  }
  const front = (x: number, z: number) => {
    const { rx, ry, mid } = cross(z)
    return mid + ry * Math.sqrt(Math.max(0, 1 - (x / Math.max(0.001, rx)) ** 2)) + relief(x, z)
  }
  return { rows, lean, asymmetry, relief, front, cross,nostril }
}
type Sculpt = ReturnType<typeof sculpt>

function faceLayers(rig: Rig) {
  return {
    skin: new Surface(rig.index),
    eyes: new Surface(rig.index),
    hair: new Surface(rig.index),
    helmet: new Surface(rig.index),
    trim: new Surface(rig.index),
  }
}
type Layers = ReturnType<typeof faceLayers>

function eyelid(layers: Layers, p: Person, m: Measures, side: Side, s: Sculpt) {
  const scale=m.skull
  const n=sideName(side)+'Eye'
  const center=32*side
  const point=(x:number,z:number,y:number)=>vec(x*m.face,y,z).multiplyScalar(scale).add(vec(0,0,m.chin))
  const upper=4.8 + side*s.lean*.31
  const lower=4.26 - side*s.lean*.22
  const at=(u:number,v:number)=>{
    const x=center+u*14.75
    const base=108.34+side*(u*.81+s.asymmetry*.51)
    const w=Math.max(0,1-u*u)**.73
    const z=base+(-lower+v*(upper+lower))*w
    const shut=base-1.6*w
    const relief=.45+3.1*w
    const y=s.front(x,z)+relief+.46*w*Math.sin(v*Math.PI)
    return {x,z,base,w,relief,point:point(x,z,y),morph:{
      blink:vec(0,s.front(x,shut)+relief-y,shut-z).multiplyScalar(scale),
      smile:vec(0,.35*w,.7*w).multiplyScalar(scale),
    }}
  }

  // A single continuous eye patch. The iris, limbus, pupil and catchlight
  // are colours on that patch. Only the inner patch follows the eyeball.
  // Its entire edge is welded to the matching lid morph at every blink.
  const columns=50
  layers.eyes.sheet(columns,20,(u,v)=>{
    const sample=at(2*u-1,v)
    const x=sample.x-center
    const z=sample.z-sample.base-.45
    const angle=Math.atan2(z,x)
    const radius=Math.hypot(x,z)
    const fibre=.93+.18*Math.cos(angle*23+radius*.8)+.12*Math.sin(angle*41-radius*1.7)
    const light=bell(x,-1.7,.74)*bell(z,1.96,.79)
    const white=tint('#ded5c7',p.skin,.29*Math.abs(2*u-1)**3)
    const paint=shade(p.eyes,fibre*(1.12-.06*z))
    const limbus=tint(paint,'#211d1e',smooth(radius,4.6,5.75))
    const pupil=tint('#131419',limbus,smooth(radius,2.52,3.05))
    const shell=tint(pupil,white,smooth(radius,5.5,6.18))
    const weight=(1-smooth(Math.abs(x),3.7,13.4))*Math.sin(v*Math.PI)**.8
    return {point:sample.point,morph:sample.morph,skin:['Head',n,weight],
      color:tint(shell,'#fffada',light),strength:.73+.19*Math.sin(Math.PI*v)-.21*smooth(v,.66,1)}
  },false,true)

  for(const direction of directions){
    const top=direction===1
    layers.skin.sheet(columns,8,(u,v)=>{
      const sample=at(2*u-1,top?1:0)
      const width=sample.w**.68
      const x=sample.x+v*(2*u-1)*3*width
      const end=sample.base+direction*(top?13:12.3)*width
      const z=sample.z+(end-sample.z)*v
      const fold=top?bell(v,.53,.14):bell(v,.4,.18)
      const relief=sample.relief*(1-v)**1.4
        +width*(.62*Math.sin(Math.PI*v)-.43*fold)*smooth(v,0,.24)-.45*smooth(v,.61,1)
      const color=top&&v===0?tint(p.hair,p.skin,.16):tint(p.skin,'#ab6856',(top?.08:.11)*(1-v))
      const strength=top?.91+.09*v-.13*fold:.94+.06*v-.047*fold
      return {point:point(x,z,s.front(x,z)+relief),skin:'Head',color,strength,morph:{
        blink:sample.morph.blink.multiplyScalar(1-v),
        smile:sample.morph.smile.multiplyScalar(1-v),
      }}
    },false,top)
  }
  // Taper the brow and break its silhouette into fine directional tufts.
  layers.hair.sheet(46,6,(u,v)=>{
    const phase=side*.82+s.asymmetry
    const tuft=.32*Math.sin(91*u+phase-1.2*v)+.25*Math.cos(53*u+phase+1.7*v)
    const x=(10.5+43.5*u+.73*v)*side
    const thickness=(1-.59*u)*smooth(u,-.02,.087)*(1-smooth(u,.81,1.02))
    const z=122.5+3.5*Math.sin(3.2*u)+(v-.5)*5.85*thickness-2.8*u+
       side*s.lean*1.45+side*s.asymmetry*1.4*u+tuft*thickness
    const density=(.86+.13*Math.cos(61*u-2.8*v+phase))
      *smooth(u,-.04,.078)*(1-smooth(u,.83,1.08))*(.48+.52*Math.sin(v*Math.PI)**.5)
    return {point:point(x,z,s.front(x,z)+.88+.53*Math.sin(Math.PI*v)*thickness),skin:'Head',
      color:tint(shade(p.skin,.84),shade(p.hair,.78),density),
      morph:{smile:vec(0,0,scale*(1.05+side*.35))}}
  },false,side===1)
}

function head(layers: Layers, p: Person, m: Measures) {
  const { skin, hair } = layers
  const k = m.skull
  const s = sculpt(p)
  const { front } = s
  const skull = (x: number, y: number, z: number): Point => [x * k * m.face, y * k, m.chin + z * k]
  skin.loft(s.rows, 112, p.skin, 'Head', (v, longitude, j) => {
    // Increase longitudinal sampling around the nose and philtrum.
    const a = longitude + 0.68 * Math.cos(longitude)
    const [z, w, d, , mid] = s.rows[j]
    const facing = smooth(Math.sin(a), 0.04, 0.42)
    const x = w * Math.cos(a),
      u = Math.abs(x)
    const y = mid! + d * Math.sin(a) + facing * s.relief(x, z)
    const cheek = facing * bell(z, 87 + x*.027, 18) * bell(u, 40, 16)
    const chin = 1 - smooth(z, 18, 45)
    const flush = cheek * 0.28 + 0.16 * facing * bell(z, 75, 11) * bell(x, 0, 15)
    const shadow = bell(z, 113, 11) * bell(u, 33, 22) + 0.38 * bell(z, 95, 5) * bell(u, 29, 15)
    const jaw = 1 - smooth(z, 0, 55)
    v.point.set(...skull(x + s.asymmetry * jaw * 1.1, y, z))
    const recess=facing*s.nostril(x,z)
    v.color=tint(tint(p.skin,'#b95142',flush),'#532928',recess*.68)
    v.strength=1-.12*facing*shadow-.06*jaw-.08*facing*bell(z,66,4)*bell(u,10,9)-.5*recess
    if (cheek > 0 || chin > 0)
      v.morph = {
        smile: vec(0, cheek * 1.5, cheek * (2.5 + x * 0.009)).multiplyScalar(k),
        speech: vec(0, -chin * 2.3, -chin * 6.8).multiplyScalar(k),
      }
  })
  for (const side of directions) {
    eyelid(layers, p, m, side, s)
    // The shallow concha sits inside a rolled helix. The lobe joins the
    // jaw, while the top of the ear tilts back toward the hairline.
    skin.sheet(
      36,
      12,
      (u, v) => {
        const a = u * Math.PI * 2
        const lobe = bell(Math.sin(a), -1, 0.38)
        const helix = bell(v, 0.79, 0.146)
        const inner = bell(v, 0.43, 0.12)
        const radius = v * (0.98 - 0.12 * lobe)
        const z = 91 + 32 * radius * Math.sin(a)
        const y = -5 + 17 * radius * Math.cos(a) - 0.2 * (z - 91)
        const { rx, ry, mid } = s.cross(z)
        const edge = rx * Math.sqrt(Math.max(0, 1 - ((y - mid) / ry) ** 2))
        const arc = Math.sqrt(1 - v * v)
        const x = side * (edge - 1.6 + arc * (7 + 13 * helix + 5 * inner + 3 * lobe))
        return {
          point: vec(...skull(x, y, z)),
          color: tint(p.skin, '#ab503c', 0.19),
          skin: 'Head',
          strength: 0.71 + 0.24 * helix + 0.13 * inner + 0.16 * lobe,
        }
      },
      true,
      side === 1,
    )
    skin.oval(skull(side * 73, 6, 88), [5 * k, 5 * k, 8 * k], shade(p.skin, 0.91), 'Head', 10, 7)
  }
  const lip = tint(p.skin, '#923933', 0.41)
  for (let i = 0; i < 3; i++) {
    skin.sheet(
      38,
      7,
      (a, b) => {
        const u = 2 * a - 1,
          x = 24.6 * u
        const w = 1 - u * u
        const top = 5 + 1.9 * Math.cos(u * 8.6 + Math.PI)
        const z =
          42 +
          1.7 * u * u +
          u * s.asymmetry * 1.35 +
          0.32 * Math.sin(5.4 * u) +
          w * (i === 0 ? -6.5 * (1 - b) : i === 1 ? 1.2 * b : b * top + 1.2)
        const depth = i === 1 ? 1.5 : i === 0 ? 1.9 * b : 1.9 * (1 - b)
        const y = front(x, z) + 0.56 + w * (depth + (i === 1 ? 0 : 1.65 * Math.sin(b * Math.PI)))
        const smile = 6.1 * u * u * (1 + u * s.lean * 0.18)
        return {
          point: vec(...skull(x, y, z)),
          skin: 'Head',
          color: i === 1 ? '#472623' : shade(lip, i === 0 ? 1 : 0.82),
          morph: {
            smile: vec(1.7 * u, 0.7 * u * u, smile).multiplyScalar(k),
            speech: vec(-1.6 * u, -0.2, w * (i === 0 ? -8.8 : i === 1 ? -8.8 + 9.8 * b : 1)).multiplyScalar(
              k,
            ),
          },
        }
      },
      false,
      true,
    )
  }
  const base = m.shoulder + 31 * m.scale
  skin.loft(
    [
      [base - 57, 75 * k, 72 * k, 0, -6 * k],
      [base, 61 * k, 60 * k, 0, -7 * k],
      [m.chin, 52 * k, 53 * k, 0, -13 * k],
      [m.chin + 35 * k, 54 * k, 54 * k, 0, -19 * k],
      [m.chin + 59 * k, 56 * k, 52 * k, 0, -20 * k],
    ],
    26,
    p.skin,
    'Neck',
    (v, a, j) => {
      if (!j) v.skin = 'Chest'
      else if (j > 1) v.skin = ['Neck', 'Head', Math.min(1, (j - 1) / 2)]
      v.strength = 0.94 - 0.14 * smooth(Math.sin(a), -0.2, 1) * smooth(j, 1, 3)
    },
  )
  if (p.hairstyle !== 'shaved') {
    // Start each strand directly on its hairline. A continuous contour
    // avoids stair-stepping around the temples on a bare head.
    hair.sheet(
      78,
      20,
      (u, v) => {
        const a = u * Math.PI * 2
        const facing = Math.sin(a)
        const edge =
          57 +
          37 * smooth(facing, -0.8, -0.25) +
          19 * smooth(facing, -0.03, 0.14) +
          51 * smooth(facing, 0.13, 0.61) +
          2 * Math.sin(13 * a) +
          s.lean * 4 * Math.cos(a)
        const h = edge + (230 - edge) * Math.sin((v * Math.PI) / 2)
        const { rx, ry, mid } = s.cross(h)
        const wave = Math.cos(21 * a - 0.06 * h)
        const cover = smooth(v, 0, 0.1)
        const scale = 0.976 + cover * (0.098 + 0.012 * wave)
        const x = rx * Math.cos(a) * scale
        const y = (mid + ry * Math.sin(a) + 13) * scale - 13
        const z = h + cover * (4 + smooth(h, 152, 225) * (7 + s.lean * 2 * Math.cos(a) * (1 - v)))
        return { point: vec(...skull(x, y, z)), skin: 'Head', color: p.hair, strength: 0.84 + 0.16 * wave }
      },
      true,
    )
    if (p.hairstyle === 'bun') {
      hair.oval(skull(0, -125, 109), [50 * k, 45 * k, 43 * k], p.hair, 'Head', 21, 15, (v, a, t) => {
        v.strength = 0.88 + 0.16 * Math.cos(14 * a + 9 * t)
      })
    }
  }
}

function helmet(layers: Layers, p: Person, m: Measures) {
  if (!p.helmet) return
  const { helmet: h, trim } = layers
  const k = m.skull,
    w = m.face * k
  const rows: Row[] = [
    [147, 88, 107, 0, -17],
    [147, 99, 121, 0, -12],
    [151, 101, 123, 0, -11],
    [156, 101, 122, 0, -11],
    [158, 94, 117, 0, -13],
    [165, 92, 116, 0, -15],
    [182, 91, 115, 0, -17],
    [205, 85, 110, 0, -19],
    [226, 72, 94, 0, -21],
    [242, 53, 72, 0, -22],
    [252, 32, 44, 0, -22],
    [256, 0, 0, 0, -22],
  ]
  h.loft(rows, 42, p.helmetColor, 'Head', (v, a, j) => {
    if (j >= 1 && j <= 3) {
      const visor = smooth(Math.sin(a), 0.27, 1)
      v.point.y += 40 * visor
      v.point.z -= 4.2 * visor
    }
    const ridge = (1 - smooth(Math.abs(v.point.x), 8, 19)) * smooth(j, 4, 7)
    v.point.z += ridge * 8
    v.point.y += ridge * 5
    if (!j) v.color = '#554f49'
    v.point.x *= m.face
    v.point.multiplyScalar(k)
    v.point.z += m.chin
  })
  trim.loft(
    [
      [138, 84, 105, 0, -17],
      [142, 88, 111, 0, -17],
      [148, 88, 112, 0, -17],
    ],
    30,
    '#252828',
    'Head',
    (v) => {
      v.point.x *= m.face
      v.point.multiplyScalar(k)
      v.point.z += m.chin
    },
  )
  h.box([0, 102 * k, m.chin + 183 * k], [53 * w, 8 * k, 24 * k], '#2d4d55', 'Head', 3 * k)
  h.box([0, 107 * k, m.chin + 184 * k], [29 * w, 3 * k, 6 * k], '#e8c989', 'Head', 1 * k)
  for (const side of directions) {
    for (let i = 0; i < 4; i++) {
      const y = (-47 + i * 16) * k
      trim.box(
        [side * (90 - Math.abs(i - 2)) * w, y, m.chin + 181 * k],
        [4 * w, 10 * k, 21 * k],
        '#525853',
        'Head',
        2,
        rot(0, -side * 10),
      )
    }
    trim.box([side * 91 * w, -9 * k, m.chin + 146 * k], [14 * w, 25 * k, 38 * k], '#293137', 'Head', 5 * k)
    trim.tube(
      [
        [side * 90 * w, -9 * k, m.chin + 142 * k],
        [side * 99 * w, -9 * k, m.chin + 120 * k],
        [side * 101 * w, -9 * k, m.chin + 98 * k],
      ],
      5 * k,
      '#232a2d',
      'Head',
    )
    trim.oval([side * 86 * w, -10 * k, m.chin + 94 * k], [19 * w, 29 * k, 39 * k], '#2b2c2d', 'Head')
    h.oval([side * 99 * w, -10 * k, m.chin + 94 * k], [12 * w, 24 * k, 32 * k], '#cf5723', 'Head')
    trim.oval([side * 109 * w, -10 * k, m.chin + 94 * k], [5 * w, 14 * k, 19 * k], '#3e4242', 'Head')
  }
}

export function face(rig: Rig, p: Person, m: Measures) {
  const kit = faceLayers(rig)
  head(kit, p, m)
  helmet(kit, p, m)
  rig.dress('Skin and lips', kit.skin, { roughness: 0.64 })
  rig.dress('Eyes', kit.eyes, { roughness: 0.26 })
  rig.dress('Hair and brows', kit.hair, { roughness: 0.7 })
  rig.dress('Hard hat and ear cups', kit.helmet, { roughness: 0.41 })
  rig.dress('Headband', kit.trim, { roughness: 0.77 })
}
