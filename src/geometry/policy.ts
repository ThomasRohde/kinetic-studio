/** Mask only comments and strings. Quoted labels can contain '#' or look
 * like function calls, and should not be confused with language features. */
export function sourceStatements(source: string): string {
  return source.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|#[^\n]*/g, (token) =>
    token.startsWith('#') ? '' : token === '"mm"' || token === "'mm'" ? '"mm"' : '""',
  )
}

export function checkSource(source: string) {
  const active = sourceStatements(source)
  if (/\b(?:load|import|load_scene|load_solid|read_glb_parts)\s*\(/i.test(active)) {
    throw Error('File loading is unavailable. Use self-contained Sculta-Pipe geometry.')
  }
  if (/\bunits\s*\((?!\s*"mm"\s*\))/i.test(active))
    throw Error('Use millimetres. Remove units() or use units("mm").')
  if (/\b(?:range|pattern_linear|pattern_radial|array|radial)\s*\(\s*\d{6}/i.test(active)) {
    throw Error('Reduce the number of copies or samples in this source.')
  }
  return active
}
