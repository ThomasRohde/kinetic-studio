import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownToLine,
  Bone,
  Box,
  Check,
  CloudDownload,
  Columns2,
  FolderOpen,
  HardDrive,
  Pause,
  PawPrint,
  Play,
  RotateCcw,
  Search,
  Trash2,
  UserRound,
  X,
} from 'lucide-react'
import type { AssetPool } from '../../assets/pool'
import type { ProjectAsset } from '../../core/schema'
import { isModel } from '../../core/schema'
import {
  allDeliveries,
  cached,
  candidateSource,
  catalog,
  clearDownloads,
  fetchModel,
  filterCatalog,
  matchingCandidates,
  searchModels,
  verifiedCandidate,
  type Candidate,
  type CatalogFilters,
} from './catalog'
import { ModelStage, type Choice } from './preview'
import { PlaceModel } from './PlaceModel'
import type { ModelPlacement, ModelStageView } from './placement'
import { combineSources, reviewRights } from './rights'
import { proposeReplacement, type Remap } from './replacement'
import type { Delivery, ModelAsset, ModelOptions, ModelSource } from './schema'
import './models.css'

export interface ModelBrowserProps {
  initialFile?: File
  pool: AssetPool
  assets: readonly ProjectAsset[]
  stage?: ModelStageView
  onPlace: (asset: ModelAsset, options: ModelOptions, pose?: ModelPlacement) => Promise<void>
  onRemove?: (id: string) => Promise<void>
  onReplace?: (asset: ModelAsset, map?: Remap) => Promise<void>
  usages?: (id: string) => string[]
  onReveal?: (id: string) => void
}

const bytes = (n: number) => (n >= 1048576 ? (n / 1048576).toFixed(2) + ' MiB' : Math.ceil(n / 1024) + ' KiB')
const describe = (e: unknown) => (e instanceof Error ? e.message : 'Could not prepare this model.')
const sizes = (v: number[], scale = 1) =>
  v.map((n) => (Math.round(n * scale * 10) / 10).toLocaleString()).join(' × ') + ' mm'
