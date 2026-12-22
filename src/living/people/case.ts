import type { Poses } from './hierarchy'
import { anchor, child, deg, rot, vec, type Measures } from './math'
import type { Rig } from './rig'
import { Surface } from './surface'

const socket = 'InstrumentCase'
const halfSpan = 179

/** A rigid, right-hand-owned instrument case. Left-hand residuals are
 * measured against the second physical handle. Do not deform a hard prop
 * or move the dominant wrist to conceal an unreachable opposing marker. */
export function casePose(frames: Poses, m: Measures) {
  const right = child(frames.RightHand, anchor(m, 1), rot(-90))
  const center = child(right, vec(-halfSpan))
  const target = child(center, vec(-halfSpan), rot(90))
  const actual = child(frames.LeftHand, anchor(m, -1))
  const gap = actual.point.distanceTo(target.point)
  const angle = actual.turn.angleTo(target.turn) / deg
  return {
    center,
    grip: {
      owner: 'RightGrip',
      opposite: 'LeftGrip',
      gap,
      angle,
      requested: target.point.toArray(),
      achieved: actual.point.toArray(),
      ...(gap > 5 || angle > 5
        ? { remedy: 'For two hands, select Carry or remove a conflicting left arm override.' }
        : {}),
    },
  }
}

export function caseShell(rig: Rig) {
  const shell = new Surface(rig.index)
  const green = '#1a6262',
    coal = '#232e32',
    rubber = '#3d4749',
    metal = '#acb7ac'
  shell.box([0, 0, 0], [246, 197, 173], green, socket, 12)
  shell.box([0, 0, 49], [251, 203, 12], coal, socket, 4)
  shell.box([0, 0, 69], [249, 201, 32], green, socket, 7)
  shell.box([0, 0, 84], [199, 145, 8], rubber, socket, 3)
  shell.box([0, 0, 88], [82, 41, 4], '#d0d0b8', socket, 2)
  for (const s of [-1, 1]) {
    shell.rod([s * halfSpan, 0, -66], [s * halfSpan, 0, 66], 15, coal, socket, 14)
    for (const z of [-65, 65]) {
      shell.rod([s * 118, 0, z], [s * halfSpan, 0, z], 13, metal, socket, 10)
      shell.oval([s * halfSpan, 0, z], [15, 15, 15], rubber, socket, 10, 7)
    }
    for (const h of [-1, 1]) {
      shell.box([s * 102, h * 87, -72], [43, 32, 31], coal, socket, 7)
      shell.box([s * 74, h * 102, 39], [25, 13, 51], coal, socket, 5)
      shell.box([s * 74, h * 110, 43], [18, 6, 24], metal, socket, 2)
    }
    for (let i = 0; i < 5; i++) shell.box([-56 + 28 * i, s * 99, -22], [13, 7, 59], rubber, socket, 3)
  }
  rig.dress('Instrument case', shell, { roughness: 0.55, metalness: 0.18 })
}
