import { clamp, directions, rot, sideName, smooth, vec, type Measures, type Side } from './math'
import type { Rig } from './rig'
import type { Person, Point } from './schema'
import { shade, Surface, tint, type Row } from './surface'

const profile:Row[]=[
  [-1,8,7,0,50],[2,21,21,0,48],[9,32,34,0,42],[15,39,47,0,32],
  [21,45,57,0,21],[29,51,63,0,16],[36,55,67,0,13],[42,57,72,0,9],
  [46,58,74,0,7],[51,59,76,0,5],[58,61,79,0,2],[63,62,81,0,0],
  [68,63,83,0,-1],[72,64,84,0,-2],[76,66,85,0,-3],[80,68,86,0,-5],
  [84,70,88,0,-7],[90,72,89,0,-9],[96,73,91,0,-10],[102,73,92,0,-12],
  [108,73,93,0,-13],[114,73,94,0,-14],[120,73,95,0,-15],[126,74,96,0,-15],
  [131,75,97,0,-16],[138,76,98,0,-17],[149,77,99,0,-19],[162,77,100,0,-20],
  [172,76,99,0,-21],[183,73,95,0,-23],[195,68,89,0,-25],[208,59,78,0,-25],
  [219,43,59,0,-24],[225,31,43,0,-23],[229,17,26,0,-22],[230,0,0,0,-22],
]
const bell=(v:number,mid:number,width:number)=>Math.exp(-(((v-mid)/width)**2))
function relief(x:number,z:number){
  const u=Math.abs(x)
  const eye=bell(z,109,12)*bell(u,32,17)
  const orbital=bell(z,127,7)*bell(u,30,24)
  const cheek=bell(z,88,18)*bell(u,37,19)
  const ridge=bell(z,94,24)*bell(x,0,9)
  const tip=bell(z,75,9)*bell(x,0,11)
  const alar=bell(z,70,6)*bell(u,12,6)
  return -5.2*eye+4*orbital+6.6*cheek+14*ridge+18*tip+9*alar+
    3*bell(z,41,12)*bell(x,0,31)+3*bell(z,14,9)*bell(x,0,19)
}
function front(x:number,z:number){
  const j=clamp(profile.findIndex(r=>r[0]>=z),1,profile.length-1)
  const a=profile[j-1],b=profile[j]
  const u=clamp((z-a[0])/(b[0]-a[0]),0,1)
  const rx=a[1]+u*(b[1]-a[1])
  const ry=a[2]+u*(b[2]-a[2])
  const mid=a[4]!+u*(b[4]!-a[4]!)
  return mid+ry*Math.sqrt(Math.max(0,1-(x/rx)**2))+relief(x,z)
}

function faceLayers(rig:Rig) {
  return {
    skin:new Surface(rig.index), eyes:new Surface(rig.index), hair:new Surface(rig.index),
    helmet:new Surface(rig.index), trim:new Surface(rig.index),
  }
}
type Layers=ReturnType<typeof faceLayers>

function eyelid(layers:Layers,p:Person,m:Measures,side:Side) {
  const scale=m.skull
  const n=sideName(side)+'Eye'
  const center=32*side
  const point=(x:number,z:number,y:number)=>vec(x*m.face,y,z).multiplyScalar(scale).add(vec(0,0,m.chin))
  const at=(u:number,v:number,pad:number)=>{
    const x=center+u*15.3
    const base=108.5+side*u*.9
    const w= Math.max(0,1-u*u)**.77
    const z=base+v*w
    const y=front(x,z)+1.2+pad+2.7*w
    return {point:point(x,z,y),morph:{blink:vec(0,-1.7,-(z-base)).multiplyScalar(scale)}}
  }
  layers.eyes.sheet(22,5,(u,v)=>({
    ...at(u*2-1,-5.7+v*12,0),skin:'Head',color:'#e4d7c4',strength:.74+.25*Math.sin(v*Math.PI),
  }),false,true)
  const iris=(offset:number,r:number,tone:string,x0=0,z0=0)=>{
    layers.eyes.sheet(20,3,(u,v)=>{
      const x=x0+r*v*Math.cos(u*2*Math.PI),z=z0+r*v*Math.sin(u*2*Math.PI)
      const part=at(x/15.3,z,offset)
      part.morph.blink.y-=offset*scale
      return {...part,skin:n,color:tone,strength:.85+.15*Math.sin(13*u)}
    })
  }
  iris(.6,5.7,'#352a22')
  iris(.9,5.1,p.eyes)
  iris(1.25,2.4,'#191415')
  iris(1.65,1.1,'#fff8e4',-1.6,2.25)
  for(const s of directions) {
    const upper=s===1
    layers.skin.sheet(27,3,(u,v)=>{
      const sample=at(2*u-1,s*(upper?6.3:5.7),.68)
      const x=center+15.3*(2*u-1)
      const z=109+s*(upper?10:9)
      sample.point.lerp(point(x,z,front(x,z)+1.3),v)
      sample.morph.blink.multiplyScalar(1-v)
      return {...sample,skin:'Head',color:upper&&v<.3?shade(p.hair,.7):shade(p.skin,.84+.15*v)}
    },false,upper)
  }
  layers.hair.sheet(20,3,(u,v)=>{
    const x=(10+45*u)*side
    const z=125+3.4*Math.sin(u*3.6)+(v-.5)*6.8*(1-.66*u)-3*u
    return {point:point(x,z,front(x,z)+1.5),skin:'Head',color:shade(p.hair,.9+.2*v),
      morph:{smile:vec(0,0,scale*1.6)}}
  },false,side===1)
}

