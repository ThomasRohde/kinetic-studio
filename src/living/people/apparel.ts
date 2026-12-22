import { digits, fingerLengths } from './hierarchy'
import { clamp, directions, rot, sideName, smooth, vec, type Measures, type Side } from './math'
import type { Rig } from './rig'
import type { Person, Point } from './schema'
import { shade, Surface, tint, type Row, type Skin } from './surface'

const strip='#cfd5c7', signal='#f3b441', carbon='#282e30', trim='#3a4349', leather='#49362d'
type Kit=ReturnType<typeof layers>
function layers(rig:Rig){
  return {
    fabric:new Surface(rig.index), leather:new Surface(rig.index), hard:new Surface(rig.index),
    tape:new Surface(rig.index), skin:new Surface(rig.index),
  }
}

function torsoWeight(z:number,m:Measures,field:boolean): Skin {
  const t=(z-m.hip)/(m.shoulder-m.hip)
  if(t<.27)return ['Hips','Spine',smooth(t,0,.27)]
  if(field)return t<.44?['Spine','Back',smooth(t,.27,.44)]:['Back','Chest',smooth(t,.44,.72)]
  return ['Spine','Chest',smooth(t,.27,.72)]
}

function jacket(kit:Kit,p:Person,m:Measures) {
  const {fabric,leather:hide,tape,hard}=kit
  const w=m.width*p.fit, s=m.scale, h=m.shoulder-m.hip
  const paint=p.jacket?p.suit:tint(p.suit,carbon,.56)
  const belt=m.hip+.16*h
  const shape=(rows:Row[])=>rows.map(([t,x,y,mid=0])=>
    [m.hip+t*h,x*w,y*w,0,mid*s,.87] as Row)
  // The coverall bib and its belt continue underneath the jacket.
  fabric.loft(shape([
    [-.195,84,66],[-.16,148,94],[-.08,178,119,-8],[.008,181,125,-8],[.08,170,113,-4],
    [.15,156,111],[.26,152,106],[.30,148,101],[.31,0,0],
  ]),26,shade(p.suit,.7),undefined,v=>{v.skin=torsoWeight(v.point.z,m,p.rig==='field')})
  hide.loft(shape([[.091,168,119],[.1,172,123],[.18,169,121],[.19,168,119]]),32,carbon,'Hips')
  hard.box([0,124*w,belt-9],[72*w,12,39*s],'#92968c','Hips',5)
  hide.box([0,131*w,belt-9],[54*w,5,21*s],carbon,'Hips')
  for(const side of directions){
    hide.box([side*76*w,117*w,belt-13],[19*w,12,59*s],trim,'Hips',3,rot(0,0,-side*18))
    hide.box([side*143*w,67*w,belt-26],[56*w,32,71*s],leather,'Hips',7,rot(0,0,-side*47))
    hard.box([side*153*w,78*w,belt-15],[33*w,8,7*s],'#757872','Hips',2,rot(0,0,-side*47))
  }
  const shell=shape([
    [.18,162,117],[.19,176,129],[.21,174,128],[.23,177,128],[.27,168,125],
    [.32,165,122],[.33,169,126],[.36,171,126],[.39,168,125],[.44,171,126],
    [.49,178,130],[.54,182,133],[.58,187,136],[.63,194,139],[.69,195,141],
    [.74,196,141],[.79,196,139],[.84,195,135],[.90,194,129],[.95,195,123],
    [1,193,113],[1.04,173,104],[1.08,137,94],[1.11,100,82],[1.13,71,65],
  ])
  // Shoulder span influences only the upper section. Keep the arm socket
  // inside the cover while retaining a distinct waist under a wide build.
  for(const row of shell){
    const t=(row[0]-m.hip)/h
    row[1]*=1+smooth(t,.62,.97)*(p.shoulders/p.build**.52-1)
  }
  const ripple=(a:number,t:number)=>1+.009*Math.sin(a*7+t*16+.8)+.006*Math.sin(a*13+t*29)
  fabric.loft(shell,40,paint,undefined,(v,a)=>{
    const t=(v.point.z-m.hip)/h
    const wrinkle=ripple(a,t)
    v.point.x*=wrinkle
    v.point.y*=wrinkle
    v.point.z+=s*(Math.sin(4*a+t*8)*3+Math.sin(7*a-t*15)*2)
    v.skin=torsoWeight(v.point.z,m,p.rig==='field')
    v.strength=.82+.17*smooth(t,.23,.74)+.05*Math.cos(8*a+t*22)
    if(t>.94 && Math.abs(Math.sin(a))<.82)v.color=trim
  })
  // Front panels match the jacket's changing radius. Offset only enough
  // to clear the folds, including the inside of a trunk flex.
  const at=(x:number,t:number,front:number,pad:number):Point=>{
    const z=m.hip+t*h
    const i=clamp(shell.findIndex(r=>r[0]>=z),1,shell.length-1)
    const a=shell[i-1],b=shell[i]
    const fraction=clamp((z-a[0])/(b[0]-a[0]),0,1)
    const rx=a[1]+(b[1]-a[1])*fraction
    const ry=a[2]+(b[2]-a[2])*fraction
    const y=ry*Math.max(.02,1-Math.abs(x/rx)**(2/.87))**(.87/2)
    return [x,front*(y+pad),z]
  }
  const panel=(sheet:Surface,cx:number,width:number,low:number,high:number,pad:number,
    front:number,color:string)=>{
    sheet.sheet(6,5,(u,v)=>{
      const point=vec(...at((cx+width*(u-.5))*w,low+(high-low)*v,front,pad))
      return {point,color,skin:torsoWeight(point.z,m,p.rig==='field'),
        strength:.77+.23*Math.sin(Math.PI*u)**.22}
    },false,front===1)
  }
  for(const front of [-1,1]){
    panel(tape,0,294,.449,.519,8,front,strip)
    panel(fabric,0,288,.452,.458,9,front,trim)
    for(const side of directions){
      if(p.jacket){
        panel(tape,side*92,39,.516,1.016,6,front,strip)
        panel(fabric,side*92,14,.516,1.027,8,front,signal)
      }
    }
  }
  panel(hide,0,14,.192,1.062,8,1,carbon)
  panel(hard,0,4,.196,1.056,10,1,'#858983')
  panel(hard,0,12,.973,1.011,13,1,'#b1b8b2')
  for(const side of directions){
    const cx=side*98
    panel(fabric,cx,94,.6,.81,12,1,shade(p.suit,.87).getStyle())
    panel(hide,cx,94,.782,.821,15,1,trim)
    panel(tape,cx,14,.782,.815,17,1,strip)
    panel(fabric,cx,86,.61,.618,15,1,trim)
    panel(hide,cx,79,.304,.331,9,1,carbon)
    if(side===-1){
      panel(hide,cx,58,.65,.743,17,1,carbon)
      panel(tape,cx,41,.671,.691,19,1,strip)
      panel(tape,cx-7,27,.704,.721,19,1,strip)
    }
  }
  // Standing collar with a dipped throat and a folded contrasting binding.
  const collar=shape([[1.003,99,76],[1.069,107,91],[1.155,97,82],[1.169,92,79],[1.161,78,67],[1.06,78,68]])
  for(const row of collar){row[1]*=m.skull/w;row[2]*=m.skull/w}
  fabric.loft(collar,32,paint,'Chest',(v,a,i)=>{
    v.point.z-=smooth(Math.sin(a),.21,1)*45*s
    if(i>2)v.color=trim
  })
  if(p.tool){
    // Flank holster and suspended 24 mm spanner. Its driver follows the
    // belt with a damped secondary swing from the pose evaluator.
    const x=171*w,y=-99*w
    hide.box([x,y,belt-78*s],[62*s,48*s,152*s],leather,'Hips',8,rot(0,0,46))
    hide.box([x,y,belt-16*s],[69*s,55*s,24*s],carbon,'Hips',4,rot(0,0,46))
    const z=belt+113*s
    hard.rod([x,y,belt-53*s],[x,y,z],13*s,'#969b99','Spanner',10,11*s)
    hard.torus([x,y,z],23*s,9*s,'#c7c9bd','Spanner',rot(90,0,30),24,7)
    hard.rod([x,y,belt+35*s],[x,y,belt+62*s],14*s,signal,'Spanner',12)
  }
}

