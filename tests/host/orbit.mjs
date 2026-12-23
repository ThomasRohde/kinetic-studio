import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { driver } from './phase2.mjs'

// Real input via the test driver. The observer only times browser callbacks:
// frame intervals and pointer event to next rAF are proxies, not GPU timings.
export async function run(host) {
  const { tools, callTool, page, out } = host
  const { call, button } = driver(host)
  await page.locator('.saveState.saved').waitFor({ timeout: 60000 })
  const scene = await call('scene_inspect')
  assert.equal(scene.total, 631, 'Use ?example=aria')
  if (scene.timeline.playing) await button('Pause (Space)').click()
  const inventory = await tools()
  const camera = inventory.find((t) => t.name === 'camera_control')
  assert(camera)
  assert.equal(inventory.length, 19)
  console.log('Camera schema', JSON.stringify(camera.inputSchema).slice(0, 1200))
  const canvas = page.locator('canvas').first()
  const info = await canvas.evaluate((canvas) => ({
    viewport: [innerWidth, innerHeight],
    canvas: [canvas.width, canvas.height],
    dpr: devicePixelRatio,
    hidden: document.hidden,
    browser: navigator.userAgent,
  }))
  const monitor = (name) => page.locator('.transport').getByRole('button', { name, exact: true })
  const percentile = (a, q) =>
    a.length
      ? +a
          .slice()
          .sort((x, y) => x - y)
          [Math.floor((a.length - 1) * q)].toFixed(2)
      : null
  console.log('Viewport', info)
  assert(!info.hidden)
  await delay(800)
  const results = []
  async function gesture(phase, agent, direction, steps = 64) {
    const { x, y, width, height } = await canvas.boundingBox()
    const snapshot = await call('scene_inspect')
    assert.equal(snapshot.timeline.playing, ['playing', 'listening'].includes(phase))
    const before = snapshot.camera
    const px = x + width * 0.48,
      py = y + height * 0.48
    await page.mouse.move(px, py)
    await page.mouse.down()
    await canvas.evaluate((canvas) => {
      const times = [],
        input = [],
        long = []
      const observe = new PerformanceObserver((list) => {
        for (const r of list.getEntries()) long.push(r.duration)
      })
      observe.observe({ type: 'longtask' })
      let id
      const frame = () => {
        times.push(performance.now())
        id = requestAnimationFrame(frame)
      }
      frame()
      const move = (e) => {
        if (e.buttons === 1) requestAnimationFrame(() => input.push(performance.now() - e.timeStamp))
      }
      canvas.addEventListener('pointermove', move)
      // Only test-local state. The Studio instance and WebMCP are untouched.
      canvas.finishGesture = () => {
        cancelAnimationFrame(id)
        observe.disconnect()
        canvas.removeEventListener('pointermove', move)
        delete canvas.finishGesture
        return { times, input, long }
      }
    })
    let work, captureMs
    const activity = async () => {
      await call('scene_inspect', { detail: 'world', limit: 100, time: 2.4 })
      await call('scene_validate')
      const requestStart = performance.now()
      const a = await callTool('scene_capture', { inline: true, width: 384, time: 1.55 })
      captureMs = Math.round(performance.now() - requestStart)
      const b = a.content.find((b) => b.type === 'image')
      assert(b?.data?.startsWith('iVBOR'), 'Inline PNG')
      await call('geometry_eval', { geometry: { kind: 'gear', teeth: 28, module: 1, height: 2 } })
      await call('sound_inspect', { detail: 'events', limit: 40 })
      return a.content.map((b) => b.type)
    }
    const start = performance.now()
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      if (agent && i === 5)
        work = activity().then(
          (value) => ({ value }),
          (error) => ({ error }),
        )
      await page.mouse.move(
        px + direction * (74 * t + 53 * Math.sin(2 * Math.PI * t)),
        py + 24 * Math.sin(4 * Math.PI * t),
      )
    }
    await page.mouse.up()
    const released = performance.now()
    const ms = Math.round(released - start)
    const { times, input, long } = await canvas.evaluate((c) => c.finishGesture())
    const blocks = await work
    const tailMs = agent ? Math.round(performance.now() - released) : undefined
    if (blocks?.error) throw blocks.error
    await delay(300)
    const after = await call('scene_inspect')
    assert.equal(after.revision, scene.revision)
    assert.equal(after.selectionRevision, scene.selectionRevision)
    const prev = Math.atan2(...before.position.slice(0, 2).map((v, i) => v - before.target[i]))
    const next = Math.atan2(...after.camera.position.slice(0, 2).map((v, i) => v - after.camera.target[i]))
    const delta = next - prev
    const turn = (Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta))) * 180) / Math.PI
    const frames = times.slice(1).map((t, i) => t - times[i])
    const r = {
      phase,
      agent,
      ms,
      events: input.length,
      frames: frames.length,
      frame50: percentile(frames, 0.5),
      frame95: percentile(frames, 0.95),
      max: percentile(frames, 1),
      input50: percentile(input, 0.5),
      input95: percentile(input, 0.95),
      long: long.length,
      yaw: +turn.toFixed(2),
      expected: +((74 * 360) / height).toFixed(2),
      captureMs,
      tailMs,
      blocks: blocks?.value,
    }
    console.log(JSON.stringify(r))
    if (steps === 64) results.push({ ...r, framesMs: frames, inputMs: input, longMs: long })
  }
  await gesture('warmup', false, -1, 20)
  let soundMs
  for (const phase of ['paused', 'playing', 'listening']) {
    if (phase === 'listening') {
      const t = performance.now()
      await monitor('Enable sound').click()
      for (;;) {
        const r = await call('sound_inspect')
        if (r.playback.audible && !r.playback.busy && r.output) break
        if (performance.now() - t > 60000) throw Error('Sound did not start.')
        await delay(120)
      }
      soundMs = Math.round(performance.now() - t)
    }
    if (phase !== 'paused') await monitor('Play (Space)').click()
    await delay(750)
    await gesture(phase, false, 1)
    await gesture(phase, true, -1)
    if (phase !== 'paused') await monitor('Pause (Space)').click()
  }
  await gesture('after', false, 1)
  const refetched = (await tools()).map((t) => t.name)
  assert(refetched.includes('camera_control'))
  console.log('Refreshed', refetched.length, 'sound ready', soundMs, 'ms')
  await writeFile(out + '/orbit.json', JSON.stringify({ info, refetched, results, soundMs }, null, 2))
}
