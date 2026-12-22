import * as T from 'three'
import { DEG, TAU, Surface, clamp, color, hash, mix, radial, smooth, vec, type Ring } from './mesh'
import type { Tree, V3 } from './schema'

export type BranchInfo={index:number,start:V3,end:V3,elevation:number,azimuth:number,length:number}
export type Detail=0|1|2|3
const palette={
  birch:[0xb6c660,0x829642,0xd39829,0x9a8463],
  oak:[0x9eb04c,0x607838,0xae501e,0x67422b],
  pine:[0x406850,0x335844,0x375342,0x64776c],
  shrub:[0x9db755,0x5c7827,0xb4652b,0x807360],
  grass:[0x97b853,0x819441,0xa18d51,0xada891],
  rock:[0x798351,0x778152,0x867e50,0xbbbeb9],
}
// Inspect the exact same seeded scaffold without constructing leaf surfaces.
export function branchRules(o:Tree) {
  const pine=o.species==='pine',shrub=o.species==='shrub',oak=o.species==='oak'
  const h=o.height*o.age
  const rnd=(i:number,c=0)=>hash(o.seed,i,c)
  const n=Math.max(1,Math.round(o.branches*(.47+.53*o.age)))
  const bottom=pine?.095:oak?.25:shrub?.04:.29
  const width=h*o.crown*(pine?.225:oak?.337:shrub?.63:.208)
  return Array.from({length:n},(_,i)=>{
    const edit=o.branchEdits.find(e=>e.index===i)
    const u=(i+rnd(i,50)*.5)/n
    const t=mix(bottom,.985,u)
    const a=edit?.azimuth!==undefined?edit.azimuth*DEG:
      (i*2.39996323+.48*rnd(i,51)+TAU*rnd(0,92))%TAU
    const shape=pine?(1-u)**.56:(.45+.55*Math.sin(u*Math.PI)**.82)*(1-u)**.17
    const length=width*shape*mix(.69,1.2,rnd(i,52))*(edit?.length??1)
    const elevation=edit?.elevation??(pine?mix(-9,27,u)+17*rnd(i,53):
      shrub?32+24*rnd(i,53):oak?11+34*rnd(i,53):13+31*rnd(i,53))
    return {i,t,u,a,length,elevation,factor:edit?.length??1}
  })
}
export function defaultColors(o:Tree) {
  const shade=o.species==='pine'?0x684d3e:o.species==='birch'?0xd4cbb4:o.species==='rock'?0x726963:0x655440
  return {bark:'#'+shade.toString(16),foliage:'#'+palette[o.species][['spring','summer','autumn','winter'].indexOf(o.season)].toString(16)}
}

