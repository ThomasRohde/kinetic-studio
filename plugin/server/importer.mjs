// SPDX-License-Identifier: GPL-3.0-or-later
// Read one media file on this computer and pass it to the open project. The
// file goes to the Studio window only, so its bytes never enter the chat.
import { open } from 'node:fs/promises'
import path from 'node:path'

const kinds = {
  '.wav': 'audio',
  '.mp3': 'audio',
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.webp': 'image',
  '.glb': 'model',
}
const limits = { audio: 8, image: 8, model: 32 }
const chunk = 48 * 1024
const refused = (message) => ({ ok: false, code: 'invalid', message })

export const importTool = {
  name: 'studio_import',
  description:
    'Import a WAV, MP3, PNG, JPEG, WebP or GLB file from this computer into the open project, for instance music that you made. Give the full path and the current projectId and revision. Audio and images can have 8 MiB, a GLB 32 MiB. The answer has the asset ID and the new revision.',
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', maxLength: 4096, description: 'Full path of the file.' },
      projectId: { type: 'string' },
      revision: { type: 'integer' },
      name: { type: 'string', maxLength: 128, description: 'Name in the project. The file name if omitted.' },
      replaceId: { type: 'string', description: 'Asset to replace, with all its uses.' },
    },
    required: ['path', 'projectId', 'revision'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false, destructiveHint: false },
}

/** `call(name, input)` runs one Studio tool. */
export async function importFile(input, call, signal) {
  const { path: file, projectId, revision, name, replaceId } = input ?? {}
  if (typeof file !== 'string' || !path.isAbsolute(file)) return refused('Give the full path of the file.')
  const media = kinds[path.extname(file).toLowerCase()]
  if (!media) return refused('Use a WAV, MP3, PNG, JPEG, WebP or GLB file.')
  let source
  try {
    source = await open(file, 'r')
  } catch (error) {
    return refused(error.code === 'ENOENT' ? 'There is no file at this path.' : 'This file cannot be read.')
  }
  const send = (fields) => call('asset_import', { projectId, revision, ...fields })
  let transferId
  try {
    const stats = await source.stat()
    if (!stats.isFile() || !stats.size) return refused('Choose a file that is not empty.')
    if (stats.size > limits[media] * 1024 * 1024)
      return refused(
        `This file has ${(stats.size / 1024 ** 2).toFixed(1)} MiB. The limit is ${limits[media]} MiB.` +
          (media === 'audio' ? ' Save it as 16-bit PCM or MP3, or split it.' : ''),
      )
    const begin = await send({
      action: 'begin',
      media,
      name: name ?? path.basename(file).slice(0, 128),
      size: stats.size,
      ...(replaceId ? { replaceId } : {}),
    })
    if (!begin?.ok) return begin
    transferId = begin.transferId
    const part = Buffer.alloc(Math.min(chunk, begin.maxBytes ?? chunk))
    for (let offset = 0; offset < stats.size;) {
      signal?.throwIfAborted()
      const { bytesRead } = await source.read(part, 0, Math.min(part.length, stats.size - offset), offset)
      if (!bytesRead) return refused('The file changed during the import. Try again.')
      const data = part.subarray(0, bytesRead).toString('base64')
      const next = await send({ action: 'append', transferId, offset, data })
      if (!next?.ok) return next
      offset += bytesRead
    }
    const result = await send({ action: 'finish', transferId })
    if (result?.ok) transferId = undefined
    return result
  } finally {
    await source.close()
    // Release a failed transfer. Studio also ends an idle one by itself.
    if (transferId) await send({ action: 'cancel', transferId }).catch(() => {})
  }
}
