import { BoxGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { applyCommands, createDocument, evaluate, type ColliderInput, type Command } from '../core'
import { runSimulation } from './client'
import { collisionLines } from './debug'
import { extractMesh } from './mesh'
import { MAX_CONTACTS } from './schema'

function drop(colliders: ColliderInput[], height = 30, x = 0) {
  const commands: Command[] = [
    {
      op: 'create',
      node: { id: 'floor', name: 'Base', geometry: { kind: 'box', width: 100, depth: 100, height: 10 } },
    },
    { op: 'body', body: { targetId: 'floor', type: 'fixed', colliders, restitution: 0 } },
    {
      op: 'create',
      node: { id: 'ball', name: 'Ball', position: [x, 0, height], geometry: { kind: 'sphere', radius: 4 } },
    },
    {
      op: 'body',
      body: { targetId: 'ball', type: 'dynamic', colliders: [{ kind: 'sphere', radius: 4 }], restitution: 0 },
    },
  ]
  return applyCommands(createDocument(), commands)
}

describe('physical collider proxies', () => {
  it('bounds contact details and reports the full count even for overlapping compounds', async () => {
    const n = Math.ceil(Math.sqrt(MAX_CONTACTS + 1))
    const doc = drop(Array(n).fill({ kind: 'box', size: [100, 100, 10] }), 8.99)
    const dense = applyCommands(doc, [
      {
        op: 'body',
        body: { targetId: 'ball', type: 'dynamic', colliders: Array(n).fill({ kind: 'sphere', radius: 4 }) },
      },
    ])
    const report = await runSimulation(dense, { steps: 1 })
    expect(report.contactCount).toBe(n * n)
    expect(report.contacts).toHaveLength(MAX_CONTACTS)
    expect(report.truncated).toBe(true)
    expect(report.warnings.join(' ')).toContain(String(n * n))
  })
  it('uses the studio Z axis for cylinders and draws the same collision bounds', async () => {
    const doc = drop([{ kind: 'cylinder', height: 14, radius: 20 }])
    const positions = collisionLines(doc, evaluate(doc, 0).transforms)
    const floor = positions.slice(0, 72 * 6)
    expect(Math.max(...floor.filter((_, i) => i % 3 === 2))).toBeCloseTo(7)
    expect(Math.max(...floor.filter((_, i) => i % 3 === 1))).toBeCloseTo(20)
    const result = await runSimulation(doc, { steps: 120 })
    expect(result.states[1].position[2]).toBeCloseTo(11, 0)
    expect(result.contacts.some((c) => c.point && Math.abs(7 - c.point[2]) < 0.6 && c.active)).toBe(true)
  })

  it('preserves local offsets, rotated primitives and individual compound collider indexes', async () => {
    const doc = drop(
      [
        { kind: 'box', size: [40, 20, 10], offset: [-24, 0, 0] },
        { kind: 'box', size: [8, 20, 40], offset: [24, 0, 5], rotation: [0, 90, 0] },
      ],
      45,
      24,
    )
    const result = await runSimulation(doc, { steps: 120 })
    expect(result.states[1].position[2]).toBeCloseTo(13, 0)
    expect(result.contacts.some((c) => (c.a === 'floor' ? c.colliderA : c.colliderB) === 1)).toBe(true)
    const lines = collisionLines(doc, evaluate(doc, 0).transforms)
    expect(
      lines
        .slice(0, 12 * 6 * 2)
        .filter((_, i) => i % 3 === 2)
        .some((z) => Math.abs(z - 9) < 1e-6),
    ).toBe(true)
  })

  it('builds a fixed mesh from nested source instances without importing the live display pose', async () => {
    const doc = drop([{ kind: 'mesh' }], 45, 30)
    const parent = new Group(),
      solid = new Group()
    // A translated viewport anchor is external to the source geometry.
    parent.position.set(0, 100, 300)
    parent.add(solid)
    solid.rotation.x = Math.PI / 2
    solid.scale.setScalar(1000)
    const geometry = new BoxGeometry(0.04, 0.01, 0.04)
    const instances = new InstancedMesh(geometry, new MeshBasicMaterial(), 2)
    instances.setMatrixAt(0, new Matrix4().makeTranslation(-0.03, 0.005, 0))
    instances.setMatrixAt(1, new Matrix4().makeTranslation(0.03, 0.005, 0))
    solid.add(instances)
    parent.updateMatrixWorld(true)
    const source = geometry.attributes.position.array.slice()
    try {
      const lookup = (id: string) => (id === 'floor' ? solid : undefined)
      await expect(runSimulation(doc, { steps: 120 })).rejects.toThrow('Missing geometry')
      const result = await runSimulation(doc, { steps: 120, solid: lookup })
      expect(result.states[1].position[2]).toBeCloseTo(14, 0)
      expect(result.contacts.some((c) => c.active && c.point && Math.abs(c.point[2] - 10) < 0.5)).toBe(true)
      const lines = collisionLines(doc, evaluate(doc, 0).transforms, lookup)
      expect(
        lines
          .slice(0, 24 * 18)
          .filter((_, i) => i % 3 === 2)
          .every((z) => z < 10.01 && z > -0.01),
      ).toBe(true)
      expect(geometry.attributes.position.array).toEqual(source)
      expect(() => extractMesh(solid, 16)).toThrow('triangles')
    } finally {
      geometry.dispose()
      instances.material.dispose()
      instances.dispose()
    }
  })

  it('supports reflected and non-indexed triangles and rejects malformed geometry', () => {
    const geometry = new BoxGeometry(10, 20, 5).toNonIndexed()
    const mirrored = new Mesh(geometry, new MeshBasicMaterial())
    mirrored.scale.x = -1
    try {
      const result = extractMesh(mirrored)
      expect(Array.from(result.indices.slice(0, 3))).toEqual([0, 2, 1])
      const p = new Vector3().fromArray(result.vertices)
      expect(p.x).toBeCloseTo(-5)
      geometry.attributes.position.setX(1, Number.NaN)
      expect(() => extractMesh(mirrored)).toThrow('vertex')
    } finally {
      geometry.dispose()
      mirrored.material.dispose()
    }
  })

  it('retains a fast sphere on a thin fixed rail using continuous collision detection', async () => {
    const doc = applyCommands(drop([{ kind: 'box', size: [40, 40, 1] }], 25), [
      {
        op: 'body',
        body: {
          targetId: 'ball',
          type: 'dynamic',
          colliders: [{ kind: 'sphere', radius: 4 }],
          restitution: 0,
          ccd: true,
          linearVelocity: [0, 0, -12_000],
        },
      },
    ])
    const result = await runSimulation(doc, { steps: 30 })
    expect(result.states[1].position[2]).toBeGreaterThan(3.9)
    expect(result.contactCount).toBeGreaterThan(0)
  })
})
