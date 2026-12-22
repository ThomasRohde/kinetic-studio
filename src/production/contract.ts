import type { Product } from './jobs'
export const actions = [
  'estimate',
  'start',
  'list',
  'status',
  'result',
  'read',
  'review',
  'cancel',
  'resume',
  'release',
] as const
export type ProductionRequest = {
  action: (typeof actions)[number]
  jobId?: string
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
}
