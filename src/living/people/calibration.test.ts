import { test,expect } from 'vitest'
import { Matrix4 } from 'three'
import { evaluate } from './pose'
import { operatorPerson, operatorMechanism, stationPeople, stationMechanism, type Person } from './schema'
test('inspect contacts',()=>{
  const results=[]
  for(const [p,mech] of [
    [operatorPerson, operatorMechanism],
    [{...operatorPerson,height:1660}, {...operatorMechanism,valveOffset:80}],
    [{...operatorPerson,height:1660,stance:115}, {...operatorMechanism,valveOffset:80}],
    ...stationPeople.map(p=>[p,stationMechanism] as const),
  ] as const){
    const map: Record<string,number[]>={}
    const context={mechanism:mech, matrix:new Matrix4()}
    for(let i=0;i<=(p.action==='operator'?32:42)*60;i++){
      const state=evaluate(p,i/60,context)
      for(const c of state.contacts) {
        if(!c.active) continue
        const n=c.joint+' '+c.target
        const record=map[n]??=[0,0,180,0,0,0]
        record[2]=Math.min(record[2],c.flexion)
        record[3]=Math.max(record[3],c.flexion)
        record[4]=Math.max(record[4],c.angle)
        if(c.gap>record[0]){
          record[0]=c.gap
          record[1]=i/60
        }
        if(c.gap>5&&!record[5]) record[5]=i/60
      }
    }
    const pn=p.action+' '+p.height+' '+p.stance
    for(const [n,[gap,at,min,max,angle,first]] of Object.entries(map)) results.push({pn,n,gap:gap.toFixed(3),at:at.toFixed(3),min:min.toFixed(1),max:max.toFixed(1),angle:angle.toFixed(3),first:first.toFixed(3)})
  }
  console.table(results)
  expect(results.length).toBeGreaterThan(0)
},30000)
