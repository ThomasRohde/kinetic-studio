import { SourceMap } from './policy'
import { profileLimits } from './limits'

export interface Expr {
  kind: 'number' | 'name' | 'call' | 'pair' | 'list' | 'unary' | 'binary'
  value: string
  offset: number
  args: Expr[]
}

const signature = 'Use numbers, earlier parameters and the mathematical functions in the profile guide.'
const complexity = 'Split this profile into simpler steps or reduce the number of samples.'

/** This grammar belongs only to param and profile directives. Ordinary
 * Sculta-Pipe statements pass straight to the native interpreter. */
export class ProfileMath {
  readonly numbers = new Map<string, number>()
  private operations = 0

  constructor(readonly source: SourceMap) {}

  fail(offset: number, code: string, message: string, repair = signature): never {
    this.source.report(offset, code, message, repair)
    this.source.assertValid()
    throw Error(message)
  }

  parse(offset: number, end: number): Expr {
    const input = this.source.active
    const token = /\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?|[A-Za-z_]\w*|\/\/|./y
    let index = offset,
      current = '',
      position = offset
    const advance = () => {
      while (index < end && /\s/.test(input[index])) index++
      position = index
      token.lastIndex = index
      current = index >= end ? '' : (token.exec(input)?.[0] ?? '')
      index += current.length
    }
    const take = (s: string) => {
      if (current !== s) return false
      advance()
      return true
    }
    const expected = (what: string): never =>
      this.fail(
        position,
        'profile-syntax',
        'Expected ' + what + ' in this declaration.',
        'Check parentheses, commas and the argument order.',
      )
    const list = (close: string, depth: number) => {
      const args: Expr[] = []
      if (take(close)) return args
      do {
        args.push(read(0, depth + 1))
        if (take(close)) return args
        if (!take(',')) expected('a comma or ' + close)
      } while (!take(close))
      return args
    }
    const read = (precedence: number, depth: number): Expr => {
      if (depth > profileLimits.nesting)
        this.fail(position, 'profile-depth', 'Profile expressions allow 32 nested levels.', complexity)
      const offset = position,
        value = current
      let left: Expr
      if (take('+') || take('-')) left = { kind: 'unary', offset, value, args: [read(3, depth + 1)] }
      else if (take('(')) {
        const args = list(')', depth)
        left = args.length === 1 ? args[0] : { kind: 'pair', offset, value, args }
      } else if (take('[')) left = { kind: 'list', offset, value, args: list(']', depth) }
      else if (/^[.\d]/.test(value) && value !== '.') {
        advance()
        left = { kind: 'number', offset, value, args: [] }
      } else if (/^[A-Za-z_]/.test(value)) {
        advance()
        left = take('(')
          ? { kind: 'call', offset, value, args: list(')', depth) }
          : { kind: 'name', offset, value, args: [] }
      } else return expected('a number, name, or profile helper')
      for (let chain = 0; ; chain++) {
        const op = current,
          at = position
        const power =
          op === '+' || op === '-' ? 1 : op === '*' || op === '/' || op === '//' || op === '%' ? 2 : 0
        if (power <= precedence) break
        if (chain >= 48) this.fail(at, 'profile-budget', 'Arithmetic chains allow 48 levels.', complexity)
        advance()
        left = { kind: 'binary', value: op, offset: at, args: [left, read(power, depth + 1)] }
      }
      return left
    }
    advance()
    const expr = read(0, 0)
    if (current) expected('the end of the expression')
    return expr
  }

  arity(e: Expr, min: number, max = min) {
    if (e.args.length < min || e.args.length > max)
      this.fail(
        e.offset,
        'profile-arguments',
        e.value + ' expects ' + (min === max ? min : min + ' to ' + max) + ' arguments.',
        'Check the signature in the profile guide.',
      )
  }

  number(v: number, offset: number) {
    if (!Number.isFinite(v) || Math.abs(v) > 1e12)
      this.fail(
        offset,
        'profile-number',
        'Expected a finite value between −10¹² and 10¹².',
        'Check divisors, square roots, angles and units.',
      )
    return v === 0 ? 0 : v
  }

  scalar(e: Expr, t?: number, depth = 0): number {
    if (depth > 48 || ++this.operations > profileLimits.evaluations)
      this.fail(
        e.offset,
        'profile-budget',
        'Profile arithmetic exceeded 48 levels or 200,000 evaluation steps.',
        complexity,
      )
    const { value: name, offset } = e
    if (e.kind === 'number') return this.number(Number(name), offset)
    if (e.kind === 'name') {
      if (name === 'pi') return Math.PI
      if (name === 't' && t !== undefined) return t
      const value = this.numbers.get(name)
      if (value === undefined)
        this.fail(
          offset,
          'profile-name',
          'Unknown parameter “' + name + '”.',
          'Declare param ' + name + ' = 6 on an earlier line, or check the spelling.',
        )
      return value
    }
    if (e.kind === 'pair' || e.kind === 'list') this.fail(offset, 'profile-type', 'Expected a number here.')
    const args = e.args.map((arg) => this.scalar(arg, t, depth + 1))
    const [x, y, z] = args
    const result = (v: number) => this.number(v, offset)
    if (e.kind === 'unary') return result(name === '-' ? -x : x)
    if (e.kind === 'binary') {
      switch (name) {
        case '+':
          return result(x + y)
        case '-':
          return result(x - y)
        case '*':
          return result(x * y)
        case '/':
          return result(x / y)
        case '//':
          return result(Math.floor(x / y))
        case '%':
          return result(x - y * Math.floor(x / y))
      }
    }
    if (name === 'min' || name === 'max') {
      this.arity(e, 2, 64)
      return name === 'min' ? Math.min(...args) : Math.max(...args)
    }
    if (name === 'lerp' || name === 'clamp') {
      this.arity(e, 3)
      if (name === 'lerp') return result(x + (y - x) * z)
      if (y > z)
        this.fail(
          offset,
          'profile-domain',
          'clamp needs its lower bound first.',
          'Use clamp(value, lower, upper).',
        )
      return Math.max(y, Math.min(x, z))
    }
    if (name === 'atan2' || name === 'pow') {
      this.arity(e, 2)
      return result(name === 'pow' ? Math.pow(x, y) : Math.atan2(x, y))
    }
    this.arity(e, 1)
    switch (name) {
      case 'abs':
        return Math.abs(x)
      case 'sqrt':
        return result(Math.sqrt(x))
      case 'sin':
        return Math.sin(x)
      case 'cos':
        return Math.cos(x)
      case 'tan':
        return result(Math.tan(x))
      case 'asin':
        return result(Math.asin(x))
      case 'acos':
        return result(Math.acos(x))
      case 'atan':
        return Math.atan(x)
      case 'deg':
        return result((x * 180) / Math.PI)
      case 'rad':
        return (x * Math.PI) / 180
      case 'floor':
        return Math.floor(x)
      case 'ceil':
        return Math.ceil(x)
      case 'round':
        return result(Math.sign(x) * Math.round(Math.abs(x)))
      default:
        return this.fail(offset, 'profile-function', 'Unknown arithmetic function “' + name + '”.')
    }
  }
}