function tint(o:Tree) {
  return color(o.foliage??defaultColors(o).foliage)
}
function stone(s:Surface,o:Tree,l:Detail) {
  // Radius irregularity and split facets follow the same seeded surface
  // at all levels. Lichen gathers on the exposed upper caps.
  const sides=[8,13,22,32][l], rings=[5,8,14,20][l]
  const h=o.height*o.age*.73
  const shade=color(o.bark??defaultColors(o).bark)
  const moss=tint(o)
  const path:Ring[]=[]
  for(let i=0;i<=rings;i++) {
    const t=i/rings
    path.push({
      p:vec(h*(t-.5)*.45,0,h*(.35-.62*Math.cos(t*Math.PI))),
      radius:Math.sin(t*Math.PI)**.69*o.diameter*.5*o.age,
      aspect:.78,tint:shade,
    })
  }
  s.sweep(path,sides,(i,j,p,c)=>{
    const irregular=.11*Math.sin(3*TAU*j/sides)+.061*Math.cos(4*TAU*j/sides+i*.5)+
      (hash(o.seed,j,44)-.5)*.11+(hash(o.seed,i,j)-.5)*.09
    p.x*=1+irregular
    p.y*=1+irregular
    p.z+=irregular*h*.34+.17*p.x-.077*p.y
    c.lerp(moss,smooth(.41,1.05,p.z/h+irregular+hash(o.seed+524,i,j)*.4)*clamp(o.density)).multiplyScalar(
      (.56+.99*hash(o.seed+9,i,j))*(.36+.75*smooth(-.1,.42,p.z/h)))
  })
}
function meadow(s:Surface,o:Tree,l:Detail) {
  const size=o.height*o.age
  const amount=Math.max(3,Math.round([4,8,16,36][l]*o.density))
  const grass=tint(o)
  for(let i=0;i<amount;i++) {
    const r=(c:number)=>hash(o.seed,i,c)
    const a=TAU*r(2), h=size*mix(.45,1.3,r(3))
    const p=radial(a,size*Math.sqrt(r(4))*.47,-size*.053)
    const bent=radial(a,size*(.21+.53*r(5)),h)
    const tip=p.clone().add(bent)
    const side=radial(a+1.57,size*[.078,.049,.023,.016][l]*(1+r(6)))
    const base=grass.clone().lerp(color(0x697339),.42).multiplyScalar(.39+.17*r(7))
    const top=grass.clone().lerp(color(0xdac98c),r(9)*.35).multiplyScalar(.8+.55*r(8))
    const flex=h*.039
    const a0=s.point(p.clone().sub(side),base,0,0)
    const a1=s.point(p.clone().add(side),base,1,0)
    const a2=s.point(tip,top,.5,1,flex)
    if(l<2)s.faces.push(a0,a1,a2)
    else {
      const halfway=p.clone().lerp(tip,.47).add(radial(a,-h*.147,h*.19))
      const a3=s.point(halfway.clone().sub(side.clone().multiplyScalar(.62)),grass,0,.62,flex*.39)
      const a4=s.point(halfway.clone().add(side.clone().multiplyScalar(.62)),grass,1,.62,flex*.39)
      s.faces.push(a0,a1,a3,a1,a4,a3,a3,a4,a2)
      if(i%11===5&&o.season!=='winter') {
        const stalk=p.clone().add(radial(a,.23*h,h*1.41))
        const wheat=color(o.season==='spring'?0xd4e1b5:0xdec38b)
        s.blade(p,stalk,side.clone().multiplyScalar(.36),vec(),top,flex,undefined,0,false)
        for(let j=0;j<5;j++)s.blade(stalk.clone().lerp(p,.025*j),stalk.clone().add(radial(a+j*2.39,h*.065,h*(.13-.03*j))),
          radial(a+j*2.39+1.57,h*.027),vec(),wheat,flex*1.16,undefined,flex,false)
      }
    }
  }
}

export function stemProfile(o:Tree) {
  const pine=o.species==='pine',oak=o.species==='oak'
  const h=o.height*o.age, lean=Math.tan(o.lean*DEG)
  const radius=o.diameter/2*(o.age**1.25)*(oak?1.72:pine?1.21:1)
  const rnd=(i:number,c=0)=>hash(o.seed,i,c)
  // Independent of the polygon budget, so a change of detail preserves the
  // branch origins and centerlines, plus the timing of the bend.
  function center(t:number) {
    if(o.stem) {
      const u=clamp(t)*(o.stem.length-1)
      const i=Math.min(o.stem.length-2,Math.floor(u))
      return vec().fromArray(o.stem[i]).lerp(vec().fromArray(o.stem[i+1]),u-i)
    }
    const sway=(pine?.009:oak?.057:.022)*h
    return vec(lean*h*t+sway*t*Math.sin(7*t+TAU*rnd(2,78)),
      sway*Math.sin(9*t+TAU*rnd(2,79))*t,t*h)
  }
  function girth(t:number) {
    if(o.stem) {
      const u=clamp(t)*(o.stem.length-1)
      const i=Math.min(o.stem.length-2,Math.floor(u))
      return mix(o.stem[i][3],o.stem[i+1][3],u-i)
    }
    return radius*(1-clamp(t))**o.taper*(1+.58*Math.exp(-20*t))
  }
  return {center,girth,radius}
}

