import type { Camera, SceneDocument } from '../core'

export function directedCamera(doc: SceneDocument) {
  return Boolean(
    doc.shots?.length ||
    doc.constraints?.some((c) => c.enabled && c.targetId === '$camera') ||
    doc.motions.some((m) => m.enabled && m.targetId === '$camera'),
  )
}

export function movingParts(doc: SceneDocument, explode?: number) {
  return (
    Boolean(doc.physics?.enabled && doc.physics.bake) ||
    Boolean(doc.constraints?.some((c) => c.enabled)) ||
    doc.motions.some(
      (m) =>
        m.enabled &&
        m.targetId !== '$camera' &&
        (m.kind !== 'explode' || (explode === undefined && m.start !== undefined)),
    )
  )
}

/** Fit a wide gallery composition once, before the free camera is handed
 * to the user. Rig already preserves horizontal framing in portrait. */
export function galleryCamera(camera: Camera, aspect: number, framingAspect: number): Camera {
  if (!(aspect > 0) || aspect >= framingAspect) return camera
  const scale = framingAspect / Math.max(1, aspect)
  const fov = (Math.atan(Math.tan((camera.fov * Math.PI) / 360) * scale) * 360) / Math.PI
  return { ...camera, fov: Math.min(fov, 150) }
}

/** Project an absolute transport clock onto the half-open loop. A long
 * render may span more than one complete iteration. */
export function playbackAt(clock: number, timeline: SceneDocument['timeline']) {
  const { duration, loop, loopRange } = timeline
  if (!loop) return { time: Math.min(duration, clock), playing: clock < duration }
  const [start, end] = loopRange ?? [0, duration]
  const time = clock < start ? start : clock < end ? clock : start + ((clock - start) % (end - start))
  return { time, playing: true }
}

/**
 * Adapt only after several slow playback frames. A single drag, first shader
 * compile, or a switch to another tab shouldn't change the rendering budget.
 * Hysteresis avoids repeatedly allocating render targets on borderline GPUs.
 */
export class PlaybackBudget {
  private level = 0
  private slow = 0
  private stalled = 0
  private fast = 0

  sample(seconds: number, playing: boolean, visible: boolean) {
    if (!playing) {
      this.level = this.slow = this.stalled = this.fast = 0
    } else if (visible && seconds > 0) {
      this.slow = seconds > 0.057 ? this.slow + 1 : 0
      this.stalled = seconds > 0.15 ? this.stalled + 1 : 0
      this.fast = seconds < 0.021 ? this.fast + 1 : 0
      if (this.slow >= 4 || this.stalled >= 2) {
        if (this.level < 2) this.level = Math.min(2, this.level + (seconds > 0.15 ? 2 : 1))
        else if (this.stalled >= 2 && seconds > 0.25) this.level = 3
        this.slow = this.stalled = 0
      } else if (this.fast >= 180) {
        this.level = Math.max(0, this.level - 1)
        this.fast = 0
      }
    } else {
      this.slow = this.stalled = this.fast = 0
    }
    return this.level
  }
}

/** A slow driver may buffer multiple full frames and later block the main
 * thread when it submits more work. Only under sustained load, poll for the
 * last draw at the next animation frame. A pause always paints right away.
 * The transport and sound clocks continue even while a draw is deferred. */
export class PreviewFence {
  private sync: WebGLSync | null = null
  private submitted?: number
  private yieldUntil = 0
  constructor(private gl: WebGL2RenderingContext) {}
  ready(now: number) {
    if (!this.sync) return now >= this.yieldUntil
    const gl = this.gl
    if (gl.isContextLost()) {
      this.reset()
      return true
    }
    if (now - (this.submitted ?? now) < 3000 && gl.clientWaitSync(this.sync, 0, 0) === gl.TIMEOUT_EXPIRED)
      return false
    gl.deleteSync(this.sync)
    this.sync = null
    // Software rasterizers can also block *between* animation callbacks.
    // Leave time after such a draw to composite controls and handle input.
    const latency = now - (this.submitted ?? now)
    if (latency > 150) {
      this.yieldUntil = now + Math.min(64, latency / 5)
      return false
    }
    return true
  }
  mark(now: number) {
    const gl = this.gl
    if (this.sync || gl.isContextLost()) return
    this.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    this.submitted = now
  }
  elapsed(now: number, dt: number) {
    return this.submitted === undefined ? dt : Math.max(dt, (now - this.submitted) / 1000)
  }
  reset() {
    if (this.sync && !this.gl.isContextLost()) this.gl.deleteSync(this.sync)
    this.sync = null
    this.submitted = undefined
    this.yieldUntil = 0
  }
}

/** Cap the longer axis without stretching a portrait viewport. */
export function stillDimensions(requested: number, aspect: number) {
  const width = Math.max(1, Math.min(requested, Math.round(4096 * aspect)))
  return { width, height: Math.max(1, Math.min(4096, Math.round(width / aspect))) }
}
