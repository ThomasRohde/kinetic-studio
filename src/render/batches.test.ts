import { expect, it, vi } from 'vitest'
import * as T from 'three'
import { PreviewBatches } from './batches'
import { focusDepth, writeLens } from './lens'
import { SurfacePool } from './surfaces'

it('resolves fine brass lines without cutting through foreground parts as the assembly folds', () => {
  const group = new T.Group(),
    cam = new T.PerspectiveCamera()
  const mesh = new T.Mesh(new T.BoxGeometry(1, 2, 3))
  group.scale.set(1, 2, 3)
  group.add(mesh)
  writeLens(cam, { position: [0, -800, 0], target: [0, 0, 0], fov: 35, projection: 'perspective' }, 1)
  const original = cam.near
  group.updateMatrixWorld(true)
  focusDepth(cam, group, 800)
  expect(cam.near).toBe(8)
  group.position.y = -797
  group.updateMatrixWorld(true)
  focusDepth(cam, group, 800)
  expect(cam.near).toBeCloseTo(0.5)
  group.rotation.x = Math.PI / 4
  group.updateMatrixWorld(true)
  focusDepth(cam, group, 800)
  expect(cam.near).toBe(original)
})

const layout = () => {
  const root = new T.Group(),
    scene = new T.Scene().add(root)
  const mesh = new T.Mesh(new T.BoxGeometry(1, 2, 3), new T.MeshStandardMaterial())
  mesh.castShadow = mesh.receiveShadow = true
  const parts = Array.from({ length: 30 }, (_, i) => {
    const o = mesh.clone()
    o.position.set(i * 2, 0, 0)
    root.add(o)
    return o
  })
  const pass = new PreviewBatches()
  root.updateMatrixWorld(true)
  const paint = (read: (batch?: T.InstancedMesh) => void, gen = 0) =>
    pass.paint(scene, root, gen, () => {
      let item: T.InstancedMesh | undefined
      scene.traverseVisible((o) => {
        if (o instanceof T.InstancedMesh) item = o
      })
      read(item)
    })
  return { scene, pass, parts, root, paint }
}

it('keeps draw buffers separate from editable solids and disposes them after replacement', () => {
  const { scene, pass, root, parts, paint } = layout()
  const hidden = parts[0],
    transparent = parts[1],
    lens = parts[2]
  hidden.visible = false
  transparent.material = new T.MeshStandardMaterial({ transparent: true, opacity: 0.6 })
  lens.material = new T.MeshPhysicalMaterial({ transmission: 0.8 })
  let id: number | undefined
  const dispose = vi.fn()
  paint((draw) => {
    expect(draw?.count).toBe(27)
    expect(draw?.castShadow).toBe(true)
    expect(draw?.receiveShadow).toBe(true)
    expect(parts[3].visible).toBe(false)
    expect(transparent.visible && lens.visible).toBe(true)
    id = draw?.id
    draw?.addEventListener('dispose', dispose)
  })
  expect(hidden.visible).toBe(false)
  expect(parts[3].visible).toBe(true)
  expect(scene.children).toEqual([root])
  parts[3].position.z = 4
  root.updateMatrixWorld(true)
  paint((draw) => {
    expect(draw?.id).toBe(id)
    const m = new T.Matrix4()
    draw!.getMatrixAt(0, m)
    expect(m.equals(parts[3].matrixWorld)).toBe(true)
  })
  expect(dispose).not.toHaveBeenCalled()
  for (const p of parts.slice(8)) p.visible = false
  paint((draw) => expect(draw).toBeUndefined(), 1)
  expect(dispose).toHaveBeenCalledOnce()
  expect(parts[8].visible).toBe(false)
  pass.dispose()
})

it('preserves ordinary rendering for sheared poses and restores identity after an interrupted render', () => {
  const { scene, pass, root, parts, paint } = layout()
  const parent = new T.Group()
  root.add(parent)
  parent.add(parts[5])
  parent.scale.set(2, 1, 1)
  parts[5].rotation.z = 0.4
  root.updateMatrixWorld(true)
  paint((draw) => expect(draw).toBeUndefined())
  expect(parts.every((p) => p.visible)).toBe(true)
  parent.scale.set(2, 2, 1)
  root.updateMatrixWorld(true)
  expect(() =>
    paint((draw) => {
      expect(draw?.count).toBe(30)
      throw Error('interrupted')
    }),
  ).toThrow('interrupted')
  expect(scene.children).toEqual([root])
  expect(parts.every((p) => p.visible)).toBe(true)
  pass.dispose()
})

