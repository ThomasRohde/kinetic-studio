import { test, expect } from '@playwright/test'
import { download, go, setNumber, button } from './ui.mjs'
import { execFileSync } from 'node:child_process'
test('export still, editable file, Sculta assembly and GLB without motion', async ({ page }, info) => {
  await go(page, './?example=atlas')
  const json = JSON.parse((await download(page, info, /^Project/)).bytes.toString())
  expect(json.motions).toHaveLength(13)
  expect(json.nodes.find((n) => n.id === 'sun').geometry.teeth).toBe(24)
  const { bytes } = await download(page, info, /Still image/, 1920)
  expect(bytes.readUInt32BE(16)).toBe(1920)
  expect(bytes.length).toBeGreaterThan(90000)
  const sculta = await download(page, info, /Sculta-Pipe/)
  expect(sculta.bytes.toString()).toContain('gear(')
  const glb = (await download(page, info, /^3D scene/)).bytes
  const data = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)))
  expect(data.meshes.length).toBeGreaterThan(20)
  expect(data.animations).toBeUndefined()
  expect(data.cameras.length).toBe(1)
})
test('deterministic video export, cancellation and playback restoration', async ({ page }, info) => {
  test.setTimeout(180000)
  await go(page, './?example=atlas')
  await setNumber(page, 'Frames per second', 12)
  await setNumber(page.locator('.inspector'), 'Duration in seconds', 1)
  await setNumber(page, 'Playhead seconds', 0.5)
  await button(page, 'Export').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: /Animation MP4/ }).click()
  await button(page, 'Download').click()
  await button(page, 'Cancel export').click()
  await button(page, 'Cancel').click()
  const { dest, bytes } = await download(page, info, /Animation MP4/, 640)
  expect(bytes.length).toBeGreaterThan(8000)
  console.log('Video exported', dest, bytes.length, 'bytes')
  if (process.env.CHECK_FFMPEG) {
    const streams = JSON.parse(
      execFileSync('ffprobe', [
        '-v',
        'error',
        '-select_streams',
        'v',
        '-count_frames',
        '-show_entries',
        'stream=nb_read_frames,codec_name,width,height',
        '-of',
        'json',
        dest,
      ]).toString(),
    ).streams
    console.log('Decoded video', streams[0])
    expect(streams[0].width).toBe(640)
    expect(Number(streams[0].nb_read_frames)).toBe(12)
    const md5 = execFileSync('ffmpeg', ['-v', 'error', '-i', dest, '-f', 'framemd5', '-']).toString()
    const hashes = md5
      .split('\n')
      .filter((line) => line.startsWith('0,'))
      .map((row) => row.split(',').at(-1))
    expect(new Set(hashes).size).toBe(12)
  }
  await expect(page.getByRole('textbox', { name: 'Playhead seconds' })).toHaveValue('0.5')
  await button(page, 'Play (Space)').click()
  await expect(button(page, 'Pause (Space)')).toBeVisible()
})
