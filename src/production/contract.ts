import type { Product } from './jobs'
export const actions = [
  'estimate',
  'start',
  'list',
  'status',
  'result',
  'save',
  'read',
  'inspect',
  'review',
  'cancel',
  'resume',
  'release',
] as const
export type ProductionRequest = {
  action: (typeof actions)[number]
  jobId?: string
  name?: string
  format?: Product
  options?: unknown
  offset?: number
  limit?: number
  byteOffset?: number
  byteLength?: number
  grantKey?: string
  recipient?: string
  resultId?: string
  pinned?: boolean
  level?: 'full' | 'medium' | 'distant' | 'collision'
  section?: 'owners' | 'surfaces' | 'actions' | 'colliders' | 'diagnostics'
  owner?: string
  query?: string
  poses?: { id: string; phase: number }[]
}
