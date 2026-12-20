/**
 * Node-side adapter for a file the operator has authorized for this specific
 * site and tab. The host provides callTool(name, input) -> decoded site result.
 * Never obtain a path from the page. Only the base name and asset bytes cross
 * the site-tool boundary. There is no listener or additional network service.
 */
import { open } from 'node:fs/promises'
import { basename } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

export const transferImage = (options) => transferAsset(options, 'image')

export async function transferAsset(
  { callTool, file, projectId, revision, signal, onProgress, replaceId },
  media,
) {
  assert(media === 'audio' || media === 'image')
  assert(typeof projectId === 'string' && Number.isSafeInteger(revision), 'Inspect the target project first.')
  signal?.throwIfAborted()
  const src = await open(file, 'r')
  let transferId
  const send = async (args) => {
    signal?.throwIfAborted()
    const result = await callTool('asset_import', { projectId, revision, ...args })
    if (!result?.ok) throw Error('Asset transfer failed (' + String(result?.code ?? 'transport') + ')')
    assert.equal(result.projectId, projectId, 'Project changed during transfer')
    return result
  }
  try {
    const { size } = await src.stat().then((stats) => {
      assert(stats.isFile(), 'Choose a regular file.')
      return stats
    })
    assert(size > 0 && size <= 8 * 1024 * 1024, 'Choose a nonempty file up to 8 MiB.')
    const name = basename(file)
    const begin = await send({
      action: 'begin',
      size,
      name,
      ...(media === 'audio' ? { media } : {}),
      ...(replaceId ? { replaceId } : {}),
    })
    transferId = begin.transferId
    assert(typeof transferId === 'string' && transferId.length <= 96)
    assert.equal(begin.revision, revision)
    assert.equal(begin.offset, 0)
    assert(Number.isSafeInteger(begin.maxBytes) && begin.maxBytes >= Math.ceil(size / 2048))
    const part = Buffer.alloc(Math.min(size, 49152, begin.maxBytes))
    const hash = createHash('sha256')
    let offset = 0,
      chunks = 0
    while (offset < size) {
      signal?.throwIfAborted()
      const { bytesRead } = await src.read(part, 0, Math.min(size - offset, part.length), offset)
      assert(bytesRead > 0, 'File changed during transfer.')
      const slice = part.subarray(0, bytesRead)
      hash.update(slice)
      const next = await send({ action: 'append', transferId, offset, data: slice.toString('base64') })
      offset += bytesRead
      chunks++
      assert.equal(next.offset, offset)
      assert.equal(next.revision, revision)
      onProgress?.({ offset, size, chunks })
    }
    const result = await send({ action: 'finish', transferId })
    transferId = undefined
    const asset = result.assets[0]
    assert.equal(asset.hash, hash.digest('hex'))
    assert.equal(asset.size, size)
    return { asset, chunks, projectId, revision: result.revision, reused: !!result.reused }
  } finally {
    await src.close()
    if (transferId) {
      // Release a failed stream, including when a human edit changed the
      // revision. Never send more bytes or apply a material on reinspection.
      try {
        const stamp = await callTool('scene_inspect', { limit: 1 })
        if (stamp?.ok && stamp.projectId === projectId)
          await callTool('asset_import', {
            projectId,
            revision: stamp.revision,
            action: 'cancel',
            transferId,
          })
      } catch {
        /* The browser also expires idle transfers. */
      }
    }
  }
}