function sleeve(kit:Kit,p:Person,m:Measures,side:Side){
  const n=sideName(side),x=m.acromion*side,z=m.shoulder-m.upper,w=m.width*p.fit
  const {fabric,leather:hide}=kit
  const l=m.lower,u=m.upper
  // U and L are fractions of the shoulder and forearm rest lengths.
  const bands:Row[]=[
    [-1,42,45],[-.94,43,47],[-.9,48,49],[-.86,49,53],[-.81,46,53],[-.76,51,54],
    [-.70,48,55],[-.65,50,53],[-.56,53,56],[-.49,55,59],[-.45,54,60],[-.4,57,62],
    [-.30,61,65],[-.23,59,61],[-.175,63,64],[-.13,62,62],[-.08,65,68],
    [-.04,61,65],[0,62,65],[.055,65,67],[.11,60,62],[.16,63,65],[.23,63,65],
    [.32,65,67],[.49,67,71],[.54,68,72],[.58,69,72],[.64,70,72],[.71,72,76],
    [.77,75,77],[.83,76,80],[.91,77,82],[1,76,83],[1.09,71,74],[1.155,58,66],
    [1.207,38,47],[1.232,17,30],[1.24,0,0],
  ]
  const rows=bands.map(([t,a,b])=>[z+(t<0?t*l:t*u),a*w,b*w,x,0,.91] as Row)
  const color=p.jacket ? p.suit : shade(p.suit,.5)
  fabric.loft(rows,20,color,n+'UpperArm',(v,a,i)=>{
    const t=bands[i][0]
    const r=1+.016*Math.sin(a*7+t*11)+.012*Math.sin(a*3-t*37)
    v.point.x=x+(v.point.x-x)*r
    v.point.y*=r
    v.point.z+=Math.sin(a*3-t*16)*3*m.scale
    const inward=Math.max(0,-Math.cos(a)*side)
    if(t>.74){
      const blend=smooth(t,.74,1.05)*(.45+.5*inward)
      v.skin=[n+'UpperArm',n+'ShoulderFold',blend]
    }else if(t>.22)v.skin=p.rig==='field'?[n+'UpperArm',n+'ArmRoll',.4]:n+'UpperArm'
    else if(t>0)v.skin=[n+'ElbowFold',n+'UpperArm',smooth(t,.005,.23)]
    else if(t>-.22)v.skin=[n+'ElbowFold',n+'LowerArm',smooth(-t,0,.22)]
    else if(t>-.90)v.skin=p.rig==='field'?[n+'LowerArm',n+'WristRoll',smooth(-t,.3,.85)*.6]:n+'LowerArm'
    else v.skin=[n+'LowerArm',n+'Cuff',smooth(-t,.90,1)]
    v.strength=.92+.08*Math.sin(5*a+11*t)
    if(t>.72&&t<1.10&&Math.cos(a)*side>.6)v.color=trim
    if(Math.cos(a)*side<-.95||t<-.88)v.color=carbon
    if(t>-.64&&t<-.48||t>=.49&&t<.64) v.color=strip
    if(t>-.2&&t<.17&&Math.sin(a)<-.3)v.color=carbon
  })
  hide.loft([
    [z-l-10,39*w,38*w,x],[z-l+6,44*w,44*w,x],
    [z-l+.11*l,44*w,46*w,x],[z-l+.15*l,46*w,49*w,x],
  ],18,carbon,n+'Cuff',(v,_a,j)=>{if(j>1)v.skin=n+'LowerArm'})
}

