// Conservative exclusions in the local reference-machine coordinates, mm.
// Eight trucks use measured boxes, the bucket wheel uses a broad cylinder.
// A positive value means the point clears at least one separating axis.
export function crawlerGap(x: number, y: number) {
  const a = Math.abs(y)
  return Math.max(
    Math.abs(Math.abs(x) - 13000) - 8705.5,
    Math.min(Math.abs(a - 12000), Math.abs(a - 19400)) - 3294,
  )
}
export function wheelGap(x: number, y: number, z: number) {
  return Math.max(Math.abs(y + 5800) - 7800, Math.hypot(x - 86400, z - 14433) - 13046)
}
