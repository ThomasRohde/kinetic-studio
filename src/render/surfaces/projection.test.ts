import { describe, expect, it } from 'vitest'
import * as T from 'three'
import { millimetres } from '../assembly'
import { chartKey, project, textureTransform, type Chart } from './projection'

const signal = new AbortController().signal
const budget = 1024 * 1024

function meshOf(chart: Chart) {
  return chart.model.getObjectByProperty('isMesh', true) as T.Mesh<T.BufferGeometry>
}

function triangle() {
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute([0, 0, 0, 0.002, 0, 0, 0, 0, -0.004], 3))
  g.computeVertexNormals()
  const mesh = new T.Mesh(g)
  mesh.position.set(0.01, 0.02, -0.03)
  const scene = new T.Group().add(mesh)
  return { source: millimetres(scene), g }
}

describe('Component-local texture coordinates', () => {
  it.each([
    ['z', 10, -30],
    ['x', 30, -20],
    ['y', 10, -20],
  ] as const)('projects a translated GLB mesh in millimetres on %s', async (axis, u, v) => {
    const { source, g } = triangle()
    const chart = await project(source, { mode: 'planar', axis }, signal, budget)
    const result = meshOf(chart).geometry
    const uv = result.getAttribute('uv')
    expect(uv.getX(0)).toBeCloseTo(u)
    expect(uv.getY(0)).toBeCloseTo(v)
    expect(g.hasAttribute('uv')).toBe(false)
    expect(result.getAttribute('position').array).toEqual(g.getAttribute('position').array)
    expect(result.getAttribute('normal').array).toEqual(g.getAttribute('normal').array)
    chart.dispose()
  })

  it('pins the tile centre, respects millimetres and rotates the grain counterclockwise', () => {
    const { matrix } = textureTransform(
      { mode: 'planar', axis: 'z' },
      { mode: 'planar', size: [20, 40], rotation: 90, offset: [0.1, -0.2] },
    )
    const center = new T.Vector2().applyMatrix3(matrix)
    expect(center.toArray()).toEqual([0.6, 0.3])
    const up = new T.Vector2(0, -20).applyMatrix3(matrix).sub(center)
    expect(up.x).toBeCloseTo(1)
    expect(up.y).toBeCloseTo(0)
    const right = new T.Vector2(40, 0).applyMatrix3(matrix).sub(center)
    expect(right.x).toBeCloseTo(0)
    expect(right.y).toBeCloseTo(1)
  })

  it('keeps native UVs upright and reports the box fallback if any component has no UVs', async () => {
    const { source, g } = triangle()
    const requested = { mode: 'uv' } as const
    expect(chartKey(source, requested)).toBe(chartKey(source, { mode: 'box' }))
    const fallback = await project(source, requested, signal, budget)
    expect(textureTransform(fallback, requested).info).toMatchObject({
      mode: 'box',
      fallback: true,
      size: [50, 50],
    })
    fallback.dispose()
    g.setAttribute('uv', new T.Float32BufferAttribute([0.1, 0.2, 0.3, 0.4, 0.5, 0.6], 2))
    const native = await project(source, requested, signal, budget)
    expect(chartKey(source, requested)).not.toBe(chartKey(source, { mode: 'box' }))
    expect(meshOf(native).geometry).toBe(g)
    expect(native.bytes).toBe(0)
    const { matrix, info } = textureTransform(native, requested)
    expect(info).toMatchObject({ mode: 'uv', fallback: false, size: [1, 1] })
    expect(matrix.equals(new T.Matrix3())).toBe(true)
    expect(meshOf(native).geometry.getAttribute('uv').array).toEqual(g.getAttribute('uv').array)
    native.dispose()
  })

  it('splits a shared vertex across box faces without changing its shading normal', async () => {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], 3))
    g.setIndex([0, 1, 2, 0, 2, 3])
    g.computeVertexNormals()
    const source = new T.Group().add(new T.Mesh(g))
    const chart = await project(source, undefined, signal, budget)
    const copy = meshOf(chart).geometry
    expect(copy.getAttribute('position').count).toBe(6)
    expect(copy.getAttribute('uv').array).toEqual(
      new Float32Array([0, -0, 1, -0, 0, -1, 0, -0, 1, -0, 0, -1]),
    )
    for (let i = 0; i < 6; i++) {
      const expected = new T.Vector3().fromBufferAttribute(g.getAttribute('normal'), g.index!.getX(i))
      const actual = new T.Vector3().fromBufferAttribute(copy.getAttribute('normal'), copy.index!.getX(i))
      expect(actual.equals(expected)).toBe(true)
    }
    expect(g.index!.array).toEqual(new Uint16Array([0, 1, 2, 0, 2, 3]))
    chart.dispose()
  })

  it.each(['x', 'y', 'z'] as const)(
    'unwraps short arcs on %s and closes both rotated coordinates across the seam',
    async (axis) => {
      const g = new T.CylinderGeometry(10, 10, 40, 32)
      if (axis === 'z') g.rotateX(Math.PI / 2)
      if (axis === 'x') g.rotateZ(Math.PI / 2)
      const chart = await project(
        new T.Group().add(new T.Mesh(g)),
        { mode: 'cylindrical', axis },
        signal,
        budget,
      )
      const circumference = chart.circumference!
      expect(circumference).toBeCloseTo(20 * Math.PI)
      const copy = meshOf(chart).geometry,
        uv = copy.getAttribute('uv')
      // The first 64 triangles cover the barrel. The last 64 are flat end caps.
      for (let i = 0; i < 64 * 3; i += 3) {
        const u = [0, 1, 2].map((j) => uv.getX(copy.index!.getX(i + j)))
        expect(Math.max(...u) - Math.min(...u)).toBeCloseTo(circumference / 32, 4)
      }
      for (const mirror of [true, false]) {
        for (const rotation of [0, 32, 90, 138, -176]) {
          const { matrix, info } = textureTransform(chart, {
            mode: 'cylindrical',
            axis,
            mirror,
            size: [19, 31],
            rotation,
          })
          const p = new T.Vector2(0, 12).applyMatrix3(matrix)
          const delta = new T.Vector2(circumference, 12).applyMatrix3(matrix).sub(p)
          expect(delta.length()).toBeGreaterThanOrEqual(0.999)
          delta.toArray().forEach((v, i) => {
            expect(v).toBeCloseTo(info.turns![i])
            expect(Math.abs(info.turns![i] % (mirror ? 2 : 1))).toBe(0)
          })
        }
      }
      chart.dispose()
    },
  )

  it('rejects cancelled and oversize charts before they replace a source', async () => {
    const { source, g } = triangle()
    await expect(project(source, undefined, AbortSignal.abort(), budget)).rejects.toMatchObject({
      name: 'AbortError',
    })
    await expect(project(source, undefined, signal, 1)).rejects.toThrow('160 MiB')
    expect(g.hasAttribute('uv')).toBe(false)
  })
})
