import type { Job, Deliverable } from './jobs'
type Delivery = NonNullable<Job['delivery']>
type LocalSave = Window & {
  showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle>
}
export const supportsSave = () => typeof (window as LocalSave).showSaveFilePicker === 'function'

/** Only called by a visible user control. An anchor click gives no receipt.
 * On supporting hosts an explicit Save as can verify the final byte count. */
export async function deliver(job: Job, { blob, name }: Deliverable, pick = false): Promise<Delivery> {
  const attempts = (job.delivery?.attempts ?? 0) + 1
  const report = (state: Delivery['state'], message: string): Delivery => ({
    time: Date.now(),
    attempts,
    state,
    message,
  })
  let choosing = false
  try {
    if (pick) {
      const host = window as LocalSave
      if (!host.showSaveFilePicker) throw Error('Save as is unavailable here. Use Download.')
      choosing = true
      const handle = await host.showSaveFilePicker({ suggestedName: name })
      choosing = false
      const writer = await handle.createWritable()
      try {
        await writer.write(blob)
        await writer.close()
      } catch (error) {
        await writer.abort().catch(() => {})
        throw error
      }
      const saved = await handle.getFile()
      if (saved.size !== blob.size)
        throw Error('File size differs from the completed output. Retry from Jobs.')
      return report('saved', 'Saved ' + saved.name + ' · ' + saved.size.toLocaleString() + ' bytes verified')
    }
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    try {
      link.href = url
      link.download = name
      document.body.append(link)
      link.click()
      return report('initiated', 'Download requested. Check your browser for completion. Retry from Jobs.')
    } finally {
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 60000)
    }
  } catch (error) {
    if (choosing && error instanceof Error && error.name === 'AbortError')
      return report('cancelled', 'No destination selected. The output is still available.')
    return report(
      'failed',
      (error instanceof Error ? error.message : 'Delivery failed.') + ' Retry from Jobs.',
    )
  }
}