function tree(s:Surface,o:Tree,l:Detail,branches:BranchInfo[]) {
  const pine=o.species==='pine', birch=o.species==='birch', shrub=o.species==='shrub', oak=o.species==='oak'
  const h=o.height*o.age
  const bark=color(o.bark??defaultColors(o).bark)
  const foliage=tint(o)
  const bare=o.season==='winter'&&!pine
  const rnd=(i:number,c=0)=>hash(o.seed,i,c)
  const {center,girth,radius}=stemProfile(o)
  const flex=(t:number)=>h*(pine?.0011:shrub?.017:.00165)*clamp(t)**1.85
  const path:Ring[]=[]
  const segments=o.stem?o.stem.length-1:[5,9,22,44][l]
  for(let i=0;i<=segments;i++) {
    const t=i/segments
    const p=center(t)
    if(i===0&&!o.stem)p.z-=h*.027
    const shade=bark.clone().multiplyScalar(mix(.45,1,smooth(0,.29,t)))
    path.push({p,radius:girth(t),tint:shade,flex:flex(t)})
  }
  const radialSteps=[4,6,9,14][l]
  s.sweep(path,radialSteps,(i,j,p,c)=>{
    const variation=.74+.25*rnd(j,63)+.14*rnd(i,j)
    c.multiplyScalar(variation)
    if(birch&&rnd(i,j+101)<.13)c.multiplyScalar(.25)
    if(path[i].radius>0)p.lerp(path[i].p,.08*(rnd(j+23,4)-.5))
  })
  if(l>1&&!o.stem&&!shrub) {
    for(let i=0;i<8;i++) {
      const a=i*TAU/8+rnd(i,7)*.4
      const length=radius*(2+3*rnd(i,8))
      s.sweep([
        {p:radial(a,radius*.65,radius*1.77),radius:radius*.43,tint:bark},
        {p:radial(a,radius*1.34,radius*.44),radius:radius*.63,tint:bark},
        {p:radial(a,length,-radius*.55),radius:radius*.16,tint:bark},
      ],5)
    }
    if(birch) {
      // Narrow transverse lenticels break up the pale paper bark. They are
      // curved into the same local axis as the underlying stem.
      for(let j=0;j<(l===2?107:210);j++) {
        const t=.045+.73*rnd(j,27)
        const i=Math.floor(t*segments)
        const p=path[i].p.clone().lerp(path[i+1].p,t*segments-i)
        const a=TAU*rnd(j,28),r=girth(t)*1.062
        const base=p.clone().add(radial(a,r))
        const arc=.11+.51*rnd(j,29)
        const width=.016+rnd(j,30)*.12
        s.blade(p.clone().add(radial(a-arc,r)),p.clone().add(radial(a+arc,r)),
          vec(0,0,r*width*1.72),radial(a,r*(1-Math.cos(arc))),color(0x453e35),flex(t),undefined,flex(t),false)
        if(rnd(j,31)<.15)s.blade(base,base.clone().add(vec(0,0,r*.5)),radial(a+1.57,r*.12),vec(),
          color(0x76604d),flex(t),undefined,flex(t),false)
      }
    }
  }
  for(const {i,t,u,a,length,elevation} of branchRules(o)) {
    if(length===0)continue
    const start=center(t)
    const end=start.clone().add(radial(a,length*Math.cos(elevation*DEG),length*Math.sin(elevation*DEG)))
    branches.push({index:i,start:start.toArray(),end:end.toArray(),
      elevation,azimuth:a/DEG,length})
    const bend=radial(a+1.57,length*(rnd(i,54)-.5)*.27,(pine?-.09:birch?.135:.088)*length)
    const mid=start.clone().lerp(end,.52).add(bend)
    const girth0=Math.max(girth(t)*(.19+.23*rnd(i,47)),.014*length)
    const tint0=bark.clone().multiplyScalar(birch?.42:.77)
    const bend0=flex(t),bend1=bend0+length*.004
    const ring0={p:start,radius:girth0,tint:tint0,flex:bend0}
    const ring1={p:mid,radius:girth0*.59,tint:tint0,flex:mix(bend0,bend1,.45)}
    const ring2={p:end,radius:0,tint:tint0,flex:bend1}
    if(l>0||bare||o.density===0)
      s.sweep(l<2?[ring0,ring2]:[ring0,ring1,ring2],[3,3,5,7][l])
    const count=pine?[2,5,9,12][l]:[1,3,7,9][l]
    for(let k=0;k<count;k++) {
      const key=i*157+k*13
      const v=count===1?.59:mix(.19,.97,k/(count-1))
      const base=v<=.52?start.clone().lerp(mid,v/.52):mid.clone().lerp(end,(v-.52)/.48)
      const azimuth=a+(k%2?1:-1)*mix(.48,1.65,rnd(key,55))
      const twig=length*(pine?.28:.36)*(.52+.61*rnd(key,56))
      const anchor=count===1?base.clone():
        base.clone().add(radial(azimuth,twig,twig*(pine?.17:shrub?.22:oak?.71:.36)))
      const f0=mix(bend0,bend1,v)
      const f1=f0+twig*.006
      if(l>=2||(bare&&l>0))s.sweep([
        {p:base,radius:girth0*.26,tint:tint0,flex:f0},
        {p:anchor,radius:0,tint:tint0,flex:f1},
      ],3)
      if(bare||o.density===0)continue
      const leafCount=Math.ceil((pine?[5,9,16,24][l]:[4,6,10,19][l])*o.density)
      const bladeLength=length*(pine?[1.05,.75,.54,.39][l]:[.89,.59,.395,.27][l])*(shrub?.87:1)
      const shade=foliage.clone().multiplyScalar((.71+.41*u)*(.86+.51*rnd(key,57)))
      for(let j=0;j<leafCount;j++) {
        const q=key*53+j
        const phi=TAU*rnd(q,58)
        const rise=pine?-.43+1.51*rnd(q,59):birch?-.83+1.11*rnd(q,59):-.17+1.04*rnd(q,59)
        const size=bladeLength*(.56+.61*rnd(q,60))
        const axis=radial(phi,size,rise*size)
        const spread=o.leafShape==='round'?.71:o.leafShape==='lance'?.17:.51
        const side=radial(phi+1.57,spread*size*(.6+.7*rnd(q,61)),size*(rnd(q,62)-.5)*.58)
        const origin=anchor.clone().addScaledVector(axis,-.18)
        const tip=anchor.clone().add(axis)
        const bow=vec(0,0,size*(pine?.11:birch?.06:.16))
        const tone=shade.clone().multiplyScalar(.67+.71*rnd(q,64))
        s.spray(origin,tip,side,bow,tone,f1+size*.009,f1,pine?3:oak?2:1)
        // Fine tips around the main clusters read as individual leaves
        // close to camera and share their parent shoot's bending weight.
        if(l===3)for(let f=0;f<3;f++) {
          const beta=phi+TAU*rnd(q,f+65)
          const b=tip.clone().lerp(anchor,.36*rnd(q,f+68))
          const len=size*.20
          s.blade(b,b.clone().add(radial(beta,len,-len*rnd(q,f+71))),radial(beta+1.57,len*spread),
            vec(),tone,f1+size*.013,undefined,f1+size*.009,false)
        }
      }
    }
  }
}

export function plantGeometry(o:Tree,l:Detail) {
  const surface=new Surface()
  const branches:BranchInfo[]=[]
  if(o.species==='rock')stone(surface,o,l)
  else if(o.species==='grass')meadow(surface,o,l)
  else tree(surface,o,l,branches)
  const geometry=surface.finish('plant')
  geometry.name=o.species+' • '+o.seed+' • L'+l
  return {geometry,branches}
}
