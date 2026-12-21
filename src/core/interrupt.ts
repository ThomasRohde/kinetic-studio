/** Reject immediately on cancellation, even for an uncancellable host parser.
 * Dispose late values exactly once. An abort after delivery belongs to the caller. */
export function interruptible<T>(
  signal: AbortSignal,
  start: () => T | Promise<T>,
  discard?: (late: T) => void,
) {
  return new Promise<T>((resolve, reject) => {
    signal.throwIfAborted()
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    const detach = () => signal.removeEventListener('abort', abort)
    try {
      Promise.resolve(start()).then(
        (value) => {
          detach()
          if (signal.aborted) discard?.(value)
          else resolve(value)
        },
        (error) => {
          detach()
          reject(error)
        },
      )
    } catch (error) {
      detach()
      reject(error)
    }
  })
}
