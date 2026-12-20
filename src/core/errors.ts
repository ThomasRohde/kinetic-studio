export type SceneErrorCode =
  'invalid' | 'stale' | 'selection_changed' | 'cancelled' | 'not_found' | 'conflict' | 'history'

export class SceneError extends Error {
  constructor(
    readonly code: SceneErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'SceneError'
  }
}

export function invalid(message: string): never {
  throw new SceneError('invalid', message)
}

export function issueMessage(issues: readonly { path: readonly PropertyKey[]; message: string }[]) {
  return issues
    .slice(0, 4)
    .map(({ path, message }) => [path.map(String).join('.'), message].filter(Boolean).join(': '))
    .join(' · ')
}
