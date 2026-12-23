// SPDX-License-Identifier: GPL-3.0-or-later
// This function is sent to the Studio page as text and runs before the page's
// own scripts. It must not use anything outside its own body.
// Studio looks for document.modelContext and registers its tools there. In
// this window the plugin supplies that object, so Studio needs no change.
export function registrar(origin, base, folder) {
  if (window !== window.top || location.origin !== origin || !location.pathname.startsWith(base)) return
  const tools = new Map()
  const running = new Map()
  // File requests wait here until the plugin collects them. The page never gets
  // a path or a channel of its own.
  const requests = []
  const asked = new Map()
  let collect
  let last = 0
  const ask = (op, fields, blob) =>
    new Promise((resolve, reject) => {
      const id = ++last
      asked.set(id, { resolve, reject, blob })
      requests.push({ id, op, ...fields })
      collect?.()
    })
  // The parts of FileSystemDirectoryHandle that Studio uses to save files.
  const outputFolder = {
    kind: 'directory',
    name: folder,
    async getFileHandle(name, { create = false } = {}) {
      await ask('open', { name, create })
      return {
        kind: 'file',
        name,
        getFile: () => ask('open', { name }),
        async createWritable() {
          const parts = []
          return {
            write: async (part) => void parts.push(part),
            async close() {
              const blob = new Blob(parts)
              await ask('write', { name, size: blob.size }, blob)
            },
            async abort() {},
          }
        },
      }
    },
    removeEntry: (name) => ask('remove', { name }),
  }
  Object.defineProperty(document, 'modelContext', {
    configurable: true,
    value: {
      ...(folder && { outputFolder }),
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
      async nextFile() {
        while (!requests.length) await new Promise((resolve) => (collect = resolve))
        return requests.shift()
      },
      async readFile(id, offset, length) {
        const url = await new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(reader.result)
          reader.onerror = () => reject(reader.error)
          reader.readAsDataURL(asked.get(id).blob.slice(offset, offset + length))
        })
        return url.slice(url.indexOf(',') + 1)
      },
      answerFile(id, value, error) {
        const { resolve, reject } = asked.get(id)
        asked.delete(id)
        if (error) reject(Object.assign(new Error(error.message), { name: error.name }))
        else resolve(value)
      },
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