function head(layers:Layers,p:Person,m:Measures) {
  const {skin,hair}=layers
  const k=m.skull
  const skull=(x:number,y:number,z:number):Point=>[x*k*m.face,y*k,m.chin+z*k]
  skin.loft(profile,76,p.skin,'Head',(v,a)=>{
    const {x,z}=v.point
    const facing=smooth(Math.sin(a),.04,.42)
    v.point.y+=facing*relief(x,z)
    const cheek=facing*bell(z,83,15)*bell(Math.abs(x),42,16)
    const chin=1-smooth(z,18,45)
    v.point.x*=m.face
    v.point.multiplyScalar(k)
    v.point.z+=m.chin
    v.color=tint(p.skin,'#a74637',cheek*.22)
    v.strength=.98-.1*facing*bell(z,114,10)*bell(Math.abs(x),33,22)
    if(cheek>0||chin>0)v.morph={
      smile:vec(0,cheek*1.5,cheek*2.7).multiplyScalar(k),
      speech:vec(0,-chin*2.3,-chin*6.8).multiplyScalar(k),
    }
  })
  for(const side of directions){
    eyelid(layers,p,m,side)
    skin.oval(skull(side*72,-9,91),[12*k,15*k,29*k],p.skin,'Head',15,11,(v,a,t)=>{
      v.point.x+=side*(t-.5)*6*k
      v.point.y-=5*t*k
      if(Math.cos(a)*side>.5&&t>.24&&t<.77)v.color=shade(p.skin,.68)
    })
    skin.oval(skull(side*77,1,87),[7*k,6*k,12*k],p.skin,'Head',10,7)
    const x=side*9.5
    skin.oval(skull(x,front(x,68)+.2,68),[3.5*k,1.8*k,1.6*k],shade(p.skin,.26),'Head',10,6)
  }
  const lip=tint(p.skin,'#823a36',.44)
  for(let i=0;i<3;i++){
    skin.sheet(28,4,(a,b)=>{
      const u=2*a-1, x=24.5*u
      const w=1-u*u
      const top=5.1+1.6*Math.cos(u*8.6+Math.PI)
      const z=42+1.3*u*u+w*(i===0?-5.7*(1-b):i===1?b:b*top+1)
      const y=front(x,z)+1.2+w*(i===1?.9:2.1+Math.sin(b*Math.PI)*1.3)
      return {point:vec(...skull(x,y,z)),skin:'Head',
        color:i===1?'#452525':shade(lip,i===0?1:.85),
        morph:{smile:vec(1.4*u,0,6.1*u*u).multiplyScalar(k),
          speech:vec(-1.6*u,-1, w*(i===0?-9:i===1?-9+10*b:1)).multiplyScalar(k)}}
    },false,true)
  }
  const base=m.shoulder+31*m.scale
  skin.loft([
    [base-57,75*k,72*k,0,-6*k],[base,61*k,60*k,0,-7*k],
    [m.chin,52*k,53*k,0,-12*k],[m.chin+53*k,56*k,58*k,0,-19*k],
  ],22,p.skin,'Neck',(v,_a,j)=>{
    if(!j)v.skin='Chest'
    else if(j>1)v.skin=['Neck','Head',(j-1)/2]
  })
  if(p.hairstyle!=='shaved'){
    const rows=profile.slice(11)
    hair.loft(rows,40,p.hair,'Head',(v,a,j)=>{
      const h=rows[j][0]
      const line=60+45*smooth(Math.sin(a),-.72,.05)+62*smooth(Math.sin(a),.07,.59)
      const cover=smooth(h,line-8,line+6)
      const scale=.87+cover*(.18+.017*Math.sin(19*a+.1*h))
      v.point.x*=m.face*scale
      v.point.y=(v.point.y+13)*scale-13
      v.point.z+=cover*(4+smooth(h,152,225)*6)
      v.point.multiplyScalar(k)
      v.point.z+=m.chin
      v.strength=.76+.24*Math.cos(21*a-.08*h)
    })
    if(p.hairstyle==='bun'){
      hair.oval(skull(0,-125,109),[50*k,45*k,43*k],p.hair,'Head',21,15,(v,a,t)=>{
        v.strength=.88+.16*Math.cos(14*a+9*t)
      })
    }
  }
}