function hand(kit:Kit,rig:Rig,p:Person,m:Measures,side:Side) {
  const n=sideName(side),w=m.hand
  const o=rig.rest[n+'Hand'].point
  const palm=n+'Hand'
  const layer=p.gloves?kit.leather:kit.skin
  const color=p.gloves?'#a56b36':p.skin, dark=p.gloves?carbon:shade(p.skin,.84)
  const shell:Row[]=[
    [-102,6,16],[-92,14,34],[-83,20,45],[-66,23,48],[-49,24,46],
    [-34,23,43],[-18,23,38],[0,26,34],[17,28,33],[33,27,32],
  ]
  layer.loft(shell,20,color,palm,(v,a,i)=>{
    v.point.multiplyScalar(w).add(o)
    if(i>=6)v.skin=[palm,n+'Cuff',smooth(i,6,9)]
    if(Math.cos(a)*side<-.25)v.color=dark
  })
  if(p.gloves){
    kit.leather.box([o.x+side*22*w,o.y,o.z-56*w],[8*w,63*w,49*w],carbon,palm,4)
    for(let i=0;i<3;i++)
      kit.leather.box([o.x+side*26*w,o.y,o.z-(46+i*10)*w],[4*w,(39-i*4)*w,4*w],
        trim,palm,1)
    kit.tape.box([o.x+side*26*w,o.y,o.z-25*w],[4*w,46*w,8*w],signal,palm)
  }
  for(const [i,digit] of digits.entries()) {
    const radius=(i===3?9.5:i===4?13:10.8)*w*(p.gloves?1:.86)
    for(let j=0;j<3;j++){
      const id=n+digit+(j+1),bind=rig.rest[id]
      const prev=j===0?palm:n+digit+j
      const length=fingerLengths[i][j]*w
      const r=radius*(1-j*.07)
      const rows:Row[]=[
        [-length-r*.48,0,0],[-length-r*.4,r*.61,r*.61],[-length,r*.93,r*.93],
        [-length*.74,r,r],[-length*.32,r,r],[0,r*.98,r*.98],[r*.3,r*.73,r*.73],[r*.5,0,0],
      ]
      layer.loft(rows,9,color,id,(v,a,k)=>{
        v.point.applyQuaternion(bind.turn).add(bind.point)
        if(k>=4)v.skin=[id,prev,smooth(k,4,7)*.53]
        if((j===2&&k<4)||Math.cos(a)*side<-.4)v.color=dark
        if(k<3&&j<2)v.skin=[id,n+digit+(j+2),.5*(1-smooth(k,0,3))]
      })
    }
  }
}

