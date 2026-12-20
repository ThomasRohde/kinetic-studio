/**
 * Adapt only after several slow playback frames. A single drag, first shader
 * compile, or a switch to another tab shouldn't change the rendering budget.
 * Hysteresis avoids repeatedly allocating render targets on borderline GPUs.
 */
export class PlaybackBudget {
  private level = 0
  private slow = 0
  private fast = 0

  sample(seconds: number, playing: boolean, visible: boolean) {
    if (!playing) {
      this.level = this.slow = this.fast = 0
    } else if (visible && seconds > 0) {
      this.slow = seconds > 0.057 ? this.slow + 1 : 0
      this.fast = seconds < 0.021 ? this.fast + 1 : 0
      if (this.slow >= 4) {
        this.level = Math.min(2, this.level + (seconds > 0.15 ? 2 : 1))
        this.slow = 0
      } else if (this.fast >= 180) {
        this.level = Math.max(0, this.level - 1)
        this.fast = 0
      }
    } else {
      this.slow = this.fast = 0
    }
    return this.level
  }
}

/** Cap the longer axis without stretching a portrait viewport. */
export function stillDimensions(requested: number, aspect: number) {
  const width = Math.max(1, Math.min(requested, Math.round(4096 * aspect)))
  return { width, height: Math.max(1, Math.min(4096, Math.round(width / aspect))) }
}
