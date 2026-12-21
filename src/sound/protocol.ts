import type { Camera, SceneDocument } from '../core'
import type { Hit, Stream } from './events'
import type { Instrument, Measures } from './materials'
import type { AudioResult, Bank } from './mix'
import type { Block } from './resample'

export interface Summary {
  duration: number
  hits: Hit[]
  activity: Map<string, Uint8Array>
  warnings: string[]
  dropped: number
  voices: Instrument[]
  streams: (Omit<Stream, 'points' | 'motion'> & { peakSpeed: number; peakSlip: number; peakLoad: number })[]
}
export type Request =
  | {
      mode: 'events' | 'render' | 'stream' | 'measure'
      doc: SceneDocument
      measures: Measures
      clips: Bank
      audition?: string
      frictionIndex?: number
      view?: Camera
      cache?: boolean
      explode?: number
      rate: number
      until: number
      start: number
      duration: number
    }
  | { mode: 'remix'; view?: Camera }
  | { mode: 'next' }
export type Reply = { error: string } | { progress: number } | Response
export type Measurement = Omit<AudioResult, 'left' | 'right'> & { samples: number }
export type Response = {
  pcm?: AudioResult
  info?: Summary
  block?: Block
  measured?: Measurement
  ms: number
}
export interface RenderOptions {
  signal: AbortSignal
  rate: 48000 | 44100
  start?: number
  duration?: number
  progress?: (fraction: number) => void
  audition?: string
  frictionIndex?: number
  view?: Camera
  /** null pins the project timeline. Omission samples the live override. */
  explode?: number | null
}
