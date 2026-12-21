import type { Geometry } from './schema'

export interface GeometryDiagnostics {
  min: [number, number, number]
  max: [number, number, number]
  size: [number, number, number]
  parts: number
  components: number
  vertices: number
  triangles: number
  volume: number
  watertight: boolean
  nonManifoldEdges: number
  nonManifoldVertices: number
  boundaryEdges: number
  degenerateFaces: number
  warnings: string[]
  elapsedMs: number
  execution?: { queueMs: number; totalMs: number; deadlineMs: number; worker: number }
  /** Named Sculta definitions needed to package raw scripts for re-export. */
  sourceNames?: string[]
  lastPart?: string | null
}

export interface GeometryResult {
  source: string
  glb: ArrayBuffer
  diagnostics: GeometryDiagnostics
}

export type GeometryRequest = { id: number; geometry: Geometry }
export type GeometryPhase = 'initializing' | 'evaluating' | 'serializing' | 'transferring'
export type GeometryResponse =
  | { id: number; ok: true; result: GeometryResult }
  | { id: number; ok: false; error: string; fatal: boolean }
  | { id: number; phase: GeometryPhase }
