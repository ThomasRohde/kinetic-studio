import { resolvedMaterial } from '../core/materials'
import { useState, useRef, useMemo } from 'react'
import { sourceIndex } from '../geometry/patches'
import type { Command } from '../core'
import {
  Braces,
  ChevronDown,
  CheckCircle2,
  AlertTriangle,
  X,
  Plus,
  ChevronUp,
  Link2,
  Unlink,
  ArrowLeftRight,
} from 'lucide-react'
import {
  defaultGeometry,
  defaultOperation,
  geometrySource,
  type Geometry,
  type GeometryOperation,
  type Primitive,
} from '../geometry'
import { effectiveGeometry, type SceneNode } from '../core'
import { Group, NumberField, Vector, IconButton, Menu, Modal } from './controls'
import { useStudio, humanize, short } from './state'
import { shapes } from './icons'
import { errorMessage } from '../studio'
import { Shading } from './Regions'
import { parametricVariant } from '../geometry/patches'
import type { GeometryIssue } from '../geometry/protocol'
import { SourceAnalysis, SourceHelp, reportedIssues } from './SourceAnalysis'
import { editWork } from '../production/edits'

const dimensions: Record<Primitive['kind'], string[]> = {
  box: ['width', 'depth', 'height'],
  sphere: ['radius', 'segments'],
  cylinder: ['radius', 'height', 'segments'],
  cone: ['radius', 'topRadius', 'height', 'segments'],
  pipe: ['outerRadius', 'innerRadius', 'height', 'segments'],
  torus: ['radius', 'tube', 'segments'],
  gear: ['teeth', 'module', 'height', 'bore'],
  extrude: ['height'],
  revolve: ['segments'],
}
const ops: GeometryOperation['kind'][] = [
  'bevel',
  'shell',
  'subtract',
  'union',
  'intersect',
  'linear',
  'radial',
]
function Profile({ points, set }: { points: [number, number][]; set: (v: [number, number][]) => void }) {
  const s = useStudio()
  const [draft, change] = useState<string>()
  return (
    <>
      <textarea
        aria-label="Profile points"
        rows={4}
        value={draft ?? JSON.stringify(points)}
        onChange={(e) => change(e.target.value)}
      />
      {draft !== undefined && (
        <button
          className="secondary"
          onClick={() => {
            try {
              const pts = JSON.parse(draft)
              if (
                !Array.isArray(pts) ||
                pts.some((p) => !Array.isArray(p) || p.length !== 2 || p.some((x) => !Number.isFinite(x)))
              )
                throw Error('Use [[x, y], …] pairs.')
              set(pts)
              change(undefined)
            } catch (e) {
              s.message(errorMessage(e), true)
            }
          }}
        >
          Apply profile
        </button>
      )}
    </>
  )
}
function ShapeFields({ shape, change }: { shape: Primitive; change: (p: Primitive) => void }) {
  return (
    <>
      {dimensions[shape.kind].map((key) => {
        const value = Reflect.get(shape, key) ?? (key === 'segments' ? 64 : 0)
        const integer = key === 'teeth' || key === 'segments'
        return (
          <label className="pair" key={key}>
            <span>{humanize(key)}</span>
            <NumberField
              value={value}
              min={0}
              label={humanize(key)}
              suffix={integer || key === 'module' ? '' : 'mm'}
              commit={(n) => change({ ...shape, [key]: n })}
            />
          </label>
        )
      })}
      {'points' in shape && (
        <>
          <small>{shape.kind === 'revolve' ? 'Profile [radius, Z]' : 'Polygon [X, Y]'}</small>
          <Profile points={shape.points} set={(points) => change({ ...shape, points })} />
        </>
      )}
    </>
  )
}
function Operation({ op, change }: { op: GeometryOperation; change: (o: GeometryOperation) => void }) {
  if ('shape' in op)
    return (
      <>
        <label className="pair">
          Cutter
          <select
            value={op.shape.kind}
            onChange={(e) =>
              change({ ...op, shape: defaultGeometry(e.target.value as Primitive['kind']) as Primitive })
            }
          >
            {Object.keys(dimensions).map((k) => (
              <option key={k} value={k}>
                {humanize(k)}
              </option>
            ))}
          </select>
        </label>
        <ShapeFields shape={op.shape} change={(shape) => change({ ...op, shape })} />
        <small>Offset · mm</small>
        <Vector
          value={op.position ?? [0, 0, 0]}
          label="Cutter offset"
          commit={(position) => change({ ...op, position })}
        />
        <small>Rotation · °</small>
        <Vector
          value={op.rotation ?? [0, 0, 0]}
          label="Cutter rotation"
          commit={(rotation) => change({ ...op, rotation })}
        />
      </>
    )
  if (op.kind === 'bevel')
    return (
      <>
        <label className="pair">
          Edges
          <select
            value={op.edges ?? 'all'}
            onChange={(e) => change({ ...op, edges: e.target.value as typeof op.edges })}
          >
            {['all', 'vertical', 'top_rim', 'bottom_rim', 'outer_rim', 'sharp'].map((e) => (
              <option key={e} value={e}>
                {humanize(e)}
              </option>
            ))}
          </select>
        </label>
        <label className="pair">
          Width
          <NumberField
            value={op.width}
            label="Bevel width"
            step={0.1}
            commit={(width) => change({ ...op, width })}
          />
        </label>
        <label className="pair">
          Segments
          <NumberField
            value={op.segments ?? 1}
            min={1}
            max={8}
            label="Bevel segments"
            commit={(segments) => change({ ...op, segments })}
          />
        </label>
      </>
    )
  if (op.kind === 'shell')
    return (
      <>
        <label className="pair">
          Thickness
          <NumberField
            label="Wall thickness"
            value={op.thickness}
            commit={(thickness) => change({ ...op, thickness })}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={op.openTop ?? true}
            onChange={(e) => change({ ...op, openTop: e.target.checked })}
          />{' '}
          Open top
        </label>
      </>
    )
  return (
    <>
      <label className="pair">
        Copies
        <NumberField
          label="Copies"
          min={2}
          max={256}
          value={op.count}
          commit={(count) => change({ ...op, count })}
        />
      </label>
      {op.kind === 'linear' ? (
        <Vector label="Linear step" value={op.step} commit={(step) => change({ ...op, step })} />
      ) : (
        <>
          <label className="pair">
            Radius
            <NumberField
              label="Pattern radius"
              value={op.radius}
              commit={(radius) => change({ ...op, radius })}
            />
          </label>
          <label className="pair">
            Axis
            <select
              value={op.axis ?? 'z'}
              onChange={(e) => change({ ...op, axis: e.target.value as typeof op.axis })}
            >
              {['x', 'y', 'z'].map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </label>
        </>
      )}
    </>
  )
}
export function GeometryPanel({ node }: { node: SceneNode }) {
  const s = useStudio(),
    g = effectiveGeometry(s.doc, node)
  if (!g) return null
  const original = s.doc.nodes.find((n) => n.id === node.sourceId)
  const diag = s.model.diagnostics(node.id)
  function set(geometry: Geometry) {
    return s.patch(node.id, { geometry }, 'Regenerate ' + node.name)
  }
  const stack = g.kind !== 'source' ? (g.operations ?? []) : []
  function apply(operations: GeometryOperation[]) {
    if (g?.kind !== 'source' && g) set({ ...g, operations })
  }
  return (
    <>
      <Group
        title="Geometry"
        aside={
          !original && (
            <button className="smallButton" onClick={() => s.show('source')} title="Edit Sculta-Pipe">
              <Braces />
              Source
            </button>
          )
        }
      >
        <label className="pair">
          Mirror
          <select
            aria-label="Mirror solid"
            value={node.mirror ?? ''}
            onChange={(e) =>
              s.patch(
                node.id,
                { mirror: (e.target.value || null) as 'x' | 'y' | 'z' | null },
                'Mirror geometry',
              )
            }
          >
            <option value="">None</option>
            {['x', 'y', 'z'].map((a) => (
              <option key={a} value={a}>
                Local {a.toUpperCase()}
              </option>
            ))}
          </select>
        </label>
        <Shading node={node} />
        {original ? (
          <>
            <button className="secondary" onClick={() => s.select(original.id)}>
              <Link2 />
              {original.name}
            </button>
            <button
              className="smallButton"
              onClick={() => s.patch(node.id, { sourceId: null, geometry: g }, 'Make independent')}
            >
              <Unlink />
              Make independent
            </button>
          </>
        ) : g.kind === 'source' ? (
          <>
            <button className="sourceLine" onClick={() => s.show('source')}>
              <Braces />
              Sculta-Pipe <small>{g.source.split('\n').length} lines</small>
            </button>
            {diag?.parameters
              ?.filter((p) => p.editable)
              .slice(0, 12)
              .map((p) => (
                <div className="pair" key={p.name}>
                  <span className="ellipsis" title={p.name}>
                    {p.name}
                  </span>
                  <NumberField
                    label={'Parameter ' + p.name}
                    value={p.value}
                    step={0.1}
                    commit={(v) =>
                      s.run(async () => {
                        const definition = parametricVariant(g, { [p.name]: v })
                        await s.store.apply(
                          [{ op: 'update', id: node.id, patch: { geometry: definition } }],
                          { ...s.stamp, label: 'Set ' + p.name },
                        )
                      })
                    }
                  />
                </div>
              ))}
          </>
        ) : (
          <>
            <label className="pair">
              Shape
              <select
                value={g.kind}
                onChange={(e) => set(defaultGeometry(e.target.value as Primitive['kind']))}
              >
                {Object.keys(dimensions).map((k) => (
                  <option value={k} key={k}>
                    {humanize(k)}
                  </option>
                ))}
              </select>
            </label>
            <ShapeFields shape={g} change={(shape) => set(shape)} />
            {stack.map((op, i) => (
              <div className="operation fields" key={i}>
                <div className="row">
                  <strong>{humanize(op.kind)}</strong>
                  <div>
                    <IconButton
                      icon={ChevronUp}
                      disabled={i === 0}
                      label="Move operation earlier"
                      onClick={() => {
                        const next = stack.slice()
                        next.splice(i, 1)
                        next.splice(i - 1, 0, op)
                        apply(next)
                      }}
                    />
                    <IconButton
                      icon={X}
                      label="Remove operation"
                      onClick={() => apply(stack.filter((_, k) => k !== i))}
                    />
                  </div>
                </div>
                <Operation op={op} change={(item) => apply(stack.map((v, k) => (k === i ? item : v)))} />
              </div>
            ))}
            <Menu
              right
              className="secondary"
              label="Add operation"
              items={ops.map((kind) => ({
                name: humanize(kind),
                click: () => apply([...stack, defaultOperation(kind)]),
              }))}
            >
              <Plus />
              Add operation
              <ChevronDown />
            </Menu>
          </>
        )}
      </Group>
      {diag && (
        <Group
          title="Diagnostics"
          folded
          aside={
            <span className="good">
              {diag.watertight ? <CheckCircle2 /> : <AlertTriangle />}
              {diag.watertight ? 'Watertight' : 'Check mesh'}
            </span>
          }
        >
          <small>Local size · mm</small>
          <strong>{diag.size.map((n) => short(n)).join(' × ')}</strong>
          <div className="row">
            <span>Triangles</span>
            {diag.triangles.toLocaleString('en-US')}
          </div>
          <div className="row">
            <span>Components</span>
            {diag.components}
          </div>
          <div className="row">
            <span>Non-manifold edges</span>
            {diag.nonManifoldEdges}
          </div>
          <div className="row">
            <span>Boundary edges</span>
            {diag.boundaryEdges}
          </div>
          <div className="row">
            <span>Volume</span>
            {short(diag.volume)} mm³
          </div>
          {diag.precision && (
            <>
              <div className="row">
                <span>Suggested tolerance</span>
                {+diag.precision.toleranceMm.toPrecision(3)} mm
              </div>
              {diag.precision.recommendedBevelMm !== null && (
                <div className="row">
                  <span>Bevel guide</span>
                  {+diag.precision.recommendedBevelMm.toPrecision(3)} mm
                </div>
              )}
              <small>Local estimates. Test the final bevel against the solid.</small>
            </>
          )}
          {diag.profiles?.slice(0, 8).map((p) => (
            <div key={p.name} className="row">
              <span className="ellipsis" title={p.name}>
                {p.name}
              </span>
              <small>
                {p.points} points · {p.validation}
              </small>
            </div>
          ))}
          {diag.warnings.slice(0, 12).map((w, i) => (
            <small key={i} className="warn">
              {w}
            </small>
          ))}
        </Group>
      )}
    </>
  )
}
export function SourceEditor({ node }: { node: SceneNode }) {
  const s = useStudio(),
    g = node.geometry!
  const [text, set] = useState(g.kind === 'source' ? g.source : geometrySource(g))
  const [scene, multi] = useState(g.kind === 'source' && !!g.scene)
  const editor = useRef<HTMLTextAreaElement>(null)
  const lines = useRef<HTMLDivElement>(null)
  const [doc] = useState(s.doc)
  const gutter = useMemo(
    () => Array.from({ length: text.split('\n').length }, (_, i) => i + 1).join('\n'),
    [text],
  )
  const [kernel, diagnose] = useState<GeometryIssue[]>([])
  const reveal = ({ line, offset, end }: { line: number; offset: number; end: number }) => {
    const el = editor.current
    if (!el) return
    el.focus()
    el.setSelectionRange(offset, Math.max(offset + 1, end))
    el.scrollTop = Math.max(0, (line - 3) * parseFloat(getComputedStyle(el).lineHeight))
    const column = offset - (text.lastIndexOf('\n', offset - 1) + 1)
    el.scrollLeft = Math.max(0, (column - 5) * 7.2)
  }
  const [report, showReport] = useState('')
  const names = useMemo(() => sourceIndex(text), [text])
  const commands = useMemo<Command[]>(() => {
    if (g.kind === 'source' && !!g.scene === scene && g.source !== text) {
      let a = 0,
        b = g.source.length,
        c = text.length
      while (a < b && a < c && g.source[a] === text[a]) a++
      while (b > a && c > a && g.source[b - 1] === text[c - 1]) {
        b--
        c--
      }
      if (b === a && a > 0) a--
      if (b === a && b < g.source.length) {
        b++
        c++
      }
      if (b > a && b - a <= 65536 && c - a <= 65536)
        return [
          {
            op: 'patchSource',
            id: node.id,
            offset: a,
            find: g.source.slice(a, b),
            replaceWith: text.slice(a, c),
          },
        ]
    }
    return [
      {
        op: 'update',
        id: node.id,
        patch: { geometry: { ...(g.kind === 'source' ? g : {}), kind: 'source', source: text, scene } },
      },
    ]
  }, [text, g, scene, node.id])
  const [error, fail] = useState('')
  const [stamp] = useState(s.stamp)
  const [busy, working] = useState(false)
  function clear() {
    showReport('')
    fail('')
    diagnose([])
  }
  function problem(error: unknown) {
    const faults = reportedIssues(error)
    diagnose(faults)
    fail(errorMessage(error))
    if (faults.length) reveal(faults[0])
  }
  function estimate() {
    clear()
    try {
      const after = s.store.planEdit(commands, stamp)
      const r = editWork(s.doc, after, commands.length, (id) => s.model.diagnostics(id))
      const bytes = (value: number) => +(value / 1048576).toFixed(2) + ' MiB'
      const count = r.measuredTriangles + r.knownTriangles + r.approximateTriangles
      const summary =
        r.nodes.toLocaleString() +
        ' objects · ' +
        r.newDefinitions +
        ' to compile · ' +
        (r.approximateTriangles ? '≈ ' : '') +
        count.toLocaleString() +
        ' triangles' +
        (r.unknownSolids ? ' + ' + r.unknownSolids + ' unmeasured' : '') +
        ' · ' +
        bytes(r.estimatedBytes) +
        ' project · ' +
        bytes(r.workingBytes) +
        ' estimated working data'
      if (r.blockers.length) fail(r.blockers.join('\n'))
      else
        showReport(
          summary +
            '. ' +
            (r.unknownSolids ? 'Validate to model the remaining solids. ' : '') +
            r.warnings.filter((w) => !w.includes('dryRun')).join(' '),
        )
    } catch (error) {
      problem(error)
    }
  }
  async function save(test = false) {
    working(true)
    clear()
    try {
      if (test) {
        await s.store.preview(commands, stamp)
        showReport('Validated against the current scene. No changes saved.')
        return
      }
      await s.store.apply(commands, { ...stamp, label: 'Edit Sculta source' })
      s.show()
    } catch (e) {
      problem(e)
    } finally {
      working(false)
    }
  }
  return (
    <Modal
      title={'Sculta-Pipe · ' + node.name}
      wide
      onClose={() => {
        if (!busy) s.show()
      }}
    >
      <div className="sourceTools">
        <p>
          Model in millimetres.{' '}
          {g.kind !== 'source' ? 'Apply to replace the parameter form.' : 'Ctrl + Enter applies this edit.'}
        </p>
        <SourceHelp doc={doc} />
      </div>
      {!!names.length && (
        <div className="row sourceFind">
          <select
            aria-label="Go to definition"
            value=""
            onChange={(e) => {
              if (e.target.value) reveal(names[+e.target.value])
            }}
          >
            <option value="">Go to definition…</option>
            {names.map((n, i) => (
              <option value={i} key={i}>
                {n.line}　{n.name}
              </option>
            ))}
          </select>
          <small>
            {commands[0]?.op === 'patchSource'
              ? 'Targeted edit · ' + commands[0].find.length + ' characters'
              : names.length + ' definitions'}
          </small>
        </div>
      )}
      <div className="sourceEntry">
        <div className="sourceLines" aria-hidden="true" ref={lines}>
          {gutter}
        </div>
        <textarea
          ref={editor}
          className="code"
          autoFocus
          aria-label="Sculta source"
          value={text}
          readOnly={busy}
          spellCheck={false}
          wrap="off"
          onScroll={(e) => {
            if (lines.current) lines.current.scrollTop = e.currentTarget.scrollTop
          }}
          onChange={(e) => {
            set(e.target.value)
            clear()
          }}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !busy) save()
          }}
        />
      </div>
      <SourceAnalysis doc={doc} text={text} scene={scene} kernel={kernel} jump={reveal} />
      <label>
        <input
          type="checkbox"
          checked={scene}
          disabled={busy}
          onChange={(e) => {
            multi(e.target.checked)
            clear()
          }}
        />{' '}
        Include all named parts
      </label>
      {resolvedMaterial(s.doc, node) && (
        <p>
          The object finish overrides source colors. Region assignments take priority. Choose Use source in
          Material to show inline finishes.
        </p>
      )}
      {report && !error && <p role="status">{report}</p>}
      {error && !kernel.length && <pre role="alert">{error}</pre>}
      <div className="actions">
        <a
          href="https://github.com/wrong-nebula/sculta/blob/v0.4.7/llms.txt"
          target="_blank"
          rel="noreferrer"
        >
          Syntax reference
        </a>
        {busy ? (
          <button onClick={() => s.store.cancel()}>Cancel modeling</button>
        ) : (
          <>
            <button className="secondary" onClick={estimate}>
              Estimate scene
            </button>
            <button className="secondary" onClick={() => save(true)}>
              Validate
            </button>
            <button className="primary" onClick={() => save()}>
              Apply source
            </button>
          </>
        )}
      </div>
    </Modal>
  )
}
