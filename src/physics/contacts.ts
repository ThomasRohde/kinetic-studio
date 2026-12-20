import type { Collider, EventQueue, World } from '@dimforge/rapier3d-compat'
import type { Contact } from './protocol'
import { xyz } from './record'
import { MAX_CONTACTS } from './schema'

/** Distinct collider-pair episodes, including contacts still active at the
 * last tick. Keep counting after the report fills without storing more rows. */
export class ContactLog {
  readonly contacts: Contact[] = []
  count = 0
  private readonly active = new Map<string, Contact>()
  private readonly labels = new Map<number, { id: string; index: number; collider: Collider }>()
  constructor(private readonly duration: number) {}
  add(collider: Collider, id: string, index: number) {
    this.labels.set(collider.handle, { id, index, collider })
  }
  drain(queue: EventQueue, world: World, time: number) {
    queue.drainCollisionEvents((first, second, started) => {
      const key = first < second ? first + '/' + second : second + '/' + first
      if (!started) {
        const event = this.active.get(key)
        if (event) {
          event.end = time
          event.active = false
          this.active.delete(key)
        }
        return
      }
      this.count++
      if (this.contacts.length >= MAX_CONTACTS) return
      const a = this.labels.get(first)!,
        b = this.labels.get(second)!
      const event: Contact = {
        a: a.id,
        b: b.id,
        colliderA: a.index,
        colliderB: b.index,
        start: time,
        end: this.duration,
        active: true,
      }
      world.contactPair(a.collider, b.collider, (manifold, flipped) => {
        if (event.point || !manifold.numSolverContacts()) return
        const point = manifold.solverContactPoint(0)
        if (point) {
          event.point = xyz(point)
          event.normal = xyz(manifold.normal(), flipped ? -1 : 1)
        }
      })
      if (!event.point) {
        // A CCD hit can end before the final narrow-phase manifold is built.
        const near = a.collider.contactCollider(b.collider, 0.5)
        if (near) {
          event.point = xyz(near.point1)
          event.normal = xyz(near.normal1)
        }
      }
      this.contacts.push(event)
      this.active.set(key, event)
    })
  }
}
