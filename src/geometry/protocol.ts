import type { Geometry } from './schema'

/** Positions refer to editable input. Lines/columns are one-based, offsets
 * are zero-based UTF-16 indices, with the same exclusive end as slice(). */
export interface GeometryIssue {
  severity: 'info' | 'warning' | 'error'
  code: string
  line: number
  column: number
  offset: number
  end: number
  message: string
  repair: string
  /** Additional locations of the same kind omitted from the short report. */
  additional?: number
}

export class GeometryFailure extends Error {
  readonly issues: GeometryIssue[]
  constructor(message: string, issues: GeometryIssue[]) {
    super(message)
    this.name = 'GeometryFailure'
    this.issues = issues
  }
}

export function geometryIssues(error: unknown): GeometryIssue[] | undefined {
  return error instanceof GeometryFailure ? error.issues : undefined
}

export interface SourceInspection {
  extended: boolean
  parameters: { name: string; line: number; offset: number; value: number; editable: boolean }[]
  profiles: {
    name: string
    line: number
    offset: number
    points: number
    loops: number
    boundsMm: { min: [number, number]; max: [number, number] }
    minimumEdgeMm: number
    validation: 'outline' | 'path' | 'partial'
  }[]
  parts: { name: string; line: number; offset: number; material: boolean }[]
  issues: GeometryIssue[]
}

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
  issues?: GeometryIssue[]
  parameters?: SourceInspection['parameters']
  profiles?: SourceInspection['profiles']
  namedParts?: SourceInspection['parts']
  regions?: { part: string; materialId?: string; native?: string }[]
  /** Model-space suggestions, never automatic repairs or kernel settings. */
  precision?: {
    unit: 'mm'
    toleranceMm: number
    recommendedBevelMm: number | null
    smallestFeatureMm: number | null
  }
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
  | { id: number; ok: false; error: string; fatal: boolean; issues?: GeometryIssue[] }
  | { id: number; phase: GeometryPhase }
