import type { Camera, SceneDocument } from '../core'
import type { Hit, Stream } from './events'
import type { Instrument, Measures } from './materials'
import type { AudioResult, Bank } from './mix'

export interface Summary {
  duration: number
  hits: Hit[]
  activity: Map<string, Uint8Array>
  warnings: string[]
  dropped: number
  voices: Instrument[]
  streams: (Omit<Stream, 'points'> & { peakSpeed: number; peakSlip: number; peakLoad: number })[]
}
export type Request =
  | {
      mode: 'events' | 'render'
      doc: SceneDocument
      measures: Measures
      clips: Bank
      audition?: string
      view?: Camera
      cache?: boolean
      explode?: number
      rate: number
      until: number
      start: number
      duration: number
    }
  | { mode: 'remix'; view?: Camera }
export type Reply = { error: string } | { progress: number } | Response
export type Response = { pcm?: AudioResult; info?: Summary; ms: number }
export interface RenderOptions {
  signal: AbortSignal
  rate: 48000 | 44100
  start?: number
  duration?: number
  progress?: (fraction: number) => void
  audition?: string
}
