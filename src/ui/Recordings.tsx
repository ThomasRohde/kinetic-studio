import { useState, useEffect, useRef } from 'react'
import { Upload, Play, Trash2, Replace, Link2, Unlink2 } from 'lucide-react'
import { type AudioAsset, isAudio } from '../core/schema'
import type { AcousticSource, SoundPatch } from '../sound/schema'
import { Group, IconButton, NumberField, TextField } from './controls'
import { short, useStudio } from './state'

function Waveform({ asset, start, end }: { asset: AudioAsset; start: number; end: number }) {
  const s = useStudio()
  const [wave, set] = useState('')
  useEffect(() => {
    const task = new AbortController()
    set('')
    void s.assets
      .samples(asset, task.signal)
      .then((pcm) => {
        if (task.signal.aborted) return
        const scale = pcm.length / 320
        let wave = ''
        for (let i = 0; i < 320; i++) {
          let lo = 0,
            hi = 0
          for (let n = Math.floor(i * scale); n < Math.floor((i + 1) * scale); n++) {
            lo = Math.min(lo, pcm[n])
            hi = Math.max(hi, pcm[n])
          }
          wave += 'M' + i + ' ' + short(27 - 25 * hi, 1) + 'V' + short(27.5 - 25 * lo, 1)
        }
        set(wave)
      })
      .catch((e) => {
        if (!task.signal.aborted) s.message(String(e), true)
      })
    return () => task.abort()
  }, [asset, s])
  return (
    <svg className="waveform" viewBox="0 0 320 54" preserveAspectRatio="none" aria-label="Recording waveform">
      <rect
        x={(320 * start) / asset.duration}
        y={0}
        width={(320 * (end - start)) / asset.duration}
        height={54}
        className="trim"
      />
      <path d={wave} />
    </svg>
  )
}

