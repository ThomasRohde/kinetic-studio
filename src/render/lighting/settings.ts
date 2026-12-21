import { z } from 'zod'

// An omitted object is the original studio pipeline. No implicit project
// migration or defaults that would change the serialized lighting document.
const strength = z.number().min(0).max(1)
export const renderingSchema = z.strictObject({
  quality: z.enum(['draft', 'standard', 'high']),
  occlusion: strength.optional(),
  radiusMm: z.number().min(0.00001).max(1e8).optional(),
  contactShadows: strength.optional(),
  toneMapping: z.enum(['aces', 'neutral']).optional(),
  reflection: strength.optional(),
})
export type Rendering = z.infer<typeof renderingSchema>

export const defaults = {
  occlusion: 0.68,
  contactShadows: 0.6,
  reflection: 0.42,
  toneMapping: 'aces',
} as const

export type Quality = Rendering['quality'] | 'original'
export type QualityReport = {
  requested: Quality
  effective: Quality
  shadowSize: number
  fieldWidth: number
  fieldHeight: number
  reasons: string[]
}

export function previewQuality(rendering: Rendering | undefined, level: number): QualityReport {
  const requested = rendering?.quality ?? 'original'
  const effective =
    requested === 'original'
      ? requested
      : level >= 2
        ? 'draft'
        : level === 1 && requested === 'high'
          ? 'standard'
          : requested
  return {
    requested,
    effective,
    shadowSize:
      level >= 3
        ? 256
        : effective === 'original'
          ? [1024, 640, 384][level]
          : effective === 'high'
            ? 2048
            : effective === 'standard'
              ? 1024
              : 512,
    fieldWidth: 0,
    fieldHeight: 0,
    reasons: level >= 3 ? ['Slow playback preview'] : effective === requested ? [] : ['Preview quality cap'],
  }
}

export function planContacts(report: QualityReport, width: number, height: number, maxSize: number) {
  const high = report.effective === 'high'
  if (!(high || report.effective === 'standard') || width < 1 || height < 1) return
  const factor = high ? 1 : 0.5
  const area = high ? 2_100_000 : 600_000
  const scale = Math.min(factor, Math.sqrt(area / (width * height)), maxSize / width, maxSize / height)
  if (scale < factor) report.reasons.push('Contact field resolution cap')
  report.fieldWidth = Math.max(1, Math.floor(width * scale))
  report.fieldHeight = Math.max(1, Math.floor(height * scale))
}
