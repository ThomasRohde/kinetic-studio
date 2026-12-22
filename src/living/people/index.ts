import { fabric } from './fabric'
import type { Weather } from './particles'
import { apparel } from './apparel'
import { face } from './face'
import { child, frame, measure, rot, vec } from './math'
import { evaluate, inspectPose } from './pose'
import { buildRig, type ExtraJoint } from './rig'
import { personSchema, type PersonInput } from './schema'
import type { MechanismLink } from './targets'

export * from './schema'
export { makeMechanism } from './machine'
export type { MechanismLink }
export type { Weather }
export { bakeFabric, fabricStatus } from './fabric'

export function makePerson(options:PersonInput={}) {
  const person=personSchema.parse(options)
  const m=measure(person)
  const cloth=fabric(person)
  const extras:ExtraJoint[]=[...cloth.extras]
  const holster=vec(171*m.width*person.fit,-99*m.width*person.fit,(m.shoulder-m.hip)*.16)
  if(person.tool)extras.push({name:'Spanner',parent:'Hips',rest:frame(holster.clone().add(vec(0,0,m.hip)))})
  const rig=buildRig(person,m,extras)
  apparel(rig,person,m)
  face(rig,person,m)
  cloth.dress(rig)
  const root=rig.root
  const inspect=(seconds:number,link?:MechanismLink)=>inspectPose(person,seconds,link)
  function seek(seconds:number,wind=0,link?:MechanismLink,weather?:Weather){
    const state=evaluate(person,seconds,link,m)
    if(person.tool){
      const sway=person.variation?Math.sin(state.phase*3.1)*.84+Math.sin(state.phase*5.7)*.32:0
      state.frames.Spanner=child(state.frames.Hips,holster,rot(sway*3,sway*2))
    }
    cloth.drive(state.frames,seconds,wind,link,weather)
    rig.pose(state)
  }
  seek(0)
  return {root,seek,inspect,simulation:{reset:cloth.reset,status:cloth.status}}
}
