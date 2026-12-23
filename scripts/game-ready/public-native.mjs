import { chromium } from 'playwright'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { cases, journey } from '../../tests/host/game-ready.mjs'
const [address = 'http://127.0.0.1:4173/kinetic-studio/', ...scenarios] = process.argv.slice(2)
const url = new URL(address)
if (!['127.0.0.1', 'localhost'].includes(url.hostname) && url.origin !== 'https://thomasrohde.github.io')
  throw Error('Use a loopback preview or the published Studio.')
url.searchParams.set('example', 'gantry')
await mkdir('.test/adapter', { recursive: true })
const out = await mkdtemp('.test/adapter/public-')
const browser = await chromium.launch({
  channel: process.env.KINETIC_BROWSER || 'chrome',
  args: ['--enable-features=WebMCP', '--enable-unsafe-swiftshader'],
})
console.log('Native Chrome', browser.version(), url.href, out)
try {
  for (const scenario of scenarios.length ? scenarios : Object.keys(cases)) {
    assert(Object.hasOwn(cases, scenario))
    const page = await browser.newPage({ serviceWorkers: 'block', acceptDownloads: false })
    const issues = []
    page.on('pageerror', (e) => issues.push(e.message))
    page.on('dialog', async (dialog) => {
      issues.push('unexpected dialog')
      await dialog.dismiss()
    })
    page.on('download', () => issues.push('unexpected download'))
    await page.goto(url.href)
    const tools = () => page.webmcp.tools()
    const callTool = (name, args) => page.webmcp.callTool(name, args, { timeout: 150000 })
    for (let i = 0; i < 600; i++) {
      if ((await tools()).some((t) => t.name === 'studio_describe')) {
        const d = await callTool('studio_describe', {})
        if (d?.ok && d.gameReady?.actions === 3) break
      }
      await delay(100)
    }
    const result = await journey({ page, callTool, tools }, scenario)
    assert.deepEqual(issues, [])
    const record = {
      browser: browser.version(),
      url: url.href,
      method: 'Native Chrome, scripted protocol',
      ...result,
    }
    await writeFile(path.join(out, scenario + '.json'), JSON.stringify(record, null, 2))
    console.log(
      scenario,
      result.version,
      result.jobs.map((j) => j.bytes),
      result.operations.length,
      'operations',
    )
    await page.close()
  }
} finally {
  await browser.close()
}