function leg(kit:Kit,p:Person,m:Measures,side:Side){
  const n=sideName(side),w=m.width*p.fit,s=m.scale,x=side*m.pelvis
  const knee=m.hip-m.thigh
  const rows:Row[]=[
    [-.84,53,55],[-.8,61,62],[-.77,66,65],[-.74,63,67],[-.68,65,68],[-.60,66,67],
    [-.56,64,69],[-.5,65,69],[-.45,72,74],[-.42,71,77],[-.38,74,78],[-.30,72,74],
    [-.24,71,69],[-.18,73,71],[-.12,71,74],[-.04,72,76],[.02,76,76],[.07,72,77],
    [.115,74,78],[.16,70,76],[.24,77,85],[.34,80,92],[.42,82,94],
    [.6,89,102],[.75,92,114],[.89,92,120],[.98,92,120],[1.055,85,110],[1.11,47,63],
  ]
  const shell=rows.map(([t,a,b])=>[knee+(t>0?m.thigh:m.shin)*t,a*w,b*w,x,
    t<-.25?-8*s:t>.6?-4*s:0,.89] as Row)
  kit.fabric.loft(shell,20,shade(p.suit,.83),n+'UpperLeg',(v,a,j)=>{
    const t=rows[j][0]
    const ripple=1+.012*Math.sin(5*a+t*15)+.008*Math.sin(8*a-23*t)
    v.point.x=x+(v.point.x-x)*ripple
    v.point.y*=ripple
    v.point.z+=s*Math.sin(2*a+t*17)*3.8
    if(t<0)v.skin=[n+'KneeFold',n+'LowerLeg',smooth(-t,.01,.23)]
    else if(t<.24)v.skin=[n+'KneeFold',n+'UpperLeg',smooth(t,.01,.23)]
    else if(t>.69)v.skin=[n+'UpperLeg','Hips',smooth(t,.69,1.12)]
    if(t>.17&&Math.cos(a)*side>.943)v.color=trim
    if(t>-.24&&t<.23&&Math.sin(a)>.28)v.color=carbon
    if(t>-.75&&t<-.55||t<-.77)v.color=trim
    if(t>=-.68&&t<=-.56)v.color=strip
    if(t>-.15&&t<.14&&Math.sin(a)>.66)v.color=trim
    v.strength=.91+.08*Math.cos(5*a+21*t)
  })
  const cargo=n+'UpperLeg'
  const mid={x:x+side*79*w,z:knee+m.thigh*.57}
  kit.fabric.box([mid.x,6*s,mid.z],[34*w,138*w,157*s],shade(p.suit,.75),cargo,11)
  kit.fabric.box([mid.x+side*15*w,6*s,mid.z+57*s],[17*w,141*w,39*s],trim,cargo,5)
  kit.tape.box([mid.x+side*23*w,6*s,mid.z+54*s],[5*w,46*w,13*s],strip,cargo,1)
}

