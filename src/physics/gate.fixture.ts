import type { Command, Vec3 } from '../core/schema'

/** Reproducible editor and WebMCP acceptance scene. No runtime imports, body
 * teleports or authored marble tracks. All poses follow from public inputs. */
export function gateFixture(obstructed = false): Command[] {
  const commands: Command[] = [
    { op: 'rename', name: 'Gravity · Release gate' },
    { op: 'timeline', patch: { duration: 3, fps: 30, loop: true } },
    { op: 'physics', patch: { enabled: true, hz: 120, gravity: [0, 0, -9810] } },
    {
      op: 'camera',
      patch: { position: [100, -530, 235], target: [0, 0, 52], projection: 'perspective', fov: 36 },
    },
    { op: 'lighting', patch: { intensity: 1, azimuth: 35, background: '#182532', shadows: true } },
  ]
  function box(
    id: string,
    name: string,
    position: Vec3,
    size: Vec3,
    color: string,
    rotation: Vec3 = [0, 0, 0],
    type: 'fixed' | 'kinematic' = 'fixed',
  ) {
    const [width, depth, height] = size
    commands.push(
      {
        op: 'create',
        node: {
          id,
          name,
          position,
          rotation,
          geometry: { kind: 'box', width, depth, height },
          material: { color, roughness: 0.31, metalness: type === 'kinematic' ? 0.23 : 0.74 },
        },
      },
      {
        op: 'body',
        body: { targetId: id, type, colliders: [{ kind: 'box', size }], friction: 0.6, restitution: 0 },
      },
    )
  }
  box('ramp', 'Brass incline', [0, 0, 50], [360, 40, 6], '#c38b44', [0, 7, 0])
  box('gate', 'Release gate', [0, 0, 68], [6, 40, 32], '#da4933', [0, 0, 0], 'kinematic')
  box('stop', 'End stop', [148, 0, 46], [6, 40, 32], '#536879')
  if (obstructed) box('barrier', 'Obstruction', [64, 0, 50], [8, 40, 30], '#bb4533')
  commands.push(
    {
      op: 'create',
      node: {
        id: 'ball',
        name: 'Blue marble',
        geometry: { kind: 'sphere', radius: 8 },
        position: [-130, 0, 78],
        material: { color: '#2086cd', roughness: 0.16, metalness: 0.18 },
      },
    },
    {
      op: 'body',
      body: {
        targetId: 'ball',
        type: 'dynamic',
        mass: 0.012,
        friction: 0.6,
        restitution: 0,
        colliders: [{ kind: 'sphere', radius: 8 }],
      },
    },
    {
      op: 'motion',
      motion: {
        id: 'release',
        targetId: 'gate',
        kind: 'keys',
        axis: 'z',
        property: 'position',
        keys: [
          { time: 1.15, value: 68, interpolation: 'smooth' },
          { time: 1.5, value: 96 },
        ],
      },
    },
  )
  return commands
}
