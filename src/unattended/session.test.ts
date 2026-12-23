import { describe, expect, it, vi } from 'vitest'
import { parseHosts, targetName, Unattended } from './session'

const named = (name: string) => Object.assign(Error(name), { name })
function folder(files: Record<string, string> = {}) {
  const disk = new Map(Object.entries(files).map(([k, v]) => [k, new Blob([v])]))
  const state = { permission: 'granted' as PermissionState, fail: undefined as Error | undefined }
  const handle = {
    name: 'assets',
    queryPermission: async () => state.permission,
    async getFileHandle(name: string, { create = false } = {}) {
      if (!disk.has(name)) {
        if (!create) throw named('NotFoundError')
        disk.set(name, new Blob())
      }
      return {
        name,
        getFile: async () => disk.get(name)!,
        async createWritable() {
          let pending = new Blob()
          return {
            write: async (blob: Blob) => {
              if (state.fail) throw state.fail
              pending = blob
            },
            close: async () => void disk.set(name, pending),
            abort: async () => {},
          }
        },
      }
    },
    removeEntry: async (name: string) => void disk.delete(name),
  }
  const log = async () => JSON.parse(await [...disk].find(([k]) => /^kinetic-session/.test(k))![1].text())
  return { disk, state, log, handle: handle as unknown as FileSystemDirectoryHandle }
}
const result = (name?: string) => ({
  blob: new Blob(['new']),
  filename: 'Crate - motion.glb',
  name,
  project: 'Crate',
  projectId: 'p',
  sha256: 'abc',
})

describe('unattended session', () => {
  it('denies every action until the owner starts it and again after it stops', async () => {
    const s = new Unattended(() => {})
    await expect(s.save(result())).rejects.toMatchObject({ code: 'permission' })
    expect(() => s.permit('https://a.example/x.glb')).toThrow(/No unattended session/)
    const f = folder()
    await s.start(f.handle, ['a.example'])
    await expect(s.start(f.handle, [])).rejects.toMatchObject({ code: 'conflict' })
    const { signal } = s
    s.stop()
    expect(signal.aborted).toBe(true)
    await expect(s.save(result())).rejects.toMatchObject({ code: 'permission' })
    expect(s.status()).toMatchObject({ active: false, ended: 'Stopped by the owner.' })
    await vi.waitFor(async () => expect((await f.log()).ended.reason).toBe('Stopped by the owner.'))
  })

  it('starts for a host with no sites, and writes a log only with the first entry', async () => {
    const f = folder()
    const s = new Unattended(() => {})
    s.startFromHost(f.handle)
    expect(s.status()).toMatchObject({ active: true, startedBy: 'host', sites: [], folder: 'assets' })
    expect(() => s.permit('https://a.example/x.glb')).toThrow(/No sites are permitted/)
    expect(f.disk.size).toBe(0)
    await s.save(result('crate'))
    expect(await f.log()).toMatchObject({ entries: [{ kind: 'save', name: 'crate.glb' }] })
    s.stop()
    await vi.waitFor(async () => expect((await f.log()).ended).toBeTruthy())
    expect(f.disk.size).toBe(2)
  })

  it('keeps existing files and records each save', async () => {
    const f = folder({ 'crate.glb': 'old' })
    const s = new Unattended(() => {})
    await s.start(f.handle, [])
    const saved = await Promise.all([s.save(result('crate')), s.save(result('crate.glb'))])
    expect(saved.map((r) => r.name)).toEqual(['crate 2.glb', 'crate 3.glb'])
    expect(await f.disk.get('crate.glb')!.text()).toBe('old')
    expect(await f.disk.get('crate 2.glb')!.text()).toBe('new')
    expect(await f.log()).toMatchObject({
      entries: [{ kind: 'save', name: 'crate 2.glb', bytes: 3, sha256: 'abc' }, { name: 'crate 3.glb' }],
    })
  })

  it('takes the next number when another window reserves the name first', async () => {
    const f = folder()
    const open = f.handle.getFileHandle.bind(f.handle)
    f.handle.getFileHandle = async (name, options) => {
      if (name === 'crate.glb' && options?.create) throw named('NoModificationAllowedError')
      return open(name, options)
    }
    const s = new Unattended(() => {})
    s.startFromHost(f.handle)
    expect(await s.save(result('crate'))).toMatchObject({ name: 'crate 2.glb' })
    expect(s.active).toBe(true)
  })

  it('leaves no partial file and ends when the browser withdraws access', async () => {
    const f = folder()
    const s = new Unattended(() => {})
    await s.start(f.handle, [])
    f.state.fail = named('QuotaExceededError')
    await expect(s.save(result('crate'))).rejects.toMatchObject({ name: 'QuotaExceededError' })
    expect(f.disk.has('crate.glb')).toBe(false)
    expect(s.active).toBe(true)
    f.state.permission = 'prompt'
    await expect(s.save(result('crate'))).rejects.toMatchObject({ code: 'permission' })
    expect(s.active).toBe(false)
  })

  it('accepts a file name, never a path, type or reserved name', () => {
    expect(targetName('A - bundle.zip', 'hero.zip')).toEqual({ stem: 'hero', ext: '.zip' })
    expect(targetName('A.kinetic.json', 'hero')).toEqual({ stem: 'hero', ext: '.kinetic.json' })
    expect(targetName('A.glb', 'hero.exe')).toEqual({ stem: 'hero.exe', ext: '.glb' })
    for (const name of ['../x', 'a/b', 'a\\b', 'C:x', 'con', 'nul.txt', '.hidden', 'x'.repeat(101)])
      expect(() => targetName('A.glb', name), name).toThrow()
  })

  it('permits exact sites over https and keeps query strings out of the record', async () => {
    expect(parseHosts('Assets.example.com, https://b.example/\nb.example')).toEqual([
      'assets.example.com',
      'b.example',
    ])
    for (const bad of [
      'localhost',
      '127.0.0.1',
      '*.example.com',
      'a.example:8080',
      'a.example/x',
      'http://a.example',
    ])
      expect(() => parseHosts(bad), bad).toThrow()
    const s = new Unattended(() => {})
    await s.start(folder().handle, ['a.example'])
    expect(s.permit('https://a.example/x.glb?token=secret#y')).toEqual({
      url: 'https://a.example/x.glb?token=secret',
      host: 'a.example',
      record: 'https://a.example/x.glb',
    })
    for (const bad of [
      'http://a.example/x',
      'https://u:p@a.example/x',
      'https://a.example:444/x',
      'https://sub.a.example/x',
      'https://a.example.evil.test/x',
      '/x.glb',
    ])
      expect(() => s.permit(bad), bad).toThrow()
  })
})
