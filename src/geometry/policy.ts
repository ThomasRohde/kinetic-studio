import { GeometryFailure, type GeometryIssue } from './protocol'

export const scalarLiteral = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/

/** One pass over quoted labels and # comments. Keep the same number of
 * UTF-16 code units, even inside multi-line labels, for all subsequent
 * diagnostics. In Sculta // means floor division and a backslash is an
 * ordinary label character, including immediately before the final quote. */
export function sourceStatements(source: string): string {
  return source.replace(/"[^"]*"|'[^']*'|#[^\n]*/g, (token) => {
    if (token[0] === '#') return ' '.repeat(token.length)
    if (token === '"mm"' || token === "'mm'") return '"mm"'
    return '"' + token.slice(1, -1).replace(/[^\r\n]/g, ' ') + '"'
  })
}

export interface Statement {
  offset: number
  end: number
  line: number
  code: string
}

/** Positions, statements and masks live only for one inspection. Never
 * share symbol tables, counters or scratch arrays between worker jobs. */
export class SourceMap {
  readonly active: string
  readonly lines = [0]
  readonly statements: Statement[] = []
  readonly issues: GeometryIssue[] = []
  constructor(readonly raw: string) {
    const active = (this.active = sourceStatements(raw))
    let start = -1,
      end = 0,
      depth = 0,
      line = 1,
      highWater = 0
    const finish = () => {
      if (start < 0) return
      const previous = this.statements.at(-1)
      if (active[start] === '|' && previous) {
        previous.end = end
      } else {
        this.statements.push({ offset: start, end, line, code: '' })
      }
      start = -1
    }
    for (let i = 0; i < active.length; i++) {
      const c = active[i]
      if (c === '\n') this.lines.push(i + 1)
      if (depth === 0 && (c === '\n' || c === ';')) {
        finish()
        continue
      }
      if (/\s/.test(c)) continue
      if (start < 0) {
        start = i
        line = this.lines.length
      }
      end = i + 1
      if (c === '(' || c === '[' || c === '{') highWater = Math.max(highWater, ++depth)
      if (c === ')' || c === ']' || c === '}') depth = Math.max(0, depth - 1)
    }
    finish()
    for (const s of this.statements) s.code = active.slice(s.offset, s.end)
    if (highWater > 128)
      this.report(
        0,
        'source-depth',
        'Source exceeds 128 nested groups.',
        'Break nested operations into named bindings.',
      )
    if (this.statements.length > 4096)
      this.report(
        this.statements[4096].offset,
        'source-size',
        'Source exceeds 4,096 statements.',
        'Split the component into separate geometry nodes.',
      )
    this.checkCalls()
  }

  private checkCalls() {
    const file = /\b(?:load|import|load_scene|load_solid|read_glb_parts)\s*\(/i.exec(this.active)
    if (file)
      this.report(
        file.index,
        'external-file',
        'File loading is unavailable.',
        'Use self-contained Sculta-Pipe geometry.',
      )
    const unit = /\bunits?\s*\((?!\s*"mm"\s*\))/i.exec(this.active)
    if (unit) this.report(unit.index, 'units', 'Use millimetres.', 'Remove units() or use units("mm").')
    const count = /\b(?:pattern_linear|pattern_radial|array|radial)\s*\(\s*\d{6}/i.exec(this.active)
    if (count)
      this.report(
        count.index,
        'pattern-limit',
        'Excessive pattern expansion.',
        'Reduce the number of copies or samples in this source.',
      )
    for (const range of this.active.matchAll(/\brange\s*\(([-+.,\seE\d]+)\)/g)) {
      const args = range[1]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map(Number)
      const [start, end, step = 1] = args.length === 1 ? [0, args[0]] : args
      if (step !== 0 && Math.ceil((end - start) / step) > 512) {
        this.report(
          range.index,
          'pattern-limit',
          'Sculta range exceeds 512 samples.',
          'Reduce the count or increase the step.',
        )
        break
      }
    }
  }

  location(offset: number) {
    let a = 0,
      b = this.lines.length
    while (a + 1 < b) {
      const m = (a + b) >>> 1
      if (this.lines[m] <= offset) a = m
      else b = m
    }
    return { line: a + 1, column: offset - this.lines[a] + 1, offset }
  }

  report(
    offset: number,
    code: string,
    message: string,
    repair: string,
    severity: GeometryIssue['severity'] = 'error',
    end?: number,
  ) {
    const issue: GeometryIssue = {
      ...this.location(offset),
      end:
        end ??
        Math.min(this.raw.length, offset + (/^[\w.]+/.exec(this.active.slice(offset))?.[0].length ?? 1)),
      code,
      severity,
      message: message.slice(0, 500),
      repair: repair.slice(0, 500),
    }
    if (this.issues.length < 32) this.issues.push(issue)
    else if (severity !== 'info') {
      const i = this.issues.findLastIndex(
        (row) => row.severity === 'info' || (severity === 'error' && row.severity === 'warning'),
      )
      if (i !== -1) this.issues[i] = issue
    }
    return issue
  }

  assertValid() {
    const error = this.issues.find((i) => i.severity === 'error')
    if (error)
      throw new GeometryFailure(
        'Line ' + error.line + ', column ' + error.column + '. ' + error.message + ' ' + error.repair,
        this.issues,
      )
  }
}

export function checkSource(source: string) {
  const map = new SourceMap(source)
  map.assertValid()
  return map.active
}
