# Use Studio through a browser tool

Use this only when the plugin's `studio` tools are absent and you have a browser tool that can run JavaScript in a page. If you have neither, tell the user that Studio tools need Claude Code, or Cowork on their computer.

1. Open `https://thomasrohde.github.io/kinetic-studio/`. Add `?new=1` for an empty project.
2. Run this script in the page. Run it again after each page load.

```js
window.__ks = new Map()
Object.defineProperty(document, 'modelContext', {
  configurable: true,
  value: {
    registerTool(tool, options) {
      if (options?.signal?.aborted) return
      __ks.set(tool.name, tool)
      options?.signal?.addEventListener('abort', () => __ks.delete(tool.name))
    },
  },
})
window.dispatchEvent(new Event('focus'))
await new Promise((resolve) => setTimeout(resolve, 1500))
window.ksCall = (name, input = {}) => __ks.get(name).execute(input, {})
;[...__ks.keys()]
```

3. Call a tool with `await ksCall('studio_describe', {})`. Read an input schema with `__ks.get('scene_apply').inputSchema`.

Return only the fields that you need, because browser tools cut long results. To see the model, take a browser screenshot. `scene_capture` with `inline: true` returns a large base64 string here.