function helmet(layers:Layers,p:Person,m:Measures){
  if(!p.helmet)return
  const {helmet:h,trim}=layers
  const k=m.skull,w=m.face*k
  const rows:Row[]=[
    [147,88,107,0,-17],[147,99,121,0,-12],[151,101,123,0,-11],[156,101,122,0,-11],
    [158,94,117,0,-13],[165,92,116,0,-15],[182,91,115,0,-17],[205,85,110,0,-19],
    [226,72,94,0,-21],[242,53,72,0,-22],[252,32,44,0,-22],[256,0,0,0,-22],
  ]
  h.loft(rows,42,p.helmetColor,'Head',(v,a,j)=>{
    if(j>=1&&j<=3){
      const visor=smooth(Math.sin(a),.27,1)
      v.point.y+=40*visor
      v.point.z-=4.2*visor
    }
    const ridge=(1-smooth(Math.abs(v.point.x),8,19))*smooth(j,4,7)
    v.point.z+=ridge*8
    v.point.y+=ridge*5
    if(!j)v.color='#554f49'
    v.point.x*=m.face
    v.point.multiplyScalar(k)
    v.point.z+=m.chin
  })
  trim.loft([[138,84,105,0,-17],[142,88,111,0,-17],[148,88,112,0,-17]],30,'#252828','Head',v=>{
    v.point.x*=m.face
    v.point.multiplyScalar(k)
    v.point.z+=m.chin
  })
  h.box([0,102*k,m.chin+183*k],[53*w,8*k,24*k],'#2d4d55','Head',3*k)
  h.box([0,107*k,m.chin+184*k],[29*w,3*k,6*k],'#e8c989','Head',1*k)
  for(const side of directions){
    for(let i=0;i<4;i++){
      const y=(-47+i*16)*k
      trim.box([side*(90-Math.abs(i-2))*w,y,m.chin+181*k],[4*w,10*k,21*k],'#525853','Head',2,rot(0,-side*10))
    }
    trim.box([side*91*w,-9*k,m.chin+146*k],[14*w,25*k,38*k],'#293137','Head',5*k)
    trim.tube([[side*90*w,-9*k,m.chin+142*k],[side*99*w,-9*k,m.chin+120*k],
      [side*101*w,-9*k,m.chin+98*k]],5*k,'#232a2d','Head')
    trim.oval([side*86*w,-10*k,m.chin+94*k],[19*w,29*k,39*k],'#2b2c2d','Head')
    h.oval([side*99*w,-10*k,m.chin+94*k],[12*w,24*k,32*k],'#cf5723','Head')
    trim.oval([side*109*w,-10*k,m.chin+94*k],[5*w,14*k,19*k],'#3e4242','Head')
  }
}

export function face(rig:Rig,p:Person,m:Measures) {
  const kit=faceLayers(rig)
  head(kit,p,m)
  helmet(kit,p,m)
  rig.dress('Skin and lips',kit.skin,{roughness:.64})
  rig.dress('Eyes',kit.eyes,{roughness:.26})
  rig.dress('Hair and brows',kit.hair,{roughness:.7})
  rig.dress('Hard hat and ear cups',kit.helmet,{roughness:.41})
  rig.dress('Headband',kit.trim,{roughness:.77})
}
