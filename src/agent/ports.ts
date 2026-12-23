import type { SceneStore } from '../core'
import type { Geometry } from '../geometry/schema'
import type { GeometryDiagnostics } from '../geometry/protocol'

export const exportFormats = ['project', 'glb', 'animated', 'png', 'video', 'wav', 'cues', 'sculta'] as const
export type ExportFormat = (typeof exportFormats)[number]
export interface TimelineState {
  time: number
  playing: boolean
  speed: number
  explode?: number
}
export interface AgentActivity {
  id: string
  tool: string
  label: string
  status: 'running' | 'success' | 'error'
  message?: string
  objects?: string[]
  elapsedMs?: number
}
export interface AgentStatus {
  status: 'unsupported' | 'registering' | 'ready' | 'off' | 'error'
  count: number
  message?: string
}

/** All interaction goes through the editor's typed services. No global command bus. */
export interface AgentPorts {
  store: SceneStore
  workshop?: import('../surface/author').Workshop
  simulation?: import('../simulation').Simulation
  sound?: import('../sound/desk').SoundDesk
  preview?(): import('../core').SceneDocument
  timeline?(): TimelineState
  control?(change: Partial<TimelineState>): void
  frame?(ids: string[]): void
  viewState?(): import('../render/shots').ViewState
  capture?(
    plan: import('../render/shots').ShotPlan,
    signal: AbortSignal,
  ): Promise<string | { url: string; renderer: string }>
  prepareExport?(format: ExportFormat, signal: AbortSignal): void | Promise<void>
  spatial?: import('../spatial/client').SpatialInspector['inspect']
  session?: {
    status(): Record<string, unknown> & { active: boolean }
    next(name: string, signal: AbortSignal): Promise<Record<string, unknown>>
    stop(reason: string): void
  }
  production?: import('../production/service').Production['request']
  diagnostic?(id: string): GeometryDiagnostics | null | undefined
  evaluateGeometry?(geometry: Geometry, signal: AbortSignal, budgetMs?: number): Promise<GeometryDiagnostics>
  activity?(event: AgentActivity): void
  status?(state: AgentStatus): void
}
export type Result = Record<string, unknown>
export interface Tool {
  name: string
  description: string
  inputSchema: object
  annotations: { readOnlyHint: boolean; untrustedContentHint: boolean }
  execute(input: unknown, options?: { signal?: AbortSignal }): Promise<Result>
}
export interface AgentBridge {
  setEnabled(enabled: boolean): void
  dispose(): void
}
