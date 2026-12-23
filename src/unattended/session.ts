import { SceneError, invalid } from '../core/errors'
import type { Product } from '../production/jobs'

export const savable = ['glb', 'animated', 'game', 'project'] as const
export const canSave = (format: Product) => savable.some((f) => f === format)
type FolderHost = Window & {
  showDirectoryPicker?: (options: {
    id: string
    mode: 'readwrite'
    startIn?: string
  }) => Promise<FileSystemDirectoryHandle>
}
type Permission = { queryPermission?: (options: { mode: 'readwrite' }) => Promise<PermissionState> }
export const supportsFolder = () => typeof (window as FolderHost).showDirectoryPicker === 'function'
/** A host with a hidden window has nobody to choose a folder. It can supply one
 * with its tool registrar, before the page loads. No tool can reach this. */
export function hostFolder() {
  const host = (document as Document & { modelContext?: { outputFolder?: FileSystemDirectoryHandle } })
    .modelContext
  return typeof host?.outputFolder?.getFileHandle === 'function' ? host.outputFolder : undefined
}
/** Needs the click that opened it. No tool can reach this function. */
export const chooseFolder = () =>
  (window as FolderHost).showDirectoryPicker!({ id: 'kinetic-output', mode: 'readwrite' })

export type SessionEntry = {
  time: number
  kind: 'save' | 'import' | 'project'
  project: string
  projectId: string
  name: string
  revision?: number
  format?: string
  bytes?: number
  sha256?: string
  url?: string
  license?: string
}
type SaveRequest = Omit<SessionEntry, 'time' | 'kind' | 'name' | 'bytes'> & {
  blob: Blob
  filename: string
  name?: string
  signal?: AbortSignal
}
type Run = {
  folder: FileSystemDirectoryHandle
  hosts: string[]
  started: number
  abort: AbortController
  log: SessionEntry[]
  receipt?: FileSystemFileHandle
  host: boolean
  ended?: { time: number; reason: string }
}

/** Accept plain site names. Ports, paths, wildcards and raw addresses would
 * make the approved scope wider or harder to read than the list shows. */
export function parseHosts(text: string) {
  const hosts = new Set<string>()
  for (const raw of text.split(/[\s,;]+/).filter(Boolean)) {
    let host = ''
    try {
      const url = new URL(/^https:\/\//i.test(raw) ? raw : 'https://' + raw)
      if (url.pathname === '/' && !url.port && !url.search && !url.hash && !url.username && !url.password)
        host = url.hostname
    } catch {
      /* Reported below with the original entry. */
    }
    if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z](?:[a-z0-9-]*[a-z0-9])$/.test(host))
      invalid('“' + raw.slice(0, 80) + '” is not a site name. Use a form such as assets.example.com.')
    hosts.add(host)
  }
  if (hosts.size > 32) invalid('Permit up to 32 sites.')
  return [...hosts]
}

