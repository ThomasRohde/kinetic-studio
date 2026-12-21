import { chromium } from 'playwright'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { go } from '../tests/browser/ui.mjs'
import { run } from '../tests/host/orbit.mjs'

const base = process.env.STUDIO_URL ?? 'http://127.0.0.1:4173/kinetic-studio/'
const out = process.env.STUDIO_OUT ?? '.test/orbit'
await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.STUDIO_CHROME ?? 'chrome',
  args: ['--enable-features=WebMCP', '--enable-unsafe-swiftshader', '--mute-audio'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1540, height: 940 }, reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await go(page, base + '?example=aria')
  await run({ page, tools: () => page.webmcp.tools(), callTool: (n, a) => page.webmcp.callTool(n, a), out })
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
