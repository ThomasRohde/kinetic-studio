import { test, expect } from '@playwright/test'
import { run } from '../host/journey.mjs'

test('native WebMCP from a blank scene to an animated GLB', async ({ page }, info) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto('./?new=1')
  await expect.poll(async () => (await page.webmcp.tools()).length, { timeout: 30000 }).toBe(12)
  const tools = () => page.webmcp.tools()
  const callTool = (name, args = {}) => page.webmcp.callTool(name, args)
  await run({ tools, callTool, page, out: info.outputPath('studio') })
  expect(errors).toEqual([])
})
