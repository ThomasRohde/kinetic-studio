import * as T from 'three'
import { color, clamp, hash, mix, smooth, vec, type Ring } from './mesh'
import { Coat, type Rig } from './skeleton'
import { feet } from './paths'

function crown(s:Coat,side:number,elk:boolean) {
  const scale=elk?1.19:1
  const root=vec(64*side,835,1691)
  const tint=color(elk?0xb49b7b:0xc2a177)
  const n=s.detail===0?4:s.detail===1?6:9
  const branch=(rows:number[][])=>{
    const path:Ring[]=rows.map(([x,y,z,r],i)=>({
      p:root.clone().add(vec(side*x*scale,y*scale,z*scale)),radius:r*scale,
      tint:tint.clone().multiplyScalar(i/(rows.length-1)*.64+.49),weight:s.rig.weight('skull'),
    }))
    s.sweep(path,n,(i,j,_p,c)=>{c.multiplyScalar(.81+.32*hash(1275,i,j))})
  }
  branch([[0,0,-12,28],[19,-24,87,20],[88,-83,175,18],[207,-176,269,17],
    [279,-303,391,13],[285,-361,464,8],[255,-399,522,0]])
  branch([[18,-20,72,16],[44,56,136,11],[65,135,200,7],[78,155,255,0]])
  branch([[111,-105,191,15],[134,-70,270,11],[138,4,345,6],[129,21,393,0]])
  branch([[211,-188,277,14],[253,-156,343,10],[254,-126,421,5],[239,-114,449,0]])
  branch([[270,-294,379,11],[325,-267,426,8],[330,-241,496,0]])
  if(s.detail>0)branch([[285,-360,450,7],[328,-345,502,4],[349,-341,545,0]])
  if(elk) {
    branch([[68,-67,164,13],[31,-59,220,10],[17,-3,290,0]])
    branch([[286,-329,419,11],[356,-391,460,7],[416,-397,490,0]])
    branch([[267,-380,492,9],[270,-420,561,6],[263,-477,620,0]])
  }
}