function split(filename: string) {
  const ext = /(?:\.kinetic\.json|\.[a-z0-9]{1,8})$/i.exec(filename)?.[0] ?? ''
  return { stem: filename.slice(0, filename.length - ext.length), ext }
}
/** A caller can choose a file name, never a folder or a file type. */
export function targetName(filename: string, requested?: string) {
  const { stem, ext } = split(filename)
  let name = requested?.trim() ?? stem
  if (requested && name.toLowerCase().endsWith(ext.toLowerCase())) name = name.slice(0, -ext.length)
  if (requested && !/^[\p{L}\p{N}_][\p{L}\p{N}\-_. ]{0,99}$/u.test(name))
    invalid('Use a file name of 1–100 letters, digits, spaces, dots, dashes or underscores. No folders.')
  name = name.replace(/^[. ]+|[. ]+$/g, '')
  if (!name || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name))
    invalid('This file name is reserved. Choose another name.')
  return { stem: name, ext }
}
const missing = (error: unknown) => error instanceof Error && error.name === 'NotFoundError'
async function occupied(folder: FileSystemDirectoryHandle, name: string) {
  try {
    await folder.getFileHandle(name)
    return true
  } catch (error) {
    if (missing(error)) return false
    // A folder already has this name.
    if (error instanceof Error && error.name === 'TypeMismatchError') return true
    throw error
  }
}
async function put(handle: FileSystemFileHandle, blob: Blob, signal?: AbortSignal) {
  const writer = await handle.createWritable()
  try {
    signal?.throwIfAborted()
    await writer.write(blob)
    signal?.throwIfAborted()
    // Bytes stay in the browser's swap file until close succeeds.
    await writer.close()
  } catch (error) {
    await writer.abort().catch(() => {})
    throw error
  }
  if ((await handle.getFile()).size !== blob.size)
    throw Error('The saved file size differs from the result. Check the disk and save it again.')
}
async function create(
  folder: FileSystemDirectoryHandle,
  { stem, ext }: { stem: string; ext: string },
  blob: Blob,
  signal?: AbortSignal,
) {
  for (let n = 1; n < 1000; n++) {
    signal?.throwIfAborted()
    const name = stem + (n > 1 ? ' ' + n : '') + ext
    if (await occupied(folder, name)) continue
    // Another program can take the name between these two calls. The folder of
    // a hidden window reports it. In another folder, the file is not empty.
    const handle = await folder.getFileHandle(name, { create: true }).catch((error) => {
      if (error instanceof Error && error.name === 'NoModificationAllowedError') return
      throw error
    })
    if (!handle || (await handle.getFile()).size) continue
    try {
      await put(handle, blob, signal)
    } catch (error) {
      // Remove only the empty placeholder that this call created.
      const left = await handle.getFile().catch(() => undefined)
      if (left?.size === 0) await folder.removeEntry(name).catch(() => {})
      throw error
    }
    return handle
  }
  invalid('This folder already has 999 files with that name. Choose another name.')
}

/** One owner-approved run in this tab. The folder handle, sites and log stay
 * in memory, so a reload ends the approval. Only the editor can start it. */
