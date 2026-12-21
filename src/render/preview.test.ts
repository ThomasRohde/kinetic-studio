import { it, expect, vi } from 'vitest'
import { PlaybackBudget, PreviewFence, galleryCamera, playbackAt, stillDimensions } from './preview'
import type { Camera } from '../core'

it('fits wide gallery pieces on small screens without moving the listener or cropping twice in portrait', () => {
  const camera: Camera = { projection: 'perspective', position: [1, -3, 1], target: [0, 0, 0], fov: 31 }
  const square = galleryCamera(camera, 1, 1.43)
  const horizontal = (c: Camera, aspect: number) => Math.tan((c.fov * Math.PI) / 360) * Math.max(1, aspect)
  for (const aspect of [0.6, 1, 1.02, 1.32, 1.43]) {
    const framed = galleryCamera(camera, aspect, 1.43)
    expect(framed.position).toBe(camera.position)
    expect(framed.target).toBe(camera.target)
    expect(horizontal(framed, aspect)).toBeCloseTo(horizontal(camera, 1.43), 9)
  }
  expect(square.fov).toBeGreaterThan(31)
  expect(galleryCamera(camera, 16 / 9, 1.43)).toBe(camera)
  expect(galleryCamera(camera, 0, 1.43)).toBe(camera)
})

it('drops detail after two severe visible stalls without penalizing one shader compile', () => {
  const b = new PlaybackBudget()
  expect(b.sample(0.52, true, true)).toBe(0)
  expect(b.sample(0.01, true, true)).toBe(0)
  expect(b.sample(0.44, true, true)).toBe(0)
  expect(b.sample(0.45, true, true)).toBe(2)
  expect(b.sample(0.01, false, true)).toBe(0)
})
it('samples a late frame at the audible position after multiple wraps or the end of a take', () => {
  const range = { duration: 10, fps: 24, loop: true, loopRange: [2, 2.75] as [number, number] }
  expect(playbackAt(1, range)).toEqual({ time: 2, playing: true })
  expect(playbackAt(2.75, range)).toEqual({ time: 2, playing: true })
  expect(playbackAt(9.625, range)).toEqual({ time: 2.125, playing: true })
  expect(playbackAt(21.75, { ...range, loop: false })).toEqual({ time: 10, playing: false })
})

it('reduces playback cost only during sustained slow renders, then restores detail', () => {
  const b = new PlaybackBudget()
  for (let n = 0; n < 3; n++) expect(b.sample(0.1, true, true)).toBe(0)
  expect(b.sample(0.016, true, true)).toBe(0)
  for (let n = 0; n < 12; n++) expect(b.sample(1, true, false)).toBe(0)
  for (let n = 0; n < 4; n++) b.sample(0.08, true, true)
  expect(b.sample(0.035, true, true)).toBe(1)
  for (let n = 0; n < 4; n++) b.sample(0.1, true, true)
  expect(b.sample(0.035, true, true)).toBe(2)
  for (let n = 0; n < 180; n++) b.sample(0.016, true, true)
  expect(b.sample(0.035, true, true)).toBe(1)
  expect(b.sample(0.08, false, true)).toBe(0)
})
it('reserves the smallest viewport for sustained stalls at the lower interactive tier', () => {
  const b = new PlaybackBudget()
  for (const n of [0.35, 0.35, 0.19, 0.19]) b.sample(n, true, true)
  expect(b.sample(0.35, true, true)).toBe(2)
  expect(b.sample(0.35, true, true)).toBe(3)
  expect(b.sample(0.65, true, false)).toBe(3)
  for (let i = 0; i < 180; i++) b.sample(0.016, true, true)
  expect(b.sample(0.016, true, true)).toBe(2)
  expect(b.sample(0.45, false, true)).toBe(0)
})
it('polls one outstanding frame without blocking and retires it on pause, loss or timeout', () => {
  const context = {
    SYNC_GPU_COMMANDS_COMPLETE: 1,
    TIMEOUT_EXPIRED: 2,
    fenceSync: vi.fn(() => ({})),
    clientWaitSync: vi.fn(() => 2),
    deleteSync: vi.fn(),
    isContextLost: vi.fn(() => false),
  }
  const f = new PreviewFence(context as unknown as WebGL2RenderingContext)
  expect(f.ready(0)).toBe(true)
  f.mark(0)
  f.mark(1)
  expect(context.fenceSync).toHaveBeenCalledTimes(1)
  expect(f.ready(16)).toBe(false)
  expect(context.clientWaitSync).toHaveBeenCalledWith(expect.anything(), 0, 0)
  expect(f.ready(200)).toBe(false)
  context.clientWaitSync.mockReturnValueOnce(3)
  expect(f.ready(216)).toBe(false)
  expect(f.ready(240)).toBe(false)
  expect(f.ready(260)).toBe(true)
  expect(f.elapsed(260, 0.016)).toBe(0.26)
  expect(context.deleteSync).toHaveBeenCalledTimes(1)
  f.mark(260)
  f.reset()
  expect(context.deleteSync).toHaveBeenCalledTimes(2)
  expect(f.elapsed(300, 0.016)).toBe(0.016)
  f.mark(300)
  expect(f.ready(3300)).toBe(false)
  expect(f.ready(3364)).toBe(true)
  expect(context.deleteSync).toHaveBeenCalledTimes(3)
  f.mark(3364)
  context.isContextLost.mockReturnValue(true)
  expect(f.ready(3380)).toBe(true)
  expect(context.deleteSync).toHaveBeenCalledTimes(3)
})
it('keeps the aspect of a narrow viewport within the 4096 pixel still limit', () => {
  expect(stillDimensions(1920, 16 / 9)).toEqual({ width: 1920, height: 1080 })
  expect(stillDimensions(4096, 9 / 16)).toEqual({ width: 2304, height: 4096 })
  expect(stillDimensions(1024, 3 / 4)).toEqual({ width: 1024, height: 1365 })
})
