import { measure } from './math'
import type { Person } from './schema'

/** Geometric envelope at the bind pose, in millimetres. This is a fit
 * preview, not a triangle collision test. Use contact review for motion. */
export function fitReview(p: Person) {
  const m = measure(p)
  const w = m.width * p.fit
  const shoulderShell = (193 * w * p.shoulders) / p.build ** 0.52
  const shoulderOverlap = shoulderShell + 76 * w - m.acromion
  const wristMargin = 39 * w - 26 * m.hand
  const hemOverlap = (p.boots ? 194 : 151) * m.scale - (m.ankle + (p.boots ? 0.16 : 0.09) * m.shin)
  const kneeSpace = 2 * (m.pelvis - 76 * w)
  const warnings: string[] = []
  if (shoulderOverlap < 30)
    warnings.push('Little sleeve coverage at the shoulder. Increase Fit or reduce shoulder width.')
  if (wristMargin < 2)
    warnings.push('The cuff is close to the wrist. Increase Fit and inspect the hand in a bend.')
  if (hemOverlap < 22) warnings.push('The shoe meets the trouser hem closely. Check a deep knee bend.')
  if (kneeSpace < 0)
    warnings.push('The knee pads overlap in a narrow stance. Reduce Fit or place the feet farther apart.')
  return {
    coverage: {
      head: p.helmet ? 'Hard hat and ear cups' : 'Hair and ears',
      torso: p.jacket ? 'Storm jacket over coveralls' : 'Utility coveralls',
      hands: p.gloves ? 'Protective gloves' : 'Bare hands',
      feet: p.boots ? 'Work boots' : 'Low work shoes',
      attachment: p.tool ? 'Belt holster and suspended spanner' : 'None',
    },
    shoulderOverlap,
    wristMargin,
    hemOverlap,
    kneeSpace,
    warnings,
  }
}
