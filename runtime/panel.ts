import { ActorControls } from './actors'
import type { Timing } from './format'

const el = (id: string) => document.getElementById(id)!
const select = (id: string) => el(id) as HTMLSelectElement
const field = (id: string) => el(id) as HTMLInputElement
const group = el('living')
const walk = select('walk'),
  prop = select('prop'),
  drive = select('drive')
const move = field('move'),
  speed = field('wind'),
  manual = field('manual'),
  lever = field('lever'),
  travel = field('travel')
const hold = el('hold') as HTMLButtonElement
const event = el('event')
const blend = field('blend')
export const crossfade = () => !group.hidden && blend.checked

function sync() {
  const engaged = drive.selectedIndex > 0
  el('machine').hidden = !engaged
  el('travelRow').hidden = drive.selectedOptions[0]?.dataset.kind !== 'hoist'
  el('moveRow').hidden = walk.selectedIndex < 1
  speed.disabled = !manual.checked
}
export function attachPanel(c: ActorControls) {
  const name = (id: string) => c.rig.parts.get(id)?.name ?? id
  group.hidden = !(c.wind.meshes || c.actors.length || c.drives.length)
  walk.replaceChildren(new Option('Choose actor', ''), ...c.actors.map((id) => new Option(name(id), id)))
  prop.replaceChildren(
    new Option('No equipment', ''),
    ...c.hands.map((s, i) => new Option(name(s.id) + ' · ' + s.joint, String(i))),
  )
  drive.replaceChildren(
    new Option('Baked motion', ''),
    ...c.drives.map((d, i) => {
      const option = new Option(name(d.id), String(i))
      option.dataset.kind = d.kind
      return option
    }),
  )
  walk.parentElement!.hidden = !c.actors.length
  prop.parentElement!.hidden = !c.hands.length
  drive.parentElement!.hidden = !c.drives.length
  el('windPanel').hidden = !c.wind.meshes
  manual.checked = false
  move.value = '0'
  lever.value = '70'
  travel.value = '50'
  event.textContent = ''
  sync()
}
export function releaseManual() {
  drive.selectedIndex = 0
  sync()
}
export function panelEvents(
  current: () => ActorControls | undefined,
  draw: () => void,
  pause: (id?: string) => void,
) {
  for (const input of [walk, speed, manual, move, lever, travel])
    input.oninput = () => {
      sync()
      draw()
    }
  prop.onchange = () => {
    current()?.equip(prop.selectedIndex - 1)
    draw()
  }
  drive.onchange = () => {
    sync()
    const c = current(),
      index = drive.selectedIndex - 1
    pause(c && index >= 0 ? c.drives[index].id : undefined)
    draw()
  }
  hold.onclick = () => {
    pause()
    releaseManual()
    draw()
  }
}
export function samplePanel(c: ActorControls, t: number, timing?: Timing) {
  if (group.hidden) return
  if (walk.value) c.move(walk.value, Number(move.value))
  const index = drive.selectedIndex - 1
  if (index >= 0)
    el('response').textContent = c.drive(index, Number(lever.value) / 100, Number(travel.value) / 100)
  c.update(t, timing, manual.checked ? Number(speed.value) : undefined)
  const cues = timing?.events
  let at = 0,
    tail = cues?.length ?? 0
  if (cues)
    while (at < tail) {
      const mid = (at + tail) >>> 1
      if (cues[mid][0] <= t) at = mid + 1
      else tail = mid
    }
  const cue = cues?.[at - 1]
  const label = cue && t - cue[0] < 2 ? cue[0].toFixed(2) + ' s · ' + cue[1] + ' · ' + cue[2] : ''
  if (label !== event.textContent) event.textContent = label
}