export function deerGeometry(rig:Rig,detail:number,elk:boolean,antlers:boolean) {
  const s=new Coat(rig,detail)
  const n=[8,13,22][detail]
  const legs=[6,8,12][detail]
  const pelt=color(elk?0x9e7954:antlers?0x955934:0xb77a58)
  const flank=color(elk?0xb79770:0xbf8352)
  const dark=color(elk?0x3e2d25:0x5b3424)
  const light=color(0xe4c49c)
  const white=color(0xeddcc4)
  const black=color(0x241914)
  const dew=color(0x61463a)
  const collar=elk?dark:pelt.clone().lerp(dark,.38)
  const chest=elk?44:0

  // From haunches to brisket. The underside is tucked near the loin, and
  // the shoulders broaden into the base of the ruff.
  s.form('spine',pelt,[
    [0,-719,955,0],[0,-675,957,132,1.22],[0,-574,970,212,1.1],
    [0,-457,967,235,1.04],[0,-274,967,205,1.02],[0,-87,938,202,1.16],
    [0,135,916,231,1.13],[0,286,930,234,1.19],
    [0,419,951+chest,227,1.19],[0,512,957,194,1.15],
    [0,587,958,134,1.11],[0,611,963,0],
  ],n,(i,j,p,c)=>{
    const side=smooth(900,1060,p.z)
    c.lerp(flank,.62*(1-side))
    c.lerp(light,.81*smooth(820,680,p.z))
    c.lerp(dark,.59*smooth(1080,1210,p.z))
    c.lerp(collar,smooth(203,525,p.y))
    c.lerp(white,smooth(-552,-674,p.y)*smooth(1135,1070,p.z))
    c.multiplyScalar(.88+.21*hash(79,i,j))
  })

  // Coarse hairs drop from the mane over the sternum. Interpolate the first
  // neck rings against the trunk so a grazing bow keeps the shoulders closed.
  s.form('neck',collar,[
    [0,324,900,156,1.33,rig.weight('spine')],[0,435,993,211,1.10,rig.weight('neck','spine',.54)],
    [0,496,1110,184,1.15,rig.weight('neck','spine',.16)],
    [0,567,1225,153,1.15],[0,657,1375,119,1.14],
    [0,752,1520,92,1.11,rig.weight('neck','skull',.12)],[0,817,1593,80,1.13,rig.weight('neck','skull',.5)],
  ],n,(i,j,p,c)=>{
    if(p.y-427>(p.z-996)*.63)c.lerp(light,smooth(1190,1510,p.z)*.62)
    else c.lerp(dark,smooth(1400,1500,p.z)*.33)
    c.multiplyScalar(.74+.43*hash(823,i,j))
  })
  if(detail>0&&antlers) {
    for(let i=0;i<32;i++) {
      const t=hash(826,i,5),x=115*(hash(826,i,4)-.5)
      const p=vec(x,mix(590,760,t),mix(965,1320,t))
      const q=p.clone().add(vec(x*.26,25,-124+45*hash(826,i,6)))
      s.blade(p,q,vec(27,0,0),vec(0,7,0),collar.clone().multiplyScalar(.69+.54*t),0,rig.weight('neck'))
    }
  }

  s.form('tail',white,[[0,-578,1042,31],[0,-689,1027,61,.68],[0,-750,976,48,.66],
    [0,-764,912,21,.78],[0,-762,875,0]],legs,(_i,_j,p,c)=>{if(p.z>1011)c.lerp(pelt,.71)})
  // A sculpted wedge skull, cheek, jaw and muzzle. The jaw moves as its own
  // hinge so a grazing bite survives an independent animation bake.
  s.form('skull',pelt,[
    [0,720,1610,0],[0,769,1616,83,1.04],[0,843,1614,105,1.08],
    [0,925,1599,100,1.12],[0,992,1576,82,1.24],[0,1057,1547,61,1.12],
    [0,1124,1523,52,.97],[0,1153,1511,40,.76],[0,1164,1508,0],
  ],n,(i,j,p,c)=>{
    c.lerp(dark,smooth(1055,1150,p.y)+smooth(1620,1700,p.z)*.45)
    c.lerp(light,.92*smooth(1575,1490,p.z))
    c.multiplyScalar(.87+.22*hash(813,i,j))
  })
  s.form('jaw',light,[[0,876,1545,62,.64],[0,987,1494,63,.56],[0,1081,1471,47,.57],
    [0,1146,1474,34,.5],[0,1150,1481,0]],legs)
  s.oval('skull',black,[0,1148,1514],[54,29,39],n)
  for(const side of [-1,1]) {
    const eye=side<0?'eye.left':'eye.right'
    const ear=side<0?'ear.left':'ear.right'
    s.oval('skull',light,[side*90,945,1603],[13,33,23],legs)
    s.oval(eye,color(0x211711),[side*99,947,1610],[13,23,17],legs)
    s.oval(eye,color(0xc5c8c0),[side*111,953,1616],[1.8,4,3],5)
    s.oval('skull',color(0x100d0b),[side*32,1170,1522],[9,4,6],5)
    s.form(ear,pelt,[[side*55,834,1641,23],[side*114,794,1699,42,.66],
      [side*177,741,1746,51,.55],[side*215,708,1783,31,.51],[side*240,689,1810,0]],
      legs,(_i,_j,p,c)=>{
        c.lerp(dark,smooth(1730,1780,p.z))
        if(p.y>834-(p.z-1641)*.91)c.lerp(light,.77)
      },vec(0,0,1))
    if(antlers)crown(s,side,elk)
  }

  for(const [i,id] of feet.entries()) {
    const front=i<2, x=i%2===0?-137:137,side=Math.sign(x)
    const upper=id+'.upper',lower=id+'.lower',cannon=id+'.cannon',hoof=id+'.hoof'
    const a=rig.at(upper),b=rig.at(lower),c=rig.at(cannon),d=rig.at(hoof)
    const w=(name:string,other:string,f:number)=>rig.weight(name,other,f)
    const r=front?106:124
    // Continuous section stack and two influences at the knee, hock and
    // fetlock avoid gaps in profile when the leg folds in swing.
    s.form(upper,pelt,[
      [x*.66,a.y-(front?9:30),1151,0,1,rig.weight('spine')],
      [x*.74,a.y,1084,r*.92,1.36,w('spine',upper,.21)],
      [x*.84,a.y,a.z-19,r,1.42,w(upper,'spine',.49)],
      [x*.95,mix(a.y,b.y,.51),mix(a.z,b.z,.51),r*.93,1.41,w(upper,'spine',.18)],
      [x,mix(a.y,b.y,.89),mix(a.z,b.z,.89),r*.78,1.26],
      [x,b.y,b.z,front?77:85,1.20,w(upper,lower,.51)],
      [x,mix(b.y,c.y,.18),mix(b.z,c.z,.18),front?65:74,1.17,w(lower,upper,.12)],
      [x,mix(b.y,c.y,.38),mix(b.z,c.z,.38),front?49:56,1.24,rig.weight(lower)],
      [x,mix(b.y,c.y,.72),mix(b.z,c.z,.72),31,1.15,rig.weight(lower)],
      [x,mix(b.y,c.y,.93),mix(b.z,c.z,.93),32,1.24,w(lower,cannon,.13)],
      [x,c.y,c.z,34,1.35,w(lower,cannon,.51)],
      [x,mix(c.y,d.y,.09),mix(c.z,d.z,.09),33,1.22,w(cannon,lower,.13)],
      [x,mix(c.y,d.y,.27),mix(c.z,d.z,.27),23,1.16,rig.weight(cannon)],
      [x,mix(c.y,d.y,.72),mix(c.z,d.z,.72),17,1.21,rig.weight(cannon)],
      [x,mix(c.y,d.y,.94),mix(c.z,d.z,.94),23,1.18,w(cannon,hoof,.14)],
      [x,d.y,d.z,26,1.39,w(cannon,hoof,.4)],
      [x,d.y+18,57,24,1.15,rig.weight(hoof)],
      [x,d.y+29,41,20,1.12,rig.weight(hoof)],
    ],legs,(j,_k,p,tint)=>{
      tint.lerp(dark,.73*smooth(805,112,p.z))
      if(front)tint.lerp(collar,.53*smooth(661,960,p.z))
      else tint.lerp(flank,.38*smooth(712,965,p.z))
      tint.lerp(light,.33*smooth(129,69,p.z))
      tint.lerp(light,.21*smooth(0,-95,side*(p.x-x)))
      if(j===0)tint.lerp(flank,.4)
    })
    for(const dir of [-1,1]) {
      const y=d.y
      s.form(hoof,black,[[x+dir*11,y+17,62,14,1.6],[x+dir*15,y+27,39,19,1.9],
        [x+dir*16,y+39,8,18,2.52],[x+dir*15,y+39,1,16,2.41],[x+dir*15,y+39,0,0]],legs)
      if(detail>0)s.oval(hoof,dew,[x+dir*14,y-14,59],[7,10,14],5)
    }
  }
  const g=s.finish('skin')
  g.name=(elk?'Elk':'Red deer')+(antlers?' • stag':' • hind')+' • L'+detail
  return g
}