function boot(kit:Kit,p:Person,m:Measures,side:Side){
  const n=sideName(side),s=m.scale,x=side*m.pelvis,id=n+'Foot'
  const sole:Row[]=[
    [0,54,126,0,51,.55],[4,58,132,0,51,.52],[11,61,134,0,52,.51],
    [25,61,134,0,53,.54],[31,60,133,0,53,.54],[34,58,130,0,52,.6],
  ]
  const upper:Row[]=[
    [30,57,131,0,52,.56],[41,59,131,0,52,.57],[56,56,126,0,49,.62],
    [68,55,116,0,40,.63],[76,54,106,0,35,.68],[83,53,78,0,10,.78],
    [91,53,66],[108,55,65],[113,56,65],[135,55,61],[154,53,57],
    [171,58,57],[186,57,57],[194,50,54],
  ]
  kit.leather.loft(sole,24,carbon,id,(v,_a,j)=>{
    v.point.multiplyScalar(s)
    v.point.x+=x
    if(j===4)v.color=trim
  })
  kit.leather.loft(upper,24,p.boots?leather:trim,id,(v,a,j)=>{
    if(!p.boots&&v.point.z>108)v.point.z=108+.5*(v.point.z-108)
    v.point.multiplyScalar(s)
    v.point.x+=x
    if(j>=6)v.skin=[id,n+'LowerLeg',smooth(j,6,11)]
    if((j<=4&&Math.sin(a)>.63)||j>=10||Math.sin(a)<-.6)v.color=carbon
    if(Math.sin(a)>.80&&j>=5&&j<11)v.color=trim
  })
  for(let i=0;i<4;i++){
    const z=(96+i*12)*s, y=(69-2*i)*s
    for(const q of [-1,1]){
      const weight:Skin=[id,n+'LowerLeg',smooth(i,0,4)]
      const a:Point=[x+q*29*s,y-9*s,z],b:Point=[x-q*29*s,y-9*s,z+9*s]
      kit.hard.rod(a,[a[0],y-4*s,z],4*s,'#989486',weight,7)
      kit.leather.tube([a,[x,y+1,z+4*s],b],2*s,'#b38b55',weight,5)
    }
  }
  kit.leather.box([x,47*s,4*s],[100*s,244*s,8*s],carbon,id,4)
}

export function apparel(rig:Rig,p:Person,m:Measures) {
  const kit=layers(rig)
  jacket(kit,p,m)
  for(const s of directions){
    sleeve(kit,p,m,s)
    hand(kit,rig,p,m,s)
    leg(kit,p,m,s)
    boot(kit,p,m,s)
  }
  rig.dress(p.jacket?'Storm jacket and coveralls':'Utility coveralls',kit.fabric,{roughness:.79})
  rig.dress('Work leather and reinforcements',kit.leather,{roughness:.63})
  rig.dress('Closures and hardware',kit.hard,{metalness:.63,roughness:.44})
  rig.dress('Safety markings',kit.tape,{metalness:.11,roughness:.36})
  rig.dress('Hands',kit.skin,{roughness:.61})
}