const thumbs = new Map<string, string>()
function remember(hash: string, png: string) {
  thumbs.set(hash, png)
  if (thumbs.size > 48) thumbs.delete(thumbs.keys().next().value!)
}
function download(name: string, data: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
function defaultChoice(asset: ModelAsset): Choice {
  return {
    asset,
    options: {
      assetId: asset.id,
      clip: asset.model.clips.length ? 0 : -1,
      scale: verifiedCandidate(asset)?.scale ?? 1,
      ground: true,
    },
  }
}

function Turntable({
  pool,
  current,
  pinned,
  redraw,
  ready,
}: {
  pool: AssetPool
  current: Choice
  pinned?: Choice
  redraw: () => void
  ready: (ok: boolean) => void
}) {
  const [reference, setReference] = useState(false),
    [side, setSide] = useState(false),
    [skeleton, setSkeleton] = useState(false)
  const [playing, play] = useState(!window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [error, fail] = useState(''),
    [preparing, pending] = useState(true)
  const canvas = useRef<HTMLCanvasElement>(null)
  const stage = useRef<ModelStage | undefined>(undefined)
  const playingRef = useRef(playing)
  const progress = useRef<HTMLInputElement>(null)
  const time = useRef(0)
  const clip = current.asset.model.clips[current.options.clip ?? 0]
  const duration = clip?.duration ?? 0
  useEffect(() => {
    playingRef.current = playing
  }, [playing])
  useEffect(() => {
    const el = canvas.current!
    let view: ModelStage
    try {
      view = new ModelStage(el, true)
      stage.current = view
    } catch (e) {
      fail(describe(e))
      ready(false)
      pending(false)
      return
    }
    const resize = () => {
      const scale = Math.min(1.75, devicePixelRatio)
      view.resize(el.clientWidth * scale, el.clientHeight * scale)
    }
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    resize()
    return () => {
      observer.disconnect()
      view.dispose()
      stage.current = undefined
    }
  }, [])
  useEffect(() => {
    const view = stage.current
    if (!view) return
    const controller = new AbortController()
    let request = 0,
      last = 0
    const { signal } = controller
    time.current = 0
    fail('')
    pending(true)
    ready(false)
    function tick(now: number) {
      if (signal.aborted) return
      if (playingRef.current && (duration || pinned)) {
        time.current += Math.min(0.08, (now - last) / 1000)
        if (progress.current && duration) progress.current.value = String(time.current % duration)
        view!.seek(time.current)
      }
      last = now
      request = requestAnimationFrame(tick)
    }
    void view
      .show(pool, pinned ? [pinned, current] : [current], { reference, skeleton, side }, 0, signal)
      .then(() => {
        if (signal.aborted) return
        if (!pinned && !reference && !skeleton && !side && !thumbs.has(current.asset.hash)) {
          remember(current.asset.hash, view.image(136, 92))
          redraw()
        }
        pending(false)
        ready(true)
        request = requestAnimationFrame(tick)
      })
      .catch((e) => {
        if (!signal.aborted) {
          fail(describe(e))
          pending(false)
          ready(false)
        }
      })
    return () => {
      controller.abort()
      cancelAnimationFrame(request)
    }
  }, [pool, current.asset.hash, current.options, pinned, reference, skeleton, side])
  return (
    <>
      <div className="mb-stage">
        <canvas ref={canvas} aria-label="Model turntable. Drag to orbit and scroll to zoom." />
        {error ? <span role="alert">{error}</span> : preparing ? <span>Preparing view…</span> : null}
        <div className="mb-tools">
          <button aria-pressed={side} title="Compare side silhouettes" onClick={() => setSide(!side)}>
            Side
          </button>
          <button
            aria-pressed={reference}
            title="Show a 1.8 metre figure"
            onClick={() => setReference(!reference)}
          >
            <UserRound />
            1.8 m
          </button>
          <button
            aria-pressed={skeleton}
            disabled={!current.asset.model.bones && !pinned?.asset.model.bones}
            onClick={() => setSkeleton(!skeleton)}
          >
            <Bone />
            Rig
          </button>
        </div>
        {pinned && (
          <div className="mb-pair">
            <span>{pinned.asset.name}</span>
            <span>{current.asset.name}</span>
          </div>
        )}
      </div>
      {!!duration && (
        <div className="mb-scrub">
          <button
            className="icon"
            aria-label={playing ? 'Pause preview' : 'Play preview'}
            onClick={() => play(!playing)}
          >
            {playing ? <Pause /> : <Play />}
          </button>
          <input
            ref={progress}
            type="range"
            min={0}
            step={0.001}
            max={duration}
            aria-label="Clip audition time"
            defaultValue={0}
            onChange={(e) => {
              play(false)
              time.current = +e.target.value
              stage.current?.seek(time.current)
            }}
          />
          <span>{duration.toFixed(2)} s</span>
        </div>
      )}
    </>
  )
}

const outputs: Record<Delivery, string> = {
  render: 'Film or still',
  project: 'Editable project',
  model: 'Reusable model',
  animation: 'Animation only',
  game: 'Game bundle',
  app: 'App distribution',
}
function Rights({
  asset,
  change,
  save,
}: {
  asset: ModelAsset
  change: (a: ModelAsset) => void
  save?: (a: ModelAsset) => void
}) {
  const [delivery, setDelivery] = useState<Delivery>('game')
  const review = reviewRights([asset], delivery)
  const match = verifiedCandidate(asset)
  return (
    <>
      {asset.sources.map((s, i) => {
        const fixed =
          match &&
          s.provider === match.provider &&
          s.identifier === candidateSource(match).identifier &&
          s.originalHash === candidateSource(match).originalHash
        const update = (patch: Partial<ModelSource>) =>
          change({
            ...asset,
            sources: asset.sources.map((entry, j) => (j === i ? { ...entry, ...patch } : entry)),
          })
        return (
          <div key={i} className="mb-rights">
            {fixed ? (
              <>
                <strong>
                  {match.provider} · {match.license}
                </strong>
                <p>{match.credit}</p>
                <a target="_blank" rel="noopener noreferrer" href={match.evidence}>
                  Source and licence evidence
                </a>
              </>
            ) : (
              <>
                <span>Importer declaration · unverified</span>
                <label>
                  Licence
                  <select
                    value={s.license}
                    onChange={(e) => {
                      const license = e.target.value as ModelSource['license']
                      update({
                        license,
                        allowed: license === 'restricted' || license === 'unknown' ? [] : [...allDeliveries],
                      })
                    }}
                  >
                    <option value="unknown">Unknown</option>
                    <option value="original">My original work</option>
                    <option value="CC0-1.0">CC0 1.0</option>
                    <option value="CC-BY-4.0">CC BY 4.0</option>
                    <option value="restricted">Limited uses</option>
                  </select>
                </label>
                <label>
                  Creator
                  <input
                    type="text"
                    maxLength={512}
                    value={s.creator}
                    onChange={(e) => update({ creator: e.target.value })}
                  />
                </label>
                <label>
                  Source URL
                  <input
                    type="text"
                    maxLength={1024}
                    value={s.url}
                    onChange={(e) => update({ url: e.target.value })}
                  />
                </label>
                <label>
                  Evidence
                  <input
                    type="text"
                    maxLength={1024}
                    placeholder="Licence page or contract reference"
                    value={s.evidence}
                    onChange={(e) => update({ evidence: e.target.value })}
                  />
                </label>
                <label>
                  Credit
                  <input
                    type="text"
                    maxLength={1200}
                    value={s.attribution}
                    onChange={(e) => update({ attribution: e.target.value })}
                  />
                </label>
                <div className="mb-uses">
                  {allDeliveries.map((d) => (
                    <label key={d}>
                      <input
                        type="checkbox"
                        disabled={s.license === 'unknown'}
                        checked={s.allowed.includes(d)}
                        onChange={(e) =>
                          update({
                            allowed: e.target.checked ? [...s.allowed, d] : s.allowed.filter((x) => x !== d),
                          })
                        }
                      />
                      {outputs[d]}
                    </label>
                  ))}
                </div>
                {save && (
                  <button className="secondary" onClick={() => save(asset)}>
                    Save declaration
                  </button>
                )}
              </>
            )}
          </div>
        )
      })}
      <label>
        Review for
        <select value={delivery} onChange={(e) => setDelivery(e.target.value as Delivery)}>
          {allDeliveries.map((d) => (
            <option key={d} value={d}>
              {outputs[d]}
            </option>
          ))}
        </select>
      </label>
      {review.issues.map((c, i) => (
        <p key={i} role={c.severity === 'block' ? 'alert' : undefined}>
          {c.reason} {c.action}
        </p>
      ))}
      {!review.issues.length && <p>Reviewed source permits this use.</p>}
      <div className="mb-flex">
        <button className="secondary" onClick={() => download('CREDITS.md', review.credits, 'text/markdown')}>
          <ArrowDownToLine /> Credits
        </button>
        <button
          className="secondary"
          onClick={() =>
            download('provenance.json', JSON.stringify(review.manifest, null, 2), 'application/json')
          }
        >
          <ArrowDownToLine /> Provenance
        </button>
      </div>
      <small>
        Reports cover this model and omit importer URLs. Portable projects include all original file data and
        declarations. Remove private metadata before sharing.
      </small>
    </>
  )
}

function ModelDetails({ current, update }: { current: Choice; update: (next: ModelOptions) => void }) {
  const { asset, options } = current,
    m = asset.model
  const scene = options.scene ?? m.scene,
    dims = m.scenes[scene].dimensions
  const [axis, setAxis] = useState(dims[2] === 0 ? 0 : 2)
  const [slot, pick] = useState(0)
  const [bone, find] = useState('')
  const [draft, setDraft] = useState('')
  const scale = options.scale ?? 1
  const displayed = options.materials?.find((c) => c.slot === slot)
  const patch = (part: Partial<ModelOptions>) => update({ ...options, ...part })
  const override = (color?: string) =>
    patch({
      materials: [
        ...(options.materials ?? []).filter((c) => c.slot !== slot),
        ...(color ? [{ slot, color }] : []),
      ],
    })
  const normalize = () => {
    const x = Number(draft) / dims[axis]
    if (draft && x >= 0.00001 && x <= 10000) patch({ scale: x })
    setDraft('')
  }
  return (
    <>
      <div className="mb-grid">
        <div>
          <small>Scene</small>
          <span>
            {m.nodes} {m.nodes === 1 ? 'node' : 'nodes'}, {m.meshes} {m.meshes === 1 ? 'mesh' : 'meshes'}
          </span>
        </div>
        <div>
          <small>Geometry</small>
          <span>{m.vertices.toLocaleString()} vertices</span>
        </div>
        <div>
          <small>Textures</small>
          <span>{m.textures ? m.textures + ' · up to ' + m.resolution.join(' × ') : 'None'}</span>
        </div>
        <div>
          <small>Decoded estimate</small>
          <span>{bytes(m.memory)}</span>
        </div>
      </div>
      <label>
        Scene
        <select value={scene} onChange={(e) => patch({ scene: +e.target.value, clip: -1 })}>
          {m.scenes.map((s, i) => (
            <option key={i} value={i}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Origin
        <select
          value={options.ground === false ? 'source' : 'ground'}
          onChange={(e) => patch({ ground: e.target.value === 'ground' })}
        >
          <option value="ground">Set lowest point on floor</option>
          <option value="source">Keep source pivot</option>
        </select>
      </label>
      <label>
        Known size
        <div className="mb-flex">
          <select
            aria-label="Calibration axis"
            value={axis}
            onChange={(e) => {
              setAxis(+e.target.value)
              setDraft('')
            }}
          >
            {['Width', 'Depth', 'Height'].map((a, i) => (
              <option key={a} value={i} disabled={!dims[i]}>
                {a}
              </option>
            ))}
          </select>
          <input
            aria-label="Known dimension in millimetres"
            type="number"
            step="any"
            min="0"
            value={draft || Math.round(dims[axis] * scale * 1000) / 1000}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={normalize}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
          />{' '}
          mm
        </div>
      </label>
      <p>
        Right-handed Y-up metres to Z-up millimetres. Original hierarchy retained. Display scale ×
        {Number(scale.toPrecision(5))}.
      </p>
      {!!m.slots.length && (
        <label>
          Material
          <div className="mb-flex">
            <select aria-label="Material slot" value={slot} onChange={(e) => pick(+e.target.value)}>
              {m.slots.map((name, i) => (
                <option key={i} value={i}>
                  {i + 1} · {name}
                </option>
              ))}
            </select>
            <input
              aria-label="Local base colour override"
              type="color"
              value={displayed?.color ?? '#ffffff'}
              onChange={(e) => override(e.target.value)}
            />
            <button
              className="icon"
              disabled={!displayed}
              aria-label="Reset material"
              onClick={() => override()}
            >
              <RotateCcw />
            </button>
          </div>
        </label>
      )}
      <details>
        <summary>
          Animation and rig · {m.bones} joints, {m.morphs} shapes
        </summary>
        {m.clips.map((c, i) => (
          <div key={i}>
            {c.name} · {c.start.toFixed(2)}–{c.end.toFixed(2)} s · {c.interpolation.join(', ')}
          </div>
        ))}
        {!!m.bones && (
          <>
            <input
              aria-label="Find a bone"
              type="search"
              value={bone}
              placeholder="Find a bone"
              onChange={(e) => find(e.target.value)}
            />
            {m.joints
              .filter((j) => j.name.toLowerCase().includes(bone.toLowerCase()))
              .map((j) => (
                <div key={j.node}>
                  #{j.node} {j.name}
                  {j.parent !== undefined
                    ? ' ← ' + (m.joints.find((b) => b.node === j.parent)?.name ?? '#' + j.parent)
                    : ''}
                </div>
              ))}
          </>
        )}
      </details>
      {!!m.sockets?.length && (
        <details>
          <summary>Named attachment points · {m.sockets.length}</summary>
          {m.sockets.map((s) => (
            <div key={s.node}>
              #{s.node} {s.name}
              {s.parent !== undefined ? ' ← #' + s.parent : ''}
            </div>
          ))}
        </details>
      )}
      <details>
        <summary>
          Originals · {m.files.length} {m.files.length === 1 ? 'file' : 'files'}, {bytes(asset.size)}
        </summary>
        {m.files.map((file, i) => (
          <div key={i}>
            <strong>
              {file.name} · {bytes(file.size)}
            </strong>
            <small>{file.hash}</small>
          </div>
        ))}
        {m.extensions.length > 0 && <p>{m.extensions.join(', ')}</p>}
        <p>All originals travel with the project. Network access is unnecessary after save.</p>
      </details>
    </>
  )
}

function replacementDiff(old: ModelAsset, newAsset: ModelAsset) {
  const a = old.model,
    b = newAsset.model
  const diff = ['Source size · ' + sizes(a.dimensions) + ' → ' + sizes(b.dimensions)]
  const compare = (label: string, left: string[], right: string[]) => {
    if (left.join('\n') === right.join('\n')) return
    const changed = Array.from({ length: Math.max(left.length, right.length) }, (_, i) => i).filter(
      (i) => left[i] !== right[i],
    )
    const index = changed[0]
    diff.push(
      label +
        ' ' +
        (index + 1) +
        ' · ' +
        (left[index] ?? 'missing') +
        ' → ' +
        (right[index] ?? 'missing') +
        (changed.length > 1 ? ' · ' + (changed.length - 1) + ' more changed' : ''),
    )
  }
  const describeClip = (c: (typeof a.clips)[number]) =>
    c.name + ' · ' + c.tracks + ' tracks · ' + c.duration.toFixed(2) + ' s · ' + c.interpolation.join(', ')
  compare('Clip', a.clips.map(describeClip), b.clips.map(describeClip))
  compare('Material', a.slots, b.slots)
  compare(
    'Joint',
    a.joints.map((j) => j.name + ' ← ' + (j.parent ?? 'root')),
    b.joints.map((j) => j.name + ' ← ' + (j.parent ?? 'root')),
  )
  compare(
    'Socket',
    a.sockets?.map((j) => j.name + ' ← ' + (j.parent ?? 'root')) ?? [],
    b.sockets?.map((j) => j.name + ' ← ' + (j.parent ?? 'root')) ?? [],
  )
  compare(
    'Scene',
    a.scenes.map((s) => s.name),
    b.scenes.map((s) => s.name),
  )
  return diff
}

export function ModelBrowser({
  initialFile,
  pool,
  assets,
  stage,
  onPlace,
  onRemove,
  onReplace,
  usages,
  onReveal,
}: ModelBrowserProps) {
  const project = useMemo(() => assets.filter(isModel), [assets])
  const [choice, choose] = useState<Choice>(),
    [pin, setPin] = useState<Choice>()
  const [replacement, replace] = useState<ModelAsset>(),
    [confirm, approve] = useState(false)
  const [resolution, resolve] = useState<Remap>()
  const [bindingPage, movePage] = useState(0)
  const [limits, refine] = useState<CatalogFilters>({})
  const [filter, setFilter] = useState('All sources'),
    [query, search] = useState(''),
    [license, setLicense] = useState('Any licence')
  const [list, setList] = useState<readonly Candidate[]>(catalog)
  const [page, setPage] = useState<'Inspect' | 'Rights'>('Inspect')
  const [loading, busy] = useState(''),
    [placing, commit] = useState(false),
    [ready, readyState] = useState(false)
  const [error, fail] = useState(''),
    [fraction, progress] = useState<number>()
  const [selected, select] = useState('')
  const [, draw] = useState(0)
  // Give each completed file choice a fresh input. Native pickers and
  // debugging tools may hold the old element beyond the change event.
  // Removing that element detaches it from the preview and inspector tree.
  const [picked, nextPicker] = useState(0)
  const refresh = () => draw((n) => n + 1)
  const file = useRef<HTMLInputElement>(null),
    reimport = useRef<HTMLInputElement>(null)
  const task = useRef<AbortController | undefined>(undefined)
  const registered = project.find((a) => a.id === choice?.asset.id)
  const uses = registered ? (usages?.(registered.id) ?? []) : []
  const useNames = useMemo(() => {
    if (!stage || !replacement) return undefined
    return new Map(stage.sample().nodes.map((node) => [node.id, node.name]))
  }, [stage, replacement])
  const current = choice?.asset
  const options = choice?.options
  const rows = matchingCandidates(filterCatalog(query, list), limits).filter(
    (c) =>
      (filter === 'All sources' || c.provider === filter || (filter === 'Cache' && cached(c.key))) &&
      (license === 'Any licence' || license === c.license),
  )
  function localMatches(a: ModelAsset) {
    const known = verifiedCandidate(a)
    if (known) return matchingCandidates([known], limits).length > 0
    const rig = a.model.bones ? 'skinned' : a.model.morphs ? 'morph' : 'rigid'
    return (
      (!limits.rig || rig === limits.rig) &&
      (!limits.maxHeightMm || a.model.dimensions[2] <= limits.maxHeightMm) &&
      (!limits.maxTriangles || a.model.triangles <= limits.maxTriangles) &&
      !limits.style &&
      !limits.category
    )
  }
  const locals = project.filter(
    (a) =>
      (filter === 'Project' || filter === 'All sources') &&
      (license === 'Any licence' || a.sources.some((s) => s.license === license)) &&
      localMatches(a) &&
      query
        .toLowerCase()
        .split(/\s+/)
        .every((t) =>
          [
            a.name,
            ...a.model.clips.map((c) => c.name),
            ...a.sources.map((s) => s.creator + ' ' + s.provider + ' ' + s.license),
          ]
            .join(' ')
            .toLowerCase()
            .includes(t),
        ),
  )
  function errorMessage(e: unknown) {
    return e instanceof TypeError && /fetch|network/i.test(e.message)
      ? 'Source unavailable. Use a project asset, a cached download or an authorized local file.'
      : describe(e)
  }
  async function run(name: string, job: (signal: AbortSignal) => Promise<void>) {
    task.current?.abort()
    const c = new AbortController()
    task.current = c
    busy(name)
    fail('')
    progress(undefined)
    try {
      await job(c.signal)
    } catch (e) {
      if (!c.signal.aborted) fail(errorMessage(e))
    } finally {
      if (task.current === c) {
        busy('')
        task.current = undefined
        refresh()
      }
    }
  }
  function show(asset: ModelAsset, id: string, target?: ModelAsset) {
    const same = project.find((a) => a.hash === asset.hash)
    const resolved = same && same !== asset ? combineSources(same, asset) : asset
    if (target && same && target.id !== same.id)
      throw Error(
        'This model is already in the project. Select its existing entry to place another linked copy.',
      )
    const next = target ? { ...resolved, id: target.id } : resolved
    approve(false)
    movePage(0)
    resolve(undefined)
    replace(target)
    select(id)
    readyState(false)
    const incoming = defaultChoice(next)
    if (target) {
      // Replacement keeps each occurrence's calibration. Compare both
      // sources at one actual linked scale, even when a derivative has no
      // catalogue scale of its own.
      const previous = defaultChoice(target)
      const first = stage
        ?.sample()
        .nodes.find((n) => n.living?.kind === 'model' && n.living.options.assetId === target.id)?.living
      if (first?.kind === 'model') {
        previous.options.scale = first.options.scale ?? 1
        previous.options.ground = first.options.ground ?? true
      }
      incoming.options.scale = previous.options.scale
      incoming.options.ground = previous.options.ground
      setPin(previous)
    }
    choose(incoming)
    setPage('Inspect')
    fail('')
  }
  const acquire = (c: Candidate) =>
    run(c.original ? 'Preparing ' + c.name : 'Retrieving ' + c.name, async (signal) => {
      const asset = await fetchModel(pool, c.key, signal, (p) => {
        progress(p)
        if (p === 1) busy('Validating ' + c.name)
      })
      signal.throwIfAborted()
      show(asset, c.key)
    })
  const load = (files: File[], target?: ModelAsset) =>
    run('Checking files', async (signal) => {
      const models = files.filter((f) => /\.(gltf|glb)$/i.test(f.name))
      if (models.length !== 1) throw Error('Choose one .glb or .gltf with its .bin and image files.')
      const model = models[0]
      const loaded = await pool.registerUploadedModel(model, model.name, {
        signal,
        companions: files.filter((f) => f !== model),
      })
      signal.throwIfAborted()
      show(loaded, 'file', target)
    })
  const edit = async (job: () => Promise<void>) => {
    fail('')
    commit(true)
    try {
      await job()
    } catch (e) {
      fail(describe(e))
    } finally {
      commit(false)
    }
  }
  useEffect(() => {
    if (initialFile) void load([initialFile])
    else if (project[0]) show(project[0], 'project-' + project[0].id)
    else void acquire(catalog[0])
    return () => task.current?.abort()
  }, [])
  useEffect(() => {
    if (!choice || loading || !ready) return
    const controller = new AbortController()
    const signal = controller.signal
    let stage: ModelStage | undefined
    const preload = async () => {
      try {
        const items = catalog.filter((c) => c.original && !thumbs.has(c.hash))
        if (!items.length) return
        stage = new ModelStage(document.createElement('canvas'))
        stage.resize(172, 136)
        for (const item of items) {
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
          signal.throwIfAborted()
          const model = await fetchModel(pool, item.key, signal)
          await stage.show(pool, [defaultChoice(model)], {}, 0.22, signal)
          signal.throwIfAborted()
          remember(item.hash, stage.image())
          refresh()
        }
      } catch {
        /* Missing thumbnails leave the named, searchable source available. */
      } finally {
        stage?.dispose()
      }
    }
    const timer = setTimeout(() => void preload(), 160)
    return () => {
      clearTimeout(timer)
      controller.abort()
      stage?.dispose()
    }
  }, [!!choice, loading, ready])
  const comparing = pin && pin.asset.hash !== current?.hash ? pin : undefined
  const changes = current && replacement ? replacementDiff(replacement, current) : []
  const proposed = useMemo(
    () => (current && replacement ? proposeReplacement(replacement, current) : undefined),
    [current, replacement],
  )
  const map = resolution ?? proposed?.map
  const unresolved = proposed?.changes.filter((row) => map?.[row.kind][row.origin.index] === -2).length ?? 0
  const thumb = (hash: string, icon: 'Animal' | 'File' | 'Source') =>
    thumbs.has(hash) ? (
      <img alt="" src={thumbs.get(hash)} />
    ) : icon === 'Animal' ? (
      <PawPrint />
    ) : icon === 'File' ? (
      <Box />
    ) : (
      <CloudDownload />
    )
  const setOptions = (next: ModelOptions) => {
    if (current) choose({ asset: current, options: next })
  }
  const actionsDisabled = !!loading || placing
  return (
    <div
      className="mb-shell"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (!placing) void load(Array.from(e.dataTransfer.files))
      }}
    >
      <aside className="mb-library">
        <input
          key={'file' + picked}
          hidden
          ref={file}
          aria-label="Choose model and companion files"
          type="file"
          multiple
          accept=".glb,.gltf,.bin,.png,.jpg,.jpeg,.webp,.ktx2"
          onChange={(e) => {
            if (e.target.files?.length) void load(Array.from(e.target.files))
            e.target.value = ''
            nextPicker((n) => n + 1)
          }}
        />
        <input
          key={'replace' + picked}
          hidden
          ref={reimport}
          aria-label="Choose replacement model files"
          type="file"
          multiple
          accept=".glb,.gltf,.bin,.png,.jpg,.jpeg,.webp,.ktx2"
          onChange={(e) => {
            if (e.target.files?.length && registered) void load(Array.from(e.target.files), registered)
            e.target.value = ''
            nextPicker((n) => n + 1)
          }}
        />
        <button className="secondary mb-import" disabled={placing} onClick={() => file.current?.click()}>
          <FolderOpen />
          Import GLB or glTF
        </button>
        <div className="mb-search">
          <Search />
          <input
            placeholder="Find a model or clip"
            aria-label="Find a model or clip"
            type="search"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </div>
        <div className="mb-flex">
          <select aria-label="Asset source" value={filter} onChange={(e) => setFilter(e.target.value)}>
            {['All sources', 'Quaternius', 'Khronos', 'Project', 'Cache'].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <select aria-label="Asset licence" value={license} onChange={(e) => setLicense(e.target.value)}>
            {['Any licence', 'CC0-1.0', 'CC-BY-4.0', 'original', 'restricted', 'unknown'].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </div>
        <details className="mb-refine">
          <summary>Refine results · {rows.length + locals.length}</summary>
          <div className="mb-flex">
            <select
              aria-label="Category"
              value={limits.category ?? ''}
              onChange={(e) => refine({ ...limits, category: e.target.value })}
            >
              <option value="">All categories</option>
              {[...new Set(catalog.map((c) => c.category))].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <select
              aria-label="Visual style"
              value={limits.style ?? ''}
              onChange={(e) => refine({ ...limits, style: e.target.value })}
            >
              <option value="">Any style</option>
              {[...new Set(catalog.map((c) => c.style))].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </div>
          <div className="mb-flex">
            <select
              aria-label="Rig type"
              value={limits.rig ?? ''}
              onChange={(e) => refine({ ...limits, rig: e.target.value })}
            >
              <option value="">Any rig</option>
              {['skinned', 'quadruped', 'humanoid', 'rigid', 'morph'].map((s) => (
                <option value={s} key={s}>
                  {s[0].toUpperCase() + s.slice(1)}
                </option>
              ))}
            </select>
            <select
              aria-label="Triangle budget"
              value={limits.maxTriangles ?? ''}
              onChange={(e) => refine({ ...limits, maxTriangles: +e.target.value || undefined })}
            >
              <option value="">Any triangle count</option>
              {[1000, 2500, 5000, 10000, 50000, 250000].map((n) => (
                <option key={n} value={n}>
                  ≤ {n.toLocaleString()} tris
                </option>
              ))}
            </select>
          </div>
          <div className="mb-flex">
            <small>Max height</small>
            <input
              type="number"
              placeholder="Any"
              aria-label="Maximum height in millimetres"
              min={1}
              value={limits.maxHeightMm ?? ''}
              onChange={(e) => refine({ ...limits, maxHeightMm: +e.target.value || undefined })}
            />
            <small>mm</small>
            <button
              onClick={() => {
                refine({})
                setFilter('All sources')
                setLicense('Any licence')
                search('')
              }}
            >
              Reset
            </button>
          </div>
        </details>
        <div className="mb-list" aria-label="Model results">
          {!!locals.length && <strong>In this project</strong>}
          {locals.map((a) => (
            <button
              key={a.id}
              aria-pressed={selected === 'project-' + a.id}
              disabled={actionsDisabled}
              onClick={() => show(a, 'project-' + a.id)}
            >
              {thumb(a.hash, 'File')}
              <span>
                {a.name}
                <small>
                  {a.model.triangles.toLocaleString()} triangles · {bytes(a.size)}
                </small>
              </span>
            </button>
          ))}
          {(['Quaternius', 'Khronos'] as const).map((provider) => {
            const candidates = rows.filter((c) => c.provider === provider)
            return !candidates.length ? null : (
              <section key={provider}>
                <strong>
                  {provider} <small>{provider === 'Khronos' ? 'On demand' : 'Included'}</small>
                </strong>
                {candidates.map((c) => (
                  <button
                    key={c.key}
                    title={c.description}
                    aria-pressed={selected === c.key}
                    disabled={placing}
                    onClick={() => void acquire(c)}
                  >
                    {thumb(c.hash, c.category === 'Animal' ? 'Animal' : 'Source')}
                    <span>
                      {c.name}
                      <small>
                        {c.license} · {bytes(c.bytes)}
                      </small>
                    </span>
                    {cached(c.key) && <HardDrive aria-label="In cache" />}
                  </button>
                ))}
              </section>
            )
          })}
          {!locals.length && !rows.length && <p>No results. Clear the filters or choose a local model.</p>}
        </div>
        {filter === 'Cache' ? (
          <button
            onClick={() => {
              clearDownloads()
              refresh()
            }}
          >
            Clear session downloads
          </button>
        ) : (
          <button
            title="Check the pinned Khronos index. No model is downloaded."
            disabled={actionsDisabled}
            onClick={() =>
              void run('Checking catalogue', async (signal) => {
                const cards = await searchModels('', signal, true)
                signal.throwIfAborted()
                setList(cards)
                setFilter('Khronos')
              })
            }
          >
            <CloudDownload />
            Check live catalogue
          </button>
        )}
      </aside>
      <section className="mb-main">
        {!!loading && (
          <div role="status" className="mb-load">
            <span>{loading}…</span>
            <progress max={1} value={fraction} />
            <button
              aria-label="Cancel model import"
              onClick={() => {
                task.current?.abort()
                busy('')
              }}
            >
              <X />
              Cancel
            </button>
          </div>
        )}
        {error && <div role="alert">{error}</div>}
        {current && options && choice ? (
          <>
            <div className="mb-head">
              <div>
                <h3>{current.name}</h3>
                <small>
                  {current.sources[0].provider} · {current.sources[0].license} · {bytes(current.size)}
                </small>
              </div>
              <button
                aria-pressed={!!pin}
                disabled={!!replacement}
                onClick={() => setPin(pin ? undefined : choice)}
              >
                <Columns2 />
                {comparing ? 'End comparison' : pin ? 'Choose another model' : 'Compare'}
              </button>
            </div>
            <Turntable pool={pool} current={choice} pinned={comparing} redraw={refresh} ready={readyState} />
            <div className="mb-metrics">
              <span>
                {sizes(current.model.scenes[options.scene ?? current.model.scene].dimensions, options.scale)}
              </span>
              <span>{current.model.triangles.toLocaleString()} triangles</span>
              <span>{current.model.bones} joints</span>
              <span>
                {current.model.materials} {current.model.materials === 1 ? 'material' : 'materials'}
              </span>
            </div>
            <div className="mb-bar">
              <div className="mb-flex">
                {(['Inspect', 'Rights'] as const).map((tab) => (
                  <button
                    className="mb-tab"
                    aria-pressed={page === tab}
                    key={tab}
                    onClick={() => setPage(tab)}
                  >
                    {tab}
                  </button>
                ))}
              </div>
              {!!current.model.clips.length && (
                <label>
                  Clip
                  <select
                    aria-label="Audition clip"
                    value={options.clip ?? 0}
                    onChange={(e) => setOptions({ ...options, clip: +e.target.value })}
                  >
                    <option value="-1">Rest pose</option>
                    {current.model.clips.map((c, i) => (
                      <option value={i} key={i}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <div key={current.hash + page} className="mb-details">
              {comparing && (
                <span>
                  {comparing.asset.name} on the left ·{' '}
                  {sizes(comparing.asset.model.dimensions, comparing.options.scale)} ·{' '}
                  {comparing.asset.model.triangles.toLocaleString()} triangles
                </span>
              )}
              {!!replacement && (
                <div className="mb-replace">
                  <strong>
                    Replacing {replacement.name} in {uses.length}{' '}
                    {uses.length === 1 ? 'occurrence' : 'occurrences'}
                  </strong>
                  <div>{uses.map((id) => useNames?.get(id) ?? id).join(', ')}</div>
                  <div>
                    Each occurrence keeps its own scale and placement. Inspector edits here only change the
                    preview.
                  </div>
                  {changes.map((text, i) => (
                    <div key={i}>{text}</div>
                  ))}
                  {proposed && map && proposed.changes.length > 0 && (
                    <details>
                      <summary>
                        {proposed.changes.length} binding changes · {unresolved} unresolved
                      </summary>
                      {unresolved > 0 && (
                        <button
                          onClick={() => {
                            const next = structuredClone(map)
                            for (const row of proposed.changes)
                              if (next[row.kind][row.origin.index] === -2)
                                next[row.kind][row.origin.index] =
                                  row.kind === 'scene' ? current.model.scene : -1
                            approve(false)
                            resolve(next)
                          }}
                        >
                          Use default scene and unbind missing items
                        </button>
                      )}
                      {proposed.changes.length > 12 && (
                        <div className="mb-flex">
                          <button disabled={!bindingPage} onClick={() => movePage(bindingPage - 1)}>
                            Previous
                          </button>
                          <span>
                            {bindingPage + 1} / {Math.ceil(proposed.changes.length / 12)}
                          </span>
                          <button
                            disabled={(bindingPage + 1) * 12 >= proposed.changes.length}
                            onClick={() => movePage(bindingPage + 1)}
                          >
                            Next
                          </button>
                        </div>
                      )}
                      {proposed.changes
                        .slice(bindingPage * 12, bindingPage * 12 + 12)
                        .map(({ kind, origin, candidates, reason }) => (
                          <div key={kind + origin.index}>
                            <label>
                              {kind} #{origin.index} {origin.name} · {reason}
                              <select
                                value={map[kind][origin.index]}
                                onChange={(e) => {
                                  approve(false)
                                  resolve({
                                    ...map,
                                    [kind]: { ...map[kind], [origin.index]: +e.target.value },
                                  })
                                }}
                              >
                                <option disabled value={-2}>
                                  Choose a binding
                                </option>
                                {kind !== 'scene' && (
                                  <option value={-1}>
                                    {kind === 'clip'
                                      ? 'Rest pose'
                                      : kind === 'material'
                                        ? 'Remove override'
                                        : 'Unbind'}
                                  </option>
                                )}
                                {candidates.map((c) => (
                                  <option key={c.index} value={c.index}>
                                    #{c.index} {c.name}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>
                        ))}
                    </details>
                  )}
                  <label>
                    <input
                      type="checkbox"
                      disabled={!!unresolved}
                      checked={confirm}
                      onChange={(e) => approve(e.target.checked)}
                    />
                    Keep the listed bindings for all linked uses
                  </label>
                </div>
              )}
              {current.model.warnings.map((w, i) => (
                <p className="mb-warning" key={i}>
                  {w}
                </p>
              ))}
              {page === 'Inspect' ? (
                <ModelDetails current={choice} update={setOptions} />
              ) : (
                <Rights
                  asset={current}
                  change={(asset) => choose({ asset, options })}
                  save={
                    registered && !replacement && onReplace ? (a) => void edit(() => onReplace(a)) : undefined
                  }
                />
              )}
            </div>
            <div className="mb-foot">
              {registered && !replacement ? (
                <div className="mb-flex">
                  {onReveal && (
                    <button disabled={!uses.length || placing} onClick={() => onReveal(registered.id)}>
                      {uses.length} uses
                    </button>
                  )}
                  {onReplace && (
                    <button
                      title="Review a replacement for every use"
                      disabled={actionsDisabled}
                      onClick={() => reimport.current?.click()}
                    >
                      Reimport
                    </button>
                  )}
                  {onRemove && (
                    <button
                      className="icon danger"
                      title={uses.length ? 'Remove linked occurrences first' : 'Remove unused project asset'}
                      aria-label="Remove unused model"
                      disabled={!!uses.length || actionsDisabled}
                      onClick={() =>
                        void edit(async () => {
                          await onRemove(registered.id)
                          choose(undefined)
                          select('')
                          setPin(undefined)
                        })
                      }
                    >
                      <Trash2 />
                    </button>
                  )}
                </div>
              ) : replacement ? (
                <button
                  disabled={placing}
                  onClick={() => {
                    show(replacement, 'project-' + replacement.id)
                    setPin(undefined)
                  }}
                >
                  Discard replacement
                </button>
              ) : (
                <small>
                  {stage
                    ? 'Drop files here. Drag Place to a surface.'
                    : 'Drop a model and its companion files here.'}
                </small>
              )}
              {replacement && onReplace ? (
                <button
                  className="primary"
                  disabled={!confirm || !ready || actionsDisabled}
                  onClick={() =>
                    void edit(async () => {
                      await onReplace(current, map)
                      setPin(undefined)
                      show(current, 'project-' + current.id)
                    })
                  }
                >
                  <Check />
                  Replace all uses
                </button>
              ) : (
                <PlaceModel
                  key={current.hash}
                  stage={stage}
                  name={current.name}
                  thumbnail={thumbs.get(current.hash)}
                  disabled={!ready || actionsDisabled}
                  text={placing ? 'Preparing…' : registered ? 'Place linked copy' : 'Place model'}
                  fail={fail}
                  place={(pose) => void edit(() => onPlace(current, options, pose))}
                />
              )}
            </div>
          </>
        ) : (
          !loading && (
            <div className="mb-empty">
              <Box /> Select a model to preview at its physical scale. Choose a .glb or .gltf with all
              companion files.
            </div>
          )
        )}
      </section>
    </div>
  )
}
