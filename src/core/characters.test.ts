import { test, expect } from 'vitest'
import {
  applyCommands as edit,
  createDocument,
  parseDocument,
  serializeDocument,
  SceneStore,
  type SceneDocument,
  type Command,
} from './index'
import { impact } from './impact'
import { characterVariant, definitions, type Character } from '../living/characters'
import type { Person } from '../living/people/schema'

const scene = edit(createDocument(), [
  { op: 'create', node: { id: 'bay', name: 'Bay' } },
  {
    op: 'create',
    node: { id: 'deck', name: 'Service deck', parentId: 'bay', living: { kind: 'mechanism', options: {} } },
  },
  {
    op: 'create',
    node: {
      id: 'lin',
      parentId: 'bay',
      name: 'Lin',
      living: {
        kind: 'person',
        mechanismId: 'deck',
        options: { height: 1712, action: 'operator', suit: '#8c5612', jaw: 0.97, helmet: false },
      },
    },
  },
])
const lin = scene.nodes[2]
const linked = edit(scene, characterVariant(scene, lin, 'guest'))
const actor = (doc: SceneDocument, id: string) => doc.nodes.find((n) => n.id === id)!.living as Character
function change(doc: SceneDocument, id: string, p: Partial<Person>, definition: string | undefined): Command {
  const old = actor(doc, id)
  return { op: 'update', id, patch: { living: { ...old, definition, options: { ...old.options, ...p } } } }
}
test('a neutral variant inherits the definition and keeps its own performance, rig, contacts and clothing', async () => {
  expect(actor(linked, 'guest')).toMatchObject({
    definition: 'Lin',
    options: { action: 'rest', height: 1712, helmet: false, suit: '#8c5612', jaw: 0.97 },
  })
  expect(actor(linked, 'guest').mechanismId).toBeUndefined()
  expect(linked.selection).toEqual(['guest'])
  const store = new SceneStore(linked)
  const before = store.getSnapshot()
  const after = await store.apply([
    change(
      linked,
      'guest',
      {
        height: 1800,
        skin: '#7e3912',
        hairstyle: 'shaved',
        action: 'walk',
        suit: '#112233',
        helmet: true,
        rig: 'field',
      },
      'Lin',
    ),
  ])
  expect(actor(after, 'lin')).toMatchObject({
    definition: 'Lin',
    mechanismId: 'deck',
    options: {
      action: 'operator',
      height: 1800,
      skin: '#7e3912',
      hairstyle: 'shaved',
      rig: 'standard',
      helmet: false,
      suit: '#8c5612',
    },
  })
  expect(actor(after, 'guest').options).toMatchObject({
    rig: 'field',
    suit: '#112233',
    helmet: true,
    action: 'walk',
  })
  expect(after.nodes[1]).toBe(before.nodes[1])
  await store.undo()
  expect(actor(store.getSnapshot(), 'lin')).toEqual(actor(linked, 'lin'))
  await store.redo()
  const reopened = parseDocument(serializeDocument(store.getSnapshot()))
  expect(definitions(reopened).get('Lin')?.length).toBe(2)
  expect(actor(reopened, 'guest').options.height).toBe(1800)
  const solo = edit(reopened, [change(reopened, 'guest', { height: 1690 }, undefined)])
  expect(actor(solo, 'lin').options.height).toBe(1800)
  expect(actor(solo, 'guest').options.height).toBe(1690)
  expect(actor(solo, 'guest').definition).toBeUndefined()
  const back = edit(solo, [change(solo, 'guest', {}, 'Lin')])
  expect(actor(back, 'guest').options.height).toBe(1800)
  expect(actor(back, 'guest').options.suit).toBe('#112233')
  const deleted = edit(back, [{ op: 'remove', id: 'lin' }])
  expect(actor(deleted, 'guest').options.height).toBe(1800)
  expect(definitions(deleted).get('Lin')?.length).toBe(1)
})
test('variant creation is atomic and untrusted snapshots cannot contain conflicting named bodies', () => {
  const broken = JSON.parse(serializeDocument(linked))
  broken.nodes.find((n: { id: string }) => n.id === 'guest').living.options.height = 1912
  expect(() => parseDocument(broken)).toThrow(/Inconsistent/)
  expect(() => edit(scene, characterVariant(scene, lin, 'deck'))).toThrow(/already exists/)
  expect(actor(scene, 'lin').definition).toBeUndefined()
  const after = edit(linked, [change(linked, 'guest', { suit: '#fae002' }, 'Lin')])
  expect(after.nodes[2]).toBe(linked.nodes[2])
  expect(impact(after, [{ kind: 'node', id: 'lin' }]).uses.some((e) => e.from.id === 'guest')).toBe(true)
})
test('assembly copies use their own valve and refuse unsupported reflections and bare living masters', () => {
  const copy = edit(linked, [
    { op: 'defineAssembly', id: 'platform', rootId: 'bay' },
    { op: 'instantiate', id: 'second', definitionId: 'platform', position: [3500, 0, 0] },
  ])
  expect(actor(copy, 'second:lin').mechanismId).toBe('second:deck')
  expect(
    impact(copy, [{ kind: 'node', id: 'second:deck' }]).uses.some((e) => e.from.id === 'second:lin'),
  ).toBe(true)
  expect(actor(parseDocument(serializeDocument(copy)), 'second:lin').definition).toBe('Lin')
  const updated = edit(copy, [change(copy, 'guest', { height: 1691 }, 'Lin')])
  expect(actor(updated, 'second:lin').options.height).toBe(1691)
  expect(() =>
    edit(copy, [{ op: 'instantiate', id: 'third', definitionId: 'platform', mirror: 'x' }]),
  ).toThrow(/Mirrored/)
  expect(() => edit(scene, [{ op: 'defineAssembly', id: 'single', rootId: 'lin' }])).toThrow(/group/)
})