export function Recordings({
  source,
  change,
}: {
  source?: AcousticSource
  change: (patch: SoundPatch) => unknown
}) {
  const s = useStudio(),
    a = s.sound,
    recordings = s.doc.assets?.filter(isAudio) ?? []
  const input = useRef<HTMLInputElement>(null),
    replacing = useRef<string>(undefined)
  const [confirm, remove] = useState('')
  const show = (id: string) => {
    a.clipId = id
    remove('')
    s.notify()
  }
  const sample = recordings.find((r) => r.id === (a.clipId ?? source?.clip?.assetId)) ?? recordings[0]
  const clip = source?.clip?.assetId === sample?.id ? source?.clip : undefined
  const receive = async (files: File[], replaceId?: string) => {
    const reply = await s.workshop.importAudio(
      files.map((blob) => ({ blob, name: blob.name })),
      s.stamp,
      replaceId,
    )
    show(reply.assets[0].id)
    s.message(
      reply.reused ? 'Using the recording already in this project.' : 'Recording added to the project.',
    )
  }
  function choose(replace?: string) {
    replacing.current = replace
    if (!input.current) return
    input.current.multiple = !replace
    input.current.click()
  }
  return (
    <Group
      title="Recordings"
      folded={!a.picking && !source?.clip && !recordings.length}
      aside={<small>{recordings.length || 'WAV · MP3'}</small>}
    >
      <input
        hidden
        ref={input}
        type="file"
        accept=".wav,.mp3,audio/wav,audio/mpeg"
        aria-label="Choose recordings"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          if (files.length) void s.run(() => receive(files, replacing.current))
        }}
      />
      <button
        className="secondary"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.stopPropagation()
          e.preventDefault()
          const files = [...e.dataTransfer.files]
          if (files.length) void s.run(() => receive(files))
        }}
        onClick={() => choose()}
      >
        <Upload />
        Import WAV or MP3
      </button>
      {sample ? (
        <>
          <div className="soundControls">
            <select aria-label="Recording" value={sample.id} onChange={(e) => show(e.target.value)}>
              {recordings.map((r) => (
                <option value={r.id} key={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            <IconButton
              icon={Play}
              label="Preview original recording"
              onClick={() =>
                s.run(async () => {
                  await a.enable()
                  await a.hearClip(sample)
                })
              }
            />
            <IconButton icon={Replace} label="Replace recording" onClick={() => choose(sample.id)} />
            <IconButton
              icon={Trash2}
              label="Delete recording"
              disabled={
                s.doc.sound?.sources.some((v) => v.clip?.assetId === sample.id) ||
                s.doc.sound?.tracks?.some((t) => t.assetId === sample.id)
              }
              onClick={() => remove(sample.id)}
            />
          </div>
          {confirm === sample.id && (
            <button
              className="secondary"
              onClick={() => s.edit([{ op: 'removeAsset', id: sample.id }], 'Remove recording')}
            >
              Confirm removal
            </button>
          )}
          <label className="pair">
            <span>Name</span>
            <TextField
              label="Recording name"
              value={sample.name}
              commit={(name) =>
                s.run(() => s.workshop.ingest({ action: 'rename', name, replaceId: sample.id }, s.stamp))
              }
            />
          </label>
          <Waveform asset={sample} start={clip?.start ?? 0} end={clip?.end ?? sample.duration} />
          <small>
            {short(sample.duration, 3)} s · {sample.sampleRate / 1000} kHz ·{' '}
            {sample.channels === 1 ? 'Mono' : 'Stereo'} → spatial mono
          </small>
          {s.selected ? (
            <button
              className="secondary"
              onClick={() => change({ clip: clip ? null : { assetId: sample.id } })}
            >
              {clip ? <Unlink2 /> : <Link2 />}
              {clip ? 'Detach recording' : source?.clip ? 'Switch recording' : 'Attach to selection'}
            </button>
          ) : (
            <small>Select one or more objects to attach this sound.</small>
          )}
          {clip && (
            <>
              <div className="soundControls">
                <NumberField
                  label="Sample start"
                  prefix="In"
                  value={clip.start ?? 0}
                  min={0}
                  max={clip.end ?? sample.duration}
                  step={0.01}
                  suffix="s"
                  commit={(start) => change({ clip: { ...clip, start } })}
                />
                <NumberField
                  label="Sample end"
                  prefix="Out"
                  value={clip.end ?? sample.duration}
                  min={clip.start ?? 0}
                  max={sample.duration}
                  step={0.01}
                  suffix="s"
                  commit={(end) => change({ clip: { ...clip, end } })}
                />
              </div>
              <label className="pair">
                <span>Rate</span>
                <NumberField
                  label="Sample rate multiplier"
                  min={0.125}
                  max={8}
                  value={clip.rate ?? 1}
                  suffix="×"
                  step={0.01}
                  commit={(rate) => change({ clip: { ...clip, rate } })}
                />
              </label>
              <label className="soundCheck">
                <input
                  type="checkbox"
                  checked={!!clip.loop}
                  onChange={(e) => change({ clip: { ...clip, loop: e.target.checked } })}
                />
                Loop recording
              </label>
              <label className="soundCheck">
                <input
                  type="checkbox"
                  checked={!!clip.layer}
                  onChange={(e) => change({ clip: { ...clip, layer: e.target.checked } })}
                />
                Layer with synthesis
              </label>
              <small>Triggered by impacts and motion bindings. Add Continuous to play throughout.</small>
            </>
          )}
          <label className="soundCheck">
            <input
              type="checkbox"
              checked={a.shareClips}
              onChange={(e) => {
                a.shareClips = e.target.checked
                s.notify()
              }}
            />
            Allow sample previews
          </label>
          <small>
            Lets connected agents hear rendered excerpts containing these recordings until you switch project
            or change assets.
          </small>
        </>
      ) : (
        <small>Drop on Import or choose a file up to 8 MiB. Original audio travels with the project.</small>
      )}
    </Group>
  )
}
