import type { Camera, SceneDocument } from '../core'
import type { Hit, Stream } from './events'
import type { Instrument, Measures } from './materials'
import type { AudioResult, Bank, Stem } from './mix'
import type { Recordings } from './tracks'
import type { CueSheet } from './cues'
import type { Block } from './resample'
import type { Review } from './review'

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
      mode: 'events' | 'cues' | 'render' | 'stream' | 'measure' | 'check'
      picture?: boolean
      doc: SceneDocument
      measures: Measures
      clips: Bank
      recordings: Recordings
      stem?: Stem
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
  /** Check a recording that Studio did not mix. */
  | { mode: 'recording'; left: Float32Array; right: Float32Array; rate: number; picture: boolean }
  | { mode: 'next' }
export type Reply = { error: string } | { progress: number } | Response
export type Measurement = Omit<AudioResult, 'left' | 'right'> & { samples: number }
export type Response = {
  pcm?: AudioResult
  info?: Summary
  block?: Block
  measured?: Measurement
  review?: Review
  cues?: CueSheet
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
  stem?: Stem
  /** null pins the project timeline. Omission samples the live override. */
  explode?: number | null
}
