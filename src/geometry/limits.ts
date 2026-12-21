/** Shared preflight and worker budgets. Raw source is separately capped
 * in geometrySchema because its editable length is in UTF-16 code units. */
export const geometryLimits = Object.freeze({
  triangles: 400_000,
  parts: 1024,
  glbBytes: 32 * 1024 * 1024,
  copies: 2048,
  expandedSourceBytes: 768 * 1024,
})
export const sceneMeshLimits = Object.freeze({
  triangles: 6_000_000,
  newGlbBytes: 160 * 1024 * 1024,
  texturePixels: 48 * 1024 * 1024,
  chartBytes: 160 * 1024 * 1024,
})
export const profileLimits = Object.freeze({
  nesting: 32,
  evaluations: 200_000,
  points: 4096,
  totalPoints: 16_384,
  copies: 128,
  declarations: 512,
  expandedBytes: geometryLimits.expandedSourceBytes,
})
