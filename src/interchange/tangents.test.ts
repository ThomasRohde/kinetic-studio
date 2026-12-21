import * as T from 'three'
import { expect, it } from 'vitest'
import { normalCharts, tangentChart } from './tangents'
import type { Piece } from './geometry'

function plate(mirrored = false) {
  const g = new T.BufferGeometry()
  // Adjacent CCW triangles with two shared vertices and opposite UV
  // orientations when mirrored. Blue screenprint on the fourth corner.
  g.setAttribute('position', new T.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0], 3))
  g.setAttribute('normal', new T.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3))
  g.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 1, 0, 0, 1, ...(mirrored ? [0, 0] : [1, 1])], 2))
  g.setAttribute('color', new T.Uint8BufferAttribute([255, 0, 0, 0, 255, 0, 0, 255, 255, 0, 0, 255], 3, true))
  g.setIndex([0, 1, 2, 2, 1, 3])
  return g
}
function valid(g: T.BufferGeometry) {
  const { tangent, normal } = g.attributes
  expect(tangent.count).toBe(normal.count)
  for (let i = 0; i < tangent.count; i++) {
    const t = new T.Vector3().fromBufferAttribute(tangent, i)
    expect(t.length()).toBeCloseTo(1, 6)
    expect(t.dot(new T.Vector3().fromBufferAttribute(normal, i))).toBeCloseTo(0, 6)
    expect(Math.abs(tangent.getW(i))).toBe(1)
  }
}
it('uses glTF handedness for top-origin maps and keeps an intact index', () => {
  const g = plate(),
    u = tangentChart(g)
  valid(u)
  expect(u.index).toBe(g.index)
  expect(u.attributes.position).toBe(g.attributes.position)
  expect(g.attributes.tangent).toBeUndefined()
  // The sign matches Studio's negative green scale with derivative TBN.
  expect(Array.from(u.attributes.tangent.array).slice(0, 4)).toEqual([1, 0, 0, -1])
  const f = tangentChart(g.toNonIndexed())
  expect(f.index).toBeNull()
  valid(f)
})
it('duplicates only conflicting corners without changing vertex attributes, order or colors', () => {
  const g = plate(true),
    u = tangentChart(g)
  valid(u)
  expect(u.attributes.position.count).toBe(6)
  expect(u.attributes.color.normalized).toBe(true)
  expect(u.attributes.color.array).toBeInstanceOf(Uint8Array)
  for (let i = 0; i < 6; i++) {
    const a = g.index!.getX(i),
      b = u.index!.getX(i)
    for (const [name, attr] of Object.entries(g.attributes))
      for (let j = 0; j < attr.itemSize; j++)
        expect(u.attributes[name].getComponent(b, j)).toBe(attr.getComponent(a, j))
    expect(u.attributes.tangent.getW(b)).toBe(i < 3 ? -1 : 1)
  }
})
it('supplies a finite, perpendicular fallback for collapsed projected charts and unused vertices', () => {
  const g = plate()
  g.setIndex([0, 1, 2])
  g.attributes.uv.array.fill(0)
  for (let i = 0; i < 4; i++) g.attributes.normal.setXYZ(i, 1, 0, 0)
  valid(tangentChart(g))
  g.deleteAttribute('uv')
  expect(() => tangentChart(g)).toThrow('UV coordinates')
})
it('shares tangent data across linked regions while unmapped users retain the original', async () => {
  const geometry = plate()
  const make = (mapped: boolean): Piece => ({
    geometry,
    owner: 'rim',
    name: 'Rim',
    local: new T.Matrix4(),
    cast: true,
    receive: true,
    material: new T.MeshStandardMaterial({ normalMap: mapped ? new T.Texture() : null }),
  })
  const pieces = [make(true), make(false), make(true)]
  pieces[0].material.normalScale.set(0.72, -0.72)
  const abort = new AbortController()
  const [a, b, c] = await normalCharts(pieces, abort.signal)
  expect(a.geometry).toBe(c.geometry)
  expect(a.material.normalScale.toArray()).toEqual([0.72, 0.72])
  expect(pieces[0].material.normalScale.toArray()).toEqual([0.72, -0.72])
  expect(a.material.normalMap).toBe(pieces[0].material.normalMap)
  expect(a.geometry).not.toBe(geometry)
  expect(b.geometry).toBe(geometry)
  abort.abort()
  await expect(normalCharts(pieces, abort.signal)).rejects.toMatchObject({ name: 'AbortError' })
})