export class Unattended {
  private run?: Run
  private serial: Promise<unknown> = Promise.resolve()
  warning = ''
  constructor(private notify: () => void) {}
  get active() {
    return !!this.run && !this.run.ended
  }
  get current(): Readonly<Pick<Run, 'hosts' | 'started' | 'log' | 'ended'>> | undefined {
    return this.run
  }
  get folderName() {
    return this.run?.folder.name
  }
  /** A window that a host opened only to look at a model needs no log file. */
  startFromHost(folder: FileSystemDirectoryHandle) {
    this.run = { folder, hosts: [], started: Date.now(), abort: new AbortController(), log: [], host: true }
    this.notify()
  }
  async start(folder: FileSystemDirectoryHandle, hosts: string[]) {
    if (this.active) throw new SceneError('conflict', 'An unattended session is active. Stop it first.')
    const run: Run = {
      folder,
      hosts,
      started: Date.now(),
      abort: new AbortController(),
      log: [],
      host: false,
    }
    this.warning = ''
    // Writing the first receipt proves access while the owner is still here.
    run.receipt = await this.firstReceipt(run)
    if (this.active) throw new SceneError('conflict', 'An unattended session is active. Stop it first.')
    this.run = run
    this.notify()
  }
  private firstReceipt(run: Run) {
    const stamp = new Date(run.started).toISOString().slice(0, 19).replaceAll(':', '-')
    return create(run.folder, { stem: 'kinetic-session-' + stamp, ext: '.json' }, this.report(run))
  }
  stop(reason = 'Stopped by the owner.') {
    const run = this.run
    if (!run || run.ended) return
    run.ended = { time: Date.now(), reason }
    run.abort.abort(new SceneError('cancelled', 'The unattended session stopped. ' + reason))
    this.notify()
    void this.enqueue(() => this.record(run))
  }
  status() {
    const run = this.run
    if (!run)
      return { active: false, message: 'The owner starts it in File and projects → Unattended session.' }
    const count = (kind: SessionEntry['kind']) => run.log.filter((e) => e.kind === kind).length
    return {
      active: this.active,
      startedBy: run.host ? 'host' : 'owner',
      folder: run.folder.name,
      sites: run.hosts,
      formats: savable,
      saved: count('save'),
      imported: count('import'),
      projects: count('project'),
      recent: run.log.slice(-12).reverse(),
      ended: run.ended?.reason,
      warning: this.warning || undefined,
    }
  }
  private require() {
    if (!this.run || this.run.ended)
      throw new SceneError(
        'permission',
        'No unattended session is active. ' +
          (this.run?.ended?.reason ?? 'Ask the owner to start one in File and projects.'),
      )
    return this.run
  }
  get signal() {
    return this.require().abort.signal
  }
  get started() {
    return this.require().started
  }
  permit(address: string) {
    const { hosts } = this.require()
    let url: URL
    try {
      url = new URL(address)
    } catch {
      invalid('Supply a complete https address.')
    }
    if (url.protocol !== 'https:' || url.username || url.password || url.port)
      invalid('Use an https address with no user name, password or port.')
    if (!hosts.includes(url.hostname))
      throw new SceneError(
        'permission',
        'The owner did not permit ' +
          url.hostname.slice(0, 253) +
          '. ' +
          (hosts.length ? 'Permitted sites: ' + hosts.join(', ') + '.' : 'No sites are permitted.'),
      )
    url.hash = ''
    // Query strings can hold access tokens. Keep them out of every record.
    return { url: url.href, host: url.hostname, record: (url.origin + url.pathname).slice(0, 1024) }
  }
  private enqueue<T>(work: () => Promise<T>) {
    const next = this.serial.then(work)
    this.serial = next.catch(() => {})
    return next
  }
  private report(run: Run) {
    const { started, ended, hosts, log } = run
    const data = {
      version: 1,
      started: new Date(started).toISOString(),
      ended: ended && { time: new Date(ended.time).toISOString(), reason: ended.reason },
      sites: hosts,
      entries: log.map((e) => ({ ...e, time: new Date(e.time).toISOString() })),
    }
    return new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' })
  }
  private async record(run: Run) {
    try {
      if (run.receipt) await put(run.receipt, this.report(run))
      else if (run.log.length) run.receipt = await this.firstReceipt(run)
      this.warning = ''
    } catch (error) {
      this.warning = 'The log file is not up to date. ' + (error instanceof Error ? error.message : '')
    }
    this.notify()
  }
  /** Record work that is already committed, even if the owner stops now. */
  add(entry: Omit<SessionEntry, 'time'>, owner = this.current) {
    const run = owner as Run | undefined
    if (!run) return Promise.resolve()
    run.log.push({ time: Date.now(), ...entry })
    this.notify()
    return this.enqueue(() => this.record(run))
  }
  async save({ blob, filename, name, signal, ...entry }: SaveRequest) {
    const run = this.require()
    const target = targetName(filename, name)
    const stop = signal ? AbortSignal.any([signal, run.abort.signal]) : run.abort.signal
    const saved = await this.enqueue(async () => {
      stop.throwIfAborted()
      const { queryPermission } = run.folder as Permission
      if (queryPermission) {
        const state = await queryPermission.call(run.folder, { mode: 'readwrite' })
        if (state !== 'granted') this.lost()
      }
      try {
        return await create(run.folder, target, blob, stop)
      } catch (error) {
        if (error instanceof Error && error.name === 'NotAllowedError') this.lost()
        throw error
      }
    })
    await this.add({ kind: 'save', name: saved.name, bytes: blob.size, ...entry }, run)
    return { name: saved.name, bytes: blob.size }
  }
  private lost(): never {
    this.stop('The browser ended access to the folder.')
    throw new SceneError(
      'permission',
      'The browser ended access to the folder. Ask the owner to start a new session.',
    )
  }
}
