import type { AgentBridge, AgentPorts, Tool } from './ports'
import { tools } from './tools'

type Register = (tool: Tool, options: { signal: AbortSignal }) => void | Promise<void>
interface ToolManager {
  registerTool(
    tool: Pick<Tool, 'name' | 'execute'> & {
      naturalLanguageProperties: Pick<Tool, 'description' | 'inputSchema' | 'annotations'> & {
        outputSchema: object
      }
    },
    options: { signal: AbortSignal },
  ): void | Promise<void>
}

/** Prefer the browser's document API. A denied registration must never be retried
 * via another interface. The December draft defines a separate window API. */
function registrar(): Register | undefined {
  try {
    if (!globalThis.isSecureContext || window !== window.top) return
    const primary = (document as Document & { modelContext?: { registerTool?: Register } }).modelContext
    if (typeof primary?.registerTool === 'function') return primary.registerTool.bind(primary)
    const draft = (window as Window & { toolManager?: ToolManager }).toolManager
    if (typeof draft?.registerTool === 'function') {
      return ({ name, execute, description, inputSchema, annotations }, opts) =>
        draft.registerTool(
          {
            name,
            execute,
            naturalLanguageProperties: {
              description,
              inputSchema,
              annotations,
              outputSchema: { type: 'object' },
            },
          },
          opts,
        )
    }
  } catch {
    // Managed or embedded contexts may block access to the registrar itself.
  }
}

export function connectAgent(ports: AgentPorts): AgentBridge {
  let enabled = true
  let disposed = false
  let current: AbortController | undefined
  let denied = false
  let reportedUnsupported = false

  const tryConnect = async () => {
    if (!enabled || disposed || current || denied) return
    const register = registrar()
    if (!register) {
      if (!reportedUnsupported) ports.status?.({ status: 'unsupported', count: 0 })
      reportedUnsupported = true
      return
    }
    const registration = new AbortController()
    current = registration
    let ready = false
    const { signal } = registration
    ports.status?.({ status: 'registering', count: 0 })
    try {
      const inventory = tools(ports)
      await Promise.all(
        inventory.map(async (tool) => {
          await register(
            {
              ...tool,
              execute: (input, options) => {
                if (!ready || signal.aborted) {
                  return Promise.resolve({
                    ok: false,
                    code: 'inactive',
                    message: 'Rediscover tools on the active studio tab.',
                  })
                }
                const call = options?.signal
                return tool.execute(input, { signal: call ? AbortSignal.any([signal, call]) : signal })
              },
            },
            { signal },
          )
        }),
      )
      if (signal.aborted) return
      ready = true
      ports.status?.({ status: 'ready', count: inventory.length })
    } catch (error) {
      if (signal.aborted) return
      denied = true
      current = undefined
      registration.abort()
      ports.status?.({
        status: 'error',
        count: 0,
        message: error instanceof Error ? error.message : 'Site tool registration failed.',
      })
    }
  }
  // Some hosts attach their registrar shortly after the initial render.
  const wake = () => {
    void tryConnect()
  }
  const timers = [250, 1000, 3000, 10000].map((ms) => window.setTimeout(wake, ms))
  window.addEventListener('focus', wake)
  window.addEventListener('pageshow', wake)
  document.addEventListener('visibilitychange', wake)
  wake()
  return {
    setEnabled(next) {
      if (disposed || (next === enabled && !denied)) return
      enabled = next
      denied = reportedUnsupported = false
      if (enabled) wake()
      else {
        current?.abort()
        current = undefined
        ports.workshop?.cancelTransfer()
        ports.session?.stop('Site tools were disabled.')
        ports.status?.({ status: 'off', count: 0 })
      }
    },
    dispose() {
      disposed = true
      current?.abort()
      ports.workshop?.cancelTransfer()
      timers.forEach((t) => window.clearTimeout(t))
      window.removeEventListener('focus', wake)
      window.removeEventListener('pageshow', wake)
      document.removeEventListener('visibilitychange', wake)
    },
  }
}
