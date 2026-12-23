// SPDX-License-Identifier: GPL-3.0-or-later
// This function is sent to the Studio page as text and runs before the page's
// own scripts. It must not use anything outside its own body.
// Studio looks for document.modelContext and registers its tools there. In
// this window the plugin supplies that object, so Studio needs no change.
export function registrar(origin, base) {
  if (window !== window.top || location.origin !== origin || !location.pathname.startsWith(base)) return
  const tools = new Map()
  const running = new Map()
  Object.defineProperty(document, 'modelContext', {
    configurable: true,
    value: {
      registerTool(tool, options) {
        const signal = options?.signal
        if (signal?.aborted) return
        tools.set(tool.name, tool)
        signal?.addEventListener('abort', () => {
          if (tools.get(tool.name) === tool) tools.delete(tool.name)
        })
      },
    },
  })
  Object.defineProperty(window, '__kineticPlugin', {
    value: {
      list: () =>
        [...tools.values()].map(({ name, description, inputSchema, annotations }) => ({
          name,
          description,
          inputSchema: JSON.parse(JSON.stringify(inputSchema)),
          annotations: { readOnlyHint: annotations?.readOnlyHint === true },
        })),
      async call(id, name, input) {
        const tool = tools.get(name)
        if (!tool)
          return {
            ok: false,
            code: 'unavailable',
            message: tools.size
              ? 'Studio has no tool with this name. Refresh the tool list.'
              : 'Site tools are off. Ask the user to enable them in the Studio window.',
          }
        const control = new AbortController()
        running.set(id, control)
        try {
          return await tool.execute(input, { signal: control.signal })
        } finally {
          running.delete(id)
        }
      },
      cancel: (id) => running.get(id)?.abort(),
      // Autosave shows its state on one toolbar button. Presentation mode has no
      // toolbar, so leave that mode and let the caller ask again.
      storage() {
        const mark = document.querySelector('.saveState')
        if (mark)
          return mark.classList.contains('saving')
            ? 'saving'
            : mark.classList.contains('issue')
              ? 'issue'
              : 'settled'
        document.querySelector('.presentTools [aria-label^="Exit presentation"]')?.click()
        // With no tools, Studio did not start and has nothing to save.
        return tools.size ? 'saving' : 'settled'
      },
    },
  })
}
