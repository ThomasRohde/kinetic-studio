// SPDX-License-Identifier: GPL-3.0-or-later
// Many Claude apps give a tool's picture to Claude only. Also save each one as
// a file, so that Claude can show it to the user.
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const keep = 100
const own = /^studio-\d{8}T\d{9}Z-\d+\.png$/
let count = 0

/** Return the content blocks to add to a tool result. */
export function savePictures(content, root) {
  const pictures = content.filter((block) => block.type === 'image' && block.mimeType === 'image/png')
  if (!pictures.length) return []
  const folder = path.join(root, 'pictures')
  try {
    mkdirSync(folder, { recursive: true })
    const files = pictures.map(({ data }) => {
      const stamp = new Date().toISOString().replace(/[-:.]/g, '')
      const file = path.join(folder, `studio-${stamp}-${++count}.png`)
      writeFileSync(file, Buffer.from(data, 'base64'), { flag: 'wx' })
      return file
    })
    const saved = readdirSync(folder).filter((name) => own.test(name))
    for (const name of saved.sort().slice(0, -keep)) rmSync(path.join(folder, name), { force: true })
    return [
      {
        type: 'text',
        text:
          'Saved on the computer that runs Studio: ' +
          files.join(', ') +
          '. The user may not see this picture. If they asked to see it, show them the file or give them its path.',
      },
    ]
  } catch (error) {
    return [{ type: 'text', text: 'The picture was not saved as a file. ' + error.message }]
  }
}