it('draws large rigid selections at the exact resolved world pose, falling back atomically on shear', () => {
  const { scene, pass, root, parts, paint } = layout()
  const overlay = new T.Group()
  scene.add(overlay)
  const group = new T.Group()
  root.add(group)
  const material = new T.MeshPhysicalMaterial({ transmission: 0.9 })
  const glass = Array.from({ length: 240 }, (_, i) => {
    const pane = new T.Mesh(parts[0].geometry, material)
    pane.position.x = i
    group.add(pane)
    return pane
  })
  group.position.set(6, 7, 9)
  group.scale.set(2, 1, 1)
  root.updateMatrixWorld(true)
  let retained: T.Object3D | undefined
  const verify = () => {
    scene.updateMatrixWorld(true)
    expect(scene.children).not.toContain(root)
    let i = 0
    scene.traverseVisible((o) => {
      if (!(o instanceof T.Mesh) || o instanceof T.InstancedMesh) return
      expect(o.material).toBe(material)
      expect(o.matrixWorld.equals(glass[i].matrixWorld)).toBe(true)
      expect(o).not.toBe(glass[i])
      if (i === 0) {
        if (retained) expect(o).toBe(retained)
        retained = o
      }
      i++
    })
    expect(i).toBe(glass.length)
  }
  paint(verify)
  group.rotation.set(0.7, 0.4, 0.3)
  root.updateMatrixWorld(true)
  expect(() =>
    paint(() => {
      verify()
      throw Error('interrupt')
    }),
  ).toThrow('interrupt')
  expect(scene.children).toEqual([root, overlay])
  expect(root.parent).toBe(scene)
  group.add(parts[4])
  parts[4].rotation.z = 0.21
  root.updateMatrixWorld(true)
  paint((draw) => {
    expect(scene.children).toContain(root)
    expect(draw).toBeUndefined()
    expect(parts[4].visible).toBe(true)
  })
  pass.dispose()
})

it('retains the depth mask and exact selected sources across instancing, exceptions and replacement', () => {
  const { root, pass, parts, paint } = layout()
  for (let i = 0; i < 270; i++) {
    const p = parts[0].clone()
    p.position.x = parts.length * 2
    root.add(p)
    parts.push(p)
  }
  const glass = new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial({ transparent: true }))
  root.add(glass)
  root.updateMatrixWorld(true)
  const finish = parts[0].material
  const shade = new T.MeshStandardMaterial({ color: 0 })
  const focused = new T.MeshStandardMaterial()
  let group!: T.InstancedMesh
  paint((draw) => {
    group = draw!
  })
  for (const p of parts) p.material = shade
  parts[9].material = focused
  parts[11].material = focused
  expect(() =>
    pass.mask(root, 0, shade, (layer) => {
      expect(layer).not.toBe(root)
      expect(layer.children).toEqual([glass, parts[9], parts[11], group])
      expect(group.count).toBe(298)
      expect(group.material).toBe(shade)
      const m = new T.Matrix4()
      group.getMatrixAt(10, m)
      expect(m.equals(parts[12].matrixWorld)).toBe(true)
      throw Error('interrupted mask')
    }),
  ).toThrow('interrupted mask')
  expect(group.material).toBe(finish)
  expect(group.count).toBe(300)
  expect(parts.every((p) => p.visible && p.parent === root)).toBe(true)
  for (const p of parts) p.material = finish
  paint((draw) => {
    const m = new T.Matrix4()
    draw!.getMatrixAt(10, m)
    expect(m.equals(parts[10].matrixWorld)).toBe(true)
  })
  pass.mask(root, 1, shade, (layer) => expect(layer).toBe(root))
  pass.dispose()
})

it('can reuse an identical immutable finish without linking the underlying documents', async () => {
  const active = new SurfacePool(),
    next = new SurfacePool()
  const part = new T.Group(),
    signal = new AbortController().signal
  const copper = { color: '#c88358', roughness: 0.2, metalness: 0.8 }
  const a = await active.bind('a', part, copper, signal, active)
  const b = await active.bind('b', part, { ...copper }, signal, active)
  expect(a.finish).toBe(b.finish)
  const changed = await next.bind('a', part, { ...copper, roughness: 0.52 }, signal, active)
  const retained = await next.bind('b', part, copper, signal, active)
  active.dispose(next)
  expect(changed.finish).not.toBe(retained.finish)
  expect(retained.finish?.roughness).toBe(0.2)
  expect(changed.finish?.roughness).toBe(0.52)
  next.dispose()
})

it('borrows dynamic branches without instancing, flattening or losing a later LOD', () => {
  const { scene, root, parts, pass } = layout()
  for (let i = 0; i < 260; i++) root.add(parts[0].clone())
  const carrier = new T.Group()
  carrier.position.set(1, 2, 3)
  root.add(carrier)
  const frame = new T.Group()
  carrier.add(frame)
  const variants = [parts[0].clone(), parts[0].clone(), parts[0].clone()]
  frame.add(...variants)
  const bones = new T.SkinnedMesh()
  frame.add(bones)
  variants[0].visible = false
  root.updateMatrixWorld(true)
  for (const first of [false, true]) {
    variants[0].visible = first
    pass.paint(
      scene,
      root,
      1,
      () => {
        scene.updateMatrixWorld()
        const seen: T.Mesh[] = []
        scene.traverseVisible((o) => {
          if (o instanceof T.Mesh) seen.push(o)
        })
        expect(seen).toContain(bones)
        expect(seen.includes(variants[0])).toBe(first)
        expect(seen.find((o) => o instanceof T.InstancedMesh)?.count).toBe(290)
        expect(bones.getWorldPosition(new T.Vector3()).toArray()).toEqual([1, 2, 3])
      },
      [{ frame }],
    )
    expect(frame.parent).toBe(carrier)
    expect(scene.children).toEqual([root])
  }
  pass.dispose()
})
