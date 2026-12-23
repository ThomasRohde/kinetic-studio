import { invalid } from '../core/errors'

export interface ReceiveOptions {
  limit: number
  signal?: AbortSignal
  timeoutMs?: number
  progress?: (fraction: number) => void
  messages: { unavailable: string; declared: string; exceeded: string }
}

/** Every remote read is anonymous, bounded while it streams and pinned to the
 * requested address. A redirect fails before another host is contacted. */
export async function receive(
  url: string,
  { limit, signal, timeoutMs = 45_000, progress, messages }: ReceiveOptions,
) {
  const guard = AbortSignal.timeout(timeoutMs)
  const request = signal ? AbortSignal.any([signal, guard]) : guard
  const response = await fetch(url, {
    signal: request,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    cache: 'no-store',
  })
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {})
    invalid(messages.unavailable)
  }
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body.cancel().catch(() => {})
    invalid(messages.declared)
  }
  const reader = response.body.getReader()
  const data = new Uint8Array(limit)
  let length = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (length + value.length > limit) invalid(messages.exceeded)
      data.set(value, length)
      length += value.length
      progress?.(length / limit)
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  request.throwIfAborted()
  return { bytes: data.slice(0, length), type: response.headers.get('content-type') ?? '' }
}
export async function sha256(bytes: BufferSource) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('')
}
