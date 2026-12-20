import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDocument, SceneStore } from '../core'
import { connectAgent } from './bridge'
import type { AgentPorts, AgentStatus, Tool } from './ports'

function scope(registerTool?: (tool: Tool, options: { signal: AbortSignal }) => void | Promise<void>) {
  const window = Object.assign(new EventTarget(), { setTimeout, clearTimeout, top: null as unknown })
  window.top = window
  const document = Object.assign(new EventTarget(), {
    modelContext: registerTool ? { registerTool } : undefined,
  })
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('window', window)
  vi.stubGlobal('document', document)
  return { window, document }
}
function fixture() {
  const store = new SceneStore(createDocument('Tool test', 'project'))
  const status: AgentStatus[] = []
  const ports: AgentPorts = { store, status: (x) => status.push(x) }
  const registry = new Map<string, Tool>()
  const register = (tool: Tool, options: { signal: AbortSignal }) => {
    if (registry.has(tool.name)) throw Error('Duplicate registration')
    registry.set(tool.name, tool)
    options.signal.addEventListener('abort', () => registry.delete(tool.name), { once: true })
  }
  return { store, status, ports, registry, register }
}
const write = {
  projectId: 'project',
  revision: 0,
  commands: [{ op: 'create', node: { id: 'part', name: 'Part' } }],
}

describe('simulated WebMCP registration', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('uses the document surface once, pauses, invalidates old callbacks and reconnects', async () => {
    const f = fixture()
    const { window } = scope(f.register)
    const fallback = vi.fn()
    Object.assign(window, { toolManager: { registerTool: fallback } })
    const bridge = connectAgent(f.ports)
    await vi.advanceTimersByTimeAsync(0)
    expect(f.registry.size).toBe(12)
    expect(f.status.at(-1)).toEqual({ status: 'ready', count: 12 })
    expect(fallback).not.toHaveBeenCalled()
    const captured = f.registry.get('scene_apply')!
    bridge.setEnabled(false)
    expect(f.registry.size).toBe(0)
    expect(await captured.execute(write)).toMatchObject({ ok: false, code: 'inactive' })
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(11_000)
    expect(f.registry.size).toBe(0)
    bridge.setEnabled(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(await f.registry.get('scene_apply')!.execute(write)).toMatchObject({ ok: true, revision: 1 })
    bridge.dispose()
    window.dispatchEvent(new Event('focus'))
    expect(f.registry.size).toBe(0)
  })
  it('uses the nested draft descriptor and unregisters on disposal', async () => {
    const f = fixture()
    const { window } = scope()
    const registerTool = vi.fn()
    Object.assign(window, { toolManager: { registerTool } })
    const bridge = connectAgent(f.ports)
    await vi.advanceTimersByTimeAsync(0)
    expect(registerTool).toHaveBeenCalledTimes(12)
    const [tool, opts] = registerTool.mock.calls[0]
    expect(tool).toMatchObject({
      name: 'studio_describe',
      naturalLanguageProperties: {
        description: expect.any(String),
        inputSchema: { type: 'object' },
        outputSchema: { type: 'object' },
        annotations: { readOnlyHint: true },
      },
    })
    expect(await tool.execute({})).toMatchObject({ ok: true, projectId: 'project' })
    bridge.dispose()
    expect(opts.signal.aborted).toBe(true)
  })
  it('rolls back partial registration on failure without retrying via another registrar', async () => {
    const f = fixture()
    const fallback = vi.fn()
    const { window } = scope((tool, opts) => {
      if (tool.name === 'scene_apply') return Promise.reject(Error('Denied by policy'))
      f.register(tool, opts)
    })
    Object.assign(window, { toolManager: { registerTool: fallback } })
    const bridge = connectAgent(f.ports)
    await vi.advanceTimersByTimeAsync(11_000)
    expect(f.registry.size).toBe(0)
    expect(fallback).not.toHaveBeenCalled()
    expect(f.status.at(-1)).toMatchObject({ status: 'error', count: 0 })
    bridge.dispose()
  })
  it('leaves insecure and embedded tabs unsupported, even with working host functions', async () => {
    const f = fixture()
    const { window } = scope(f.register)
    vi.stubGlobal('isSecureContext', false)
    const bridge = connectAgent(f.ports)
    await vi.advanceTimersByTimeAsync(300)
    expect(f.registry.size).toBe(0)
    window.top = {}
    vi.stubGlobal('isSecureContext', true)
    window.dispatchEvent(new Event('focus'))
    expect(f.registry.size).toBe(0)
    expect(f.status.at(-1)).toMatchObject({ status: 'unsupported' })
    bridge.dispose()
  })
  it('discovers a late registrar but never installs a fake bridge', async () => {
    const f = fixture()
    const { document } = scope()
    const bridge = connectAgent(f.ports)
    expect(document.modelContext).toBeUndefined()
    expect(f.status.at(-1)?.status).toBe('unsupported')
    document.modelContext = { registerTool: f.register }
    await vi.advanceTimersByTimeAsync(350)
    expect(f.registry.size).toBe(12)
    bridge.dispose()
  })
  it.each(['invocation', 'registration'])(
    'propagates %s cancellation into staged scene work',
    async (which) => {
      const f = fixture()
      let observed: AbortSignal | undefined
      const store = new SceneStore(
        f.store.getSnapshot(),
        (_, signal) =>
          new Promise<void>((resolve) => {
            observed = signal
            signal.addEventListener('abort', () => resolve(), { once: true })
          }),
      )
      scope(f.register)
      const bridge = connectAgent({ ...f.ports, store })
      await vi.advanceTimersByTimeAsync(0)
      const token = new AbortController()
      const pending = f.registry.get('scene_apply')!.execute(write, { signal: token.signal })
      if (which === 'invocation') token.abort()
      else bridge.setEnabled(false)
      expect(observed?.aborted).toBe(true)
      expect(await pending).toMatchObject({ ok: false, code: 'cancelled', revision: 0 })
      expect(store.getSnapshot().nodes).toHaveLength(0)
      bridge.dispose()
    },
  )
})
