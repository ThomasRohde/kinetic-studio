// Site tools go through the desktop host's real MCP hub. CDP is solely
// the UI driver for the human's part of the journey in the isolated tab.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'

const [exe, port, uiPort, url, journey, out] = process.argv.slice(2)
const { run } = await import(pathToFileURL(journey).href)
assert.equal(typeof run, 'function', 'Expected a named run({tools,callTool,page}) export')
const proc = spawn(exe, ['--mcp-stdio-bridge', '127.0.0.1:' + port], {
  windowsHide: true,
  stdio: ['pipe', 'pipe', 'inherit'],
  cwd: out,
  env: { ...process.env, LOCALAPPDATA: out, APPDATA: out },
})
let seq = 0
const waiting = new Map()
function send(message) {
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
}
function request(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq
    const timer = setTimeout(() => {
      waiting.delete(id)
      send({ method: 'notifications/cancelled', params: { requestId: id, reason: 'Test timeout' } })
      reject(new Error('Ternlet request timed out: ' + method))
    }, 60_000)
    waiting.set(id, { resolve, reject, timer })
    send({ id, method, params })
  })
}
function stop(error) {
  for (const item of waiting.values()) {
    clearTimeout(item.timer)
    item.reject(error)
  }
  waiting.clear()
}
proc.on('exit', (code) => stop(new Error('Ternlet MCP bridge exited: ' + code)))
proc.on('error', stop)
proc.stdin.on('error', stop)
createInterface({ input: proc.stdout, crlfDelay: Infinity }).on('line', (line) => {
  let msg
  try {
    msg = JSON.parse(line)
  } catch {
    stop(new Error('Malformed JSON from MCP bridge'))
    return
  }
  if (msg.method === 'ping') {
    send({ id: msg.id, result: {} })
    return
  }
  if (msg.method) return // tool-list-changed and other hub notifications
  const call = waiting.get(msg.id)
  if (!call) return
  clearTimeout(call.timer)
  waiting.delete(msg.id)
  if (msg.error) call.reject(new Error(String(msg.error.message).slice(0, 800)))
  else call.resolve(msg.result)
})
const isSiteTool = (name) =>
  /^(studio_|scene_|geometry_|motion_|timeline_|camera_|project_|asset_|material_|simulation_|sound_)/.test(
    name,
  )
async function tools() {
  const { tools } = await request('tools/list')
  return tools.filter((tool) => isSiteTool(tool.name))
}
async function raw(name, args = {}) {
  const result = await request('tools/call', { name, arguments: args })
  if (result.isError) throw Error(name + ' failed: ' + JSON.stringify(result.content).slice(0, 800))
  return result
}
async function callTool(name, args = {}) {
  assert(isSiteTool(name), 'The acceptance journey can only invoke site tools.')
  const result = await raw(name, args)
  if ((name === 'scene_capture' || name === 'sound_render') && args.inline) {
    // Leave the returned envelope intact. Record actual block types to
    // distinguish a delivered image from an image serialized as text.
    console.log(
      name + ' blocks',
      result.content.map((b) => b.type),
    )
    return result
  }
  if (result.structuredContent) return result.structuredContent
  const text = result.content[0]?.text
  if (typeof text === 'string') {
    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  }
  return result
}
let browser
try {
  const hello = await request('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'kinetic-studio-journey', version: '2.2.0' },
  })
  console.log('Ternlet MCP server', hello.serverInfo, hello.protocolVersion)
  assert(hello.capabilities?.tools)
  send({ method: 'notifications/initialized', params: {} })
  const info = await raw('browser_get_page_info', {
    waitForReady: true,
    waitForTool: 'studio_describe',
    timeoutMs: 15000,
  })
  const expected = new URL(url)
  const matches = (href) => {
    const target = new URL(href)
    return target.origin === expected.origin && target.pathname === expected.pathname
  }
  assert(JSON.stringify(info).includes(expected.origin + expected.pathname), 'Wrong active Ternlet tab')
  browser = await chromium.connectOverCDP('http://127.0.0.1:' + uiPort, {
    timeout: 10_000,
    artifactsDir: out,
  })
  const page = browser
    .contexts()
    .flatMap((c) => c.pages())
    .find((p) => matches(p.url()))
  assert(page, 'The isolated WebView2 tab is missing.')
  page.setDefaultTimeout(20_000)
  const inventory = await tools()
  console.log(
    'Registered site tools',
    inventory.map((t) => t.name),
  )
  assert(inventory.some((t) => t.name === 'studio_describe'))
  // Only the visual probe opts into this separate native observation. The
  // modeling journey still makes agent edits exclusively through site tools.
  const screenshot = async () => {
    const inventory = await request('tools/list')
    if (!inventory.tools.some((t) => t.name === 'browser_capture_screenshot')) return
    assert(matches(page.url()), 'Studio navigation changed before capture.')
    return raw('browser_capture_screenshot')
  }
  await run({ tools, callTool, page, out, screenshot })
} finally {
  proc.stdin.end()
  const hardStop = setTimeout(() => proc.kill(), 2500)
  hardStop.unref()
  await browser?.close()
}
