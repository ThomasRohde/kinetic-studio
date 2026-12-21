import { test, expect } from '@playwright/test'
import { button, go } from './ui.mjs'
test.use({
  viewport: { width: 1480, height: 910 },
  launchOptions: { args: ['--mute-audio', '--enable-unsafe-swiftshader', '--enable-features=WebMCP'] },
})

test('Parent selector, tree drag and agent work on the same rest transform', async ({ page }, info) => {
  await go(page)
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  const world = async () => call('scene_inspect', { detail: 'world', ids: ['head'], time: 0 })
  const stamp = ({ projectId, revision }) => ({ projectId, revision })
  const start = await call('studio_describe', { topic: 'editing' })
  expect(start.hierarchy).toContain('reparent')
  const built = await call('scene_apply', {
    ...stamp(start),
    commands: [
      {
        op: 'create',
        node: {
          id: 'mast',
          name: 'High mast',
          position: [-21, 12, 10],
          rotation: [60, -15, 75],
          pivot: [0, -4, 0],
          scale: [2, 2, 2],
        },
      },
      {
        op: 'create',
        node: {
          id: 'arm',
          name: 'Swing arm',
          position: [14, 8, 2],
          pivot: [3, 0, -1],
          rotation: [10, 8, 12],
        },
      },
      {
        op: 'create',
        node: {
          id: 'head',
          name: 'Survey head',
          position: [0, 0, 9],
          rotation: [20, 15, 440],
          pivot: [1, 2, -2],
          geometry: { kind: 'box', width: 18, depth: 8, height: 12 },
        },
      },
      { op: 'select', ids: ['head'] },
    ],
  })
  expect(built.ok, JSON.stringify(built)).toBe(true)
  const initial = (await world()).nodes[0].worldMatrix
  const picker = page.getByRole('combobox', { name: 'Parent', exact: true })
  const keep = page.getByRole('checkbox', { name: 'Keep world rest pose' })
  await expect(keep).toBeChecked()
  await picker.selectOption('mast')
  await expect(picker).toHaveValue('mast')
  const inMast = await world()
  expect(inMast.nodes[0]).toMatchObject({ parentId: 'mast', worldMatrix: initial })
  const moved = await call('scene_apply', {
    ...stamp(inMast),
    commands: [{ op: 'reparent', id: 'head', parentId: 'arm' }],
  })
  expect(moved.ok, JSON.stringify(moved)).toBe(true)
  expect((await world()).nodes[0]).toMatchObject({ parentId: 'arm', worldMatrix: initial })
  await expect(picker).toHaveValue('arm')
  await picker.selectOption('')
  await expect(picker).toHaveValue('')
  const tree = page.getByRole('tree')
  await button(tree, 'Survey head').dragTo(button(tree, 'High mast'))
  await expect(picker).toHaveValue('mast')
  const afterDrag = (await world()).nodes[0]
  expect(afterDrag.worldMatrix).toEqual(initial)
  await keep.uncheck()
  await picker.selectOption('arm')
  await expect(picker).toHaveValue('arm')
  const local = await world()
  expect(local.nodes[0].worldMatrix).not.toEqual(initial)
  expect(local.nodes[0].local).toEqual(afterDrag.local)
  const shared = await call('scene_apply', {
    ...stamp(local),
    commands: [
      { op: 'defineAssembly', id: 'unit', rootId: 'arm' },
      { op: 'instantiate', id: 'copy', definitionId: 'unit', position: [40, -5, 2] },
    ],
  })
  expect(shared.ok, JSON.stringify(shared)).toBe(true)
  const link = page.getByRole('button', { name: /Master part.*View a copy/ })
  await expect(link).toBeVisible()
  await page.screenshot({ path: info.outputPath('rest-pose.png') })
  await link.click()
  await expect(button(page, 'Make independent')).toBeVisible()
  expect((await world()).activeId).toBe('copy:head')
})
