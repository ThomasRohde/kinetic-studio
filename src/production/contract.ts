import type { Product } from './jobs'
export const actions = [
  'estimate',
  'start',
  'list',
  'status',
  'result',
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
}
