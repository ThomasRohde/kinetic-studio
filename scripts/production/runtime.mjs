// Compare in the Studio, then read the delivered files in the independent viewer.
import { chromium, expect } from '@playwright/test'
import { button, go, choose } from '../../tests/browser/ui.mjs'
import { resolve } from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
const dir = process.env.OUT || '.test/p23/films/disposable'
const url = process.env.STUDIO_URL || 'http://127.0.0.1:5330/kinetic-studio/'
const src = resolve(process.env.LEVIATHAN || '.test/p23/reference/kinetic/leviathan.kinetic.json')
const bytes = await readFile(src)
expect(createHash('sha256').update(bytes).digest('hex')).toBe(
  '8664a65aa3c14d778929ce01146a43a020c220de44f81a4d0723cab02c8f29ee',
)
const master = JSON.parse(bytes)
const browser = await chromium.launch({
  channel: process.env.STUDIO_CHROME || 'chrome',
  args: ['--enable-features=WebMCP', '--enable-unsafe-swiftshader'],
})
const page = await browser.newPage({
  baseURL: url,
  viewport: { width: 1630, height: 1010 },
  reducedMotion: 'reduce',
})
page.setDefaultTimeout(60000)
const study = { stats: [], errors: [] }
const shot = (name) => page.screenshot({ path: dir + '/viewer-' + name + '.jpg', quality: 94 })
const separate = process.argv.includes('--clip')
const clip = resolve(dir, 'lift.kinetic.clip.json')
const name = 'Second shift'
const openFile = async (path) => {
  const chooser = page.waitForEvent('filechooser')
  await button(page, 'Open files').click()
  await (await chooser).setFiles(path)
}
page.on('pageerror', (e) => study.errors.push(e.message))
page.on('console', (e) => {
  if (e.type() === 'error') study.errors.push(e.text().slice(0, 200))
})
try {
  await mkdir(dir, { recursive: true })
  if (!process.env.PLAYER_ONLY) {
    await go(page)
    await page.webmcp.tools()
    const chooser = page.waitForEvent('filechooser')
    await choose(page, 'File and projects', 'Import project file')
    await (await chooser).setFiles(src)
    await button(page, master.name).waitFor()
    await page.locator('.saveState.saved').waitFor()
    const { projectId, revision } = await page.webmcp.callTool('studio_describe')
    await page.webmcp.callTool('timeline_control', { projectId, revision, time: 41.5, playing: false })
    await button(page, 'Export').click()
    const output = page.getByRole('dialog', { name: 'Export' })
    await button(output, 'Game asset GLB · ZIP').click()
    await button(output, 'Compare assets').click()
    const comparison = page.getByRole('dialog', { name: 'Compare game assets' })
    for (const option of ['Medium', 'Distant', 'Collision']) {
      await button(comparison, option).click()
      await expect(comparison.locator('table')).toContainText(option, { timeout: 60000 })
      study.stats.push(await comparison.locator('table').innerText())
      await shot('compare-' + option)
    }
    await page.keyboard.press('Escape')
    await expect(comparison).toHaveCount(0)
    await expect(output).toBeVisible()
    await button(output, 'Cancel').click()
    const { timeline } = await page.webmcp.callTool('scene_inspect', {})
    expect(timeline.time).toBe(41.5)
    if (separate) {
      const request = async (action, data) => {
        const answer = await page.webmcp.callTool('project_export', { projectId, revision, action, ...data })
        if (answer.ok === false) throw Error(JSON.stringify(answer))
        return answer
      }
      const plan = { format: 'game', options: { profile: 'clip', clipName: name, fps: 24, aspect: 16 / 9 } }
      expect((await request('estimate', plan)).estimate.feasible).toBe(true)
      const { jobId } = await request('start', plan)
      await expect
        .poll(
          async () => {
            const job = await request('status', { jobId })
            if (job.error) throw Error(job.error.message)
            return job.status
          },
          { timeout: 90000 },
        )
        .toBe('complete')
      study.clip = await request('result', { jobId })
      expect(study.clip.stale).toBe(false)
      await request('review', { jobId })
      const download = page.waitForEvent('download')
      await button(output, 'Download').click()
      await (await download).saveAs(clip)
      await button(output, 'Done').click()
      await request('release', { jobId })
      const data = JSON.parse(await readFile(clip, 'utf8'))
      expect(data.source.id).toBe(projectId)
      expect(data.timing).toMatchObject({ name, duration: 78 })
      expect(data.channels.length).toBe(151)
    }
  }
  await page.goto('./runtime/')
  await expect(page.locator('#title')).toContainText('Marlow')
  if (separate) {
    await openFile(clip)
    await expect(page.locator('#notice')).toContainText('Different model')
    study.rejected = await page.locator('#notice').innerText()
    await button(page, 'Dismiss').click()
    await expect(page.locator('#title')).toContainText('Marlow')
  }
  for (const [file, variants] of [
    ['leviathan.glb', ['Full']],
    ['runtime.zip', ['Full', 'Medium', 'Distant', 'Collision', 'Full']],
  ]) {
    await openFile(resolve(dir, file))
    await expect(page.locator('#duration')).toContainText('78', { timeout: 30000 })
    if (file === 'runtime.zip') await expect(button(page, 'Medium')).toBeEnabled({ timeout: 30000 })
    if (separate) {
      await openFile(clip)
      await expect(page.getByLabel('Animation clip').locator('option:checked')).toHaveText(name)
    }
    if (await button(page, 'Play').isVisible()) await button(page, 'Play').click()
    await expect(page.locator('#time')).not.toHaveText('0.00')
    await button(page, 'Pause').click()
    await page.getByLabel('Animation time').fill('41.5')
    if ((await button(page, 'Camera').getAttribute('aria-pressed')) !== 'true')
      await button(page, 'Camera').click()
    await expect(button(page, 'Camera')).toHaveAttribute('aria-pressed', 'true')
    for (const option of variants) {
      await button(page, option).click()
      await expect(button(page, option)).toHaveAttribute('aria-pressed', 'true', { timeout: 30000 })
      await expect(page.locator('#source')).toContainText(option, { timeout: 30000 })
      if (separate) await expect(page.getByLabel('Animation clip').locator('option:checked')).toHaveText(name)
      await shot(file + '-' + option)
      study.stats.push([
        file,
        option,
        await page.locator('#stats').innerText(),
        await page.locator('#time').innerText(),
      ])
    }
    await button(page, 'Frame the model').click()
    const input = page.getByLabel('Find component')
    await input.fill('trackAS12')
    await input.press('Enter')
    await input.blur()
    await expect(page.locator('#selected')).toContainText('Studio ID')
    await button(page, 'Isolate').click()
    await button(page, 'Frame').click()
    await expect(page.locator('#selected')).toContainText('trackAS12')
    await shot(file + '-crawler')
    study.stats.push(await page.locator('#selected').innerText())
    await button(page, 'Show all').click()
  }
  expect(study.errors).toEqual([])
} catch (e) {
  await shot('failed')
  throw e
} finally {
  console.log(study)
  const suffix = !separate ? '' : process.env.PLAYER_ONLY ? '-rebind' : '-clip'
  await writeFile(dir + '/viewer' + suffix + '.json', JSON.stringify(study, null, 2))
  await browser.close()
}
