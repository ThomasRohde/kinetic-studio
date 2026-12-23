import { useEffect, useRef, useState } from 'react'
import {
  Images,
  SwatchBook,
  Upload,
  Search,
  Trash2,
  RefreshCw,
  Check,
  Plus,
  LoaderCircle,
} from 'lucide-react'
import { solidSelection } from '../core/selection'
import { isImage } from '../core/schema'
import { uses } from '../surface/author'
import { recipes, channels, type Channel } from '../surface/recipes'
import { uid, errorMessage } from '../studio'
import { Modal, TextField, IconButton } from './controls'
import { receive, Thumb } from './Surface'
import { useStudio } from './state'

function bytes(n: number) {
  return n > 1048576 ? (n / 1048576).toFixed(2) + ' MiB' : Math.ceil(n / 1024) + ' KiB'
}
export default function SurfaceBrowser() {
  const s = useStudio(),
    assets = s.doc.assets ?? [],
    list = assets.filter(isImage),
    tab = s.surfaceTab,
    work = s.workshop
  const [images, render] = useState<Map<string, string>>(new Map())
  const [filter, search] = useState('')
  useEffect(() => {
    search('')
  }, [list.length])
  const [family, pickFamily] = useState('All')
  const [preset, pick] = useState('brass')
  const [share, setShare] = useState(false)
  const [slot, map] = useState<Channel>(s.surfaceSlot)
  const [error, fail] = useState('')
  const [confirm, remove] = useState<string>()
  const [neutral, neutralize] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const replacement = useRef<string>(undefined)
  const choose = (replace?: string) => {
    replacement.current = replace
    if (picker.current) {
      picker.current.multiple = !replace
      picker.current.click()
    }
  }
  useEffect(() => {
    if (tab !== 'materials') return
    const controller = new AbortController()
    void import('../surface/swatches')
      .then(({ renderSwatches }) => renderSwatches(controller.signal, render))
      .catch(() => {
        if (!controller.signal.aborted) fail('Preview unavailable. Apply a finish to see it on your model.')
      })
    return () => controller.abort()
  }, [tab])
  const match = (name: string) => name.toLowerCase().includes(filter.toLowerCase().trim())
  const shown = recipes.filter((r) => (family === 'All' || family === r.family) && match(r.name))
  const filtered = list.filter((a) => match(a.name + ' ' + a.mime))
  const image = filtered.find((a) => a.id === s.selectedImage) ?? filtered[0]
  const saved = (id: string) => s.doc.materials?.some((m) => Object.values(m.maps ?? {}).includes(id))
  const unusedImage = (id: string) => !saved(id) && !uses(s.doc, id).length
  const usedBy = image ? uses(s.doc, image.id) : []
  const recipe = shown.find((r) => r.id === preset) ?? shown[0]
  const isLibrary = tab === 'materials'
  const ids = solidSelection(s.doc).map((n) => n.id)
  const count = ids.length
  const busy = !!work.busy
  const run = async (fn: () => Promise<unknown>) => {
    fail('')
    try {
      await fn()
    } catch (e) {
      fail(errorMessage(e))
    }
  }
  const changeTab = (next: typeof tab) => {
    s.surfaceTab = next
    search('')
    fail('')
    remove(undefined)
    s.notify()
  }
  const close = () => {
    if (busy) work.cancel()
    s.show()
  }
  function apply() {
    void run(async () => {
      if (isLibrary && recipe)
        await work.apply(
          { ids, preset: recipe.id, shareAs: share && ids.length > 1 ? uid('finish') : undefined },
          { expectedSelectionRevision: s.store.selectionRevision },
        )
      else if (image)
        await work.apply(
          {
            ids,
            patch: {
              maps: { [slot]: image.id },
              ...(slot === 'baseColor' && neutral ? { color: '#ffffff', metalness: 0 } : {}),
            },
          },
          { expectedSelectionRevision: s.store.selectionRevision },
        )
      if (s.sheet === 'surfaces') s.show()
    })
  }
  const total = assets.reduce((sum, a) => sum + a.size, 0)
  return (
    <Modal title="Materials & images" wide onClose={close}>
      <input
        type="file"
        ref={picker}
        hidden
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []),
            id = replacement.current
          e.target.value = ''
          if (files.length)
            void run(async () => {
              changeTab('images')
              await receive(s, files, undefined, undefined, id)
            })
        }}
      />
      <div className="assetTop">
        <div className="seg">
          <button aria-pressed={isLibrary} onClick={() => changeTab('materials')}>
            <SwatchBook />
            Materials
          </button>
          <button disabled={busy} onClick={() => s.lab()}>
            Procedural
          </button>
          <button aria-pressed={!isLibrary} onClick={() => changeTab('images')}>
            <Images />
            Images · {list.length}
          </button>
        </div>
        <label className="search">
          <Search />
          <input
            aria-label="Search library"
            type="search"
            value={filter}
            placeholder="Search library"
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <button className="secondary" disabled={busy} onClick={() => choose()}>
          <Upload />
          Import images
        </button>
      </div>
      {isLibrary ? (
        <div className="surfaceCategories">
          {['All', ...new Set(recipes.map((r) => r.family))].map((f) => (
            <button key={f} onClick={() => pickFamily(f)} aria-pressed={f === family}>
              {f}
            </button>
          ))}
        </div>
      ) : (
        <div className="row">
          <small>
            {bytes(total)} of 48 MiB · {assets.length} of 64 assets
          </small>
          <button
            className="smallButton"
            disabled={!list.some((a) => unusedImage(a.id))}
            onClick={() => {
              const unused = list.filter((a) => unusedImage(a.id))
              if (unused.length)
                void run(() =>
                  s.store.apply(
                    unused.map((a) => ({ op: 'removeAsset', id: a.id })),
                    { label: 'Remove unused images' },
                  ),
                )
            }}
          >
            Remove unused
          </button>
        </div>
      )}
      <div className={'assetMain' + (isLibrary ? '' : ' hasSidebar')}>
        <div className="swatchGrid scroll">
          {isLibrary
            ? shown.map((r) => (
                <button className="swatch" key={r.id} aria-pressed={r === recipe} onClick={() => pick(r.id)}>
                  {images.has(r.id) ? (
                    <img src={images.get(r.id)} alt="" />
                  ) : (
                    <i style={{ background: r.material.color }} />
                  )}
                  <span>{r.name}</span>
                </button>
              ))
            : filtered.map((a) => (
                <button
                  className="swatch imageCard"
                  key={a.id}
                  aria-pressed={a.id === image?.id}
                  onClick={() => {
                    s.selectedImage = a.id
                    remove(undefined)
                    s.notify()
                  }}
                >
                  <Thumb asset={a} />
                  <span title={a.name}>{a.name}</span>
                </button>
              ))}
          {!(isLibrary ? shown : filtered).length && (
            <div className="noSurfaces">
              {!isLibrary && !list.length ? (
                <button onClick={() => choose()}>
                  <Plus />
                  Drop, paste or choose an image
                  <small>PNG, JPEG or WebP · up to 8 MiB and 4096 px per side</small>
                </button>
              ) : (
                'No matches'
              )}
            </div>
          )}
        </div>
        {!isLibrary && image && (
          <div className="imageInfo scroll">
            <div className="photo">
              <Thumb asset={image} />
            </div>
            <TextField
              value={image.name}
              label="Image name"
              commit={(name) =>
                run(() => work.ingest({ action: 'rename', name, replaceId: image.id }, s.stamp))
              }
            />
            <small>
              {image.width} × {image.height} · {image.mime.slice(6).toUpperCase()} · {bytes(image.size)}
            </small>
            <div className="row">
              <button className="secondary" onClick={() => choose(image.id)} disabled={busy}>
                <RefreshCw />
                Replace
              </button>
              <IconButton
                icon={Trash2}
                label={usedBy.length ? 'Remove maps before deleting' : 'Delete image'}
                disabled={!!usedBy.length || saved(image.id) || busy}
                onClick={() => remove(image.id)}
              />
            </div>
            {confirm === image.id && (
              <button
                className="danger"
                onClick={() =>
                  run(() => s.store.apply([{ op: 'removeAsset', id: image.id }], { label: 'Delete image' }))
                }
              >
                Confirm removal
              </button>
            )}
            <small>
              {usedBy.length
                ? 'Used by ' + usedBy.length + ' · replacement affects all'
                : saved(image.id)
                  ? 'Used by a named material'
                  : 'Unused image'}
            </small>
            {usedBy.length > 0 && (
              <button
                className="smallButton usage"
                title={usedBy
                  .map((n) => n.name)
                  .join(', ')
                  .slice(0, 512)}
                onClick={() => {
                  s.store.select(usedBy.map((n) => n.id))
                  s.show()
                }}
              >
                Select {usedBy[0].name}
                {usedBy.length > 1 ? ' + ' + (usedBy.length - 1) : ''}
              </button>
            )}
          </div>
        )}
      </div>
      {!isLibrary && image && (
        <div className="row">
          <label className="row">
            Assign to
            <select
              aria-label="Assign to channel"
              value={slot}
              onChange={(e) => map(e.target.value as Channel)}
            >
              {(Object.keys(channels) as Channel[]).map((k) => (
                <option key={k} value={k}>
                  {channels[k]}
                </option>
              ))}
            </select>
          </label>
          {slot === 'baseColor' && (
            <label className="tick">
              <input type="checkbox" checked={neutral} onChange={(e) => neutralize(e.target.checked)} />
              White tint · nonmetal
            </label>
          )}
        </div>
      )}
      {(error || s.notice?.error) && <p role="alert">{error || s.notice?.text}</p>}
      <div className="actions assetFooter">
        <div>
          {busy ? (
            <span className="row">
              <LoaderCircle className="spin" />
              {work.busy}
            </span>
          ) : !count ? (
            <small>Select solids to apply a finish</small>
          ) : isLibrary && count > 1 ? (
            <label className="tick">
              <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} />
              Link these materials
            </label>
          ) : (
            <small>{isLibrary ? recipe?.name : 'Drop or paste images here'}</small>
          )}
          {isLibrary && recipe?.license && (
            <div>
              <small>
                {recipe.name} adds an image under {recipe.license}
              </small>
            </div>
          )}
        </div>
        <button className="secondary" onClick={close}>
          {busy ? 'Cancel' : 'Close library'}
        </button>
        <button
          className="primary"
          disabled={!count || busy || !(isLibrary ? recipe : image)}
          onClick={apply}
        >
          <Check />
          Apply to {count || 'selection'}
          {count ? (count === 1 ? ' solid' : ' solids') : ''}
        </button>
      </div>
    </Modal>
  )
}
