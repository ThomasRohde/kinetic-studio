// SPDX-License-Identifier: GPL-3.0-or-later
// The output folder of a hidden Studio window. The page asks for a file by
// name only. This side decides the folder and never changes an older file.
import { mkdirSync, openSync, closeSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import path from 'node:path'

const chunk = 3 * 1024 * 1024
const limit = 512 * 1024 * 1024
const refuse = (name, message) => Object.assign(Error(message), { name })

function checked(name) {
  if (
    typeof name !== 'string' ||
    !/^[^\p{Cc}/\\:*?"<>|]{1,200}$/u.test(name) ||
    /^\.|[. ]$/.test(name) ||
    /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name)
  )
    throw refuse('TypeError', 'This is not a plain file name.')
  return name
}

export class Output {
  #own = new Set()
  #count = 0
  constructor(folder) {
    this.folder = path.resolve(folder)
  }

  /** Answer one request. `read(offset, length)` gives part of the file as base64. */
  async handle({ op, name, create, size }, read) {
    const file = path.join(this.folder, checked(name))
    if (op === 'open') return this.#open(file, create === true)
    // A file that this window did not create stays as it is.
    if (!this.#own.has(file)) throw refuse('NotAllowedError', 'Studio did not create this file.')
    if (op === 'remove') {
      rmSync(file, { force: true })
      this.#own.delete(file)
      return {}
    }
    if (op === 'write') return this.#write(file, size, read)
    throw refuse('TypeError', 'Unknown file request.')
  }

  #open(file, create) {
    const found = statSync(file, { throwIfNoEntry: false })
    if (found?.isDirectory()) throw refuse('TypeMismatchError', 'A folder has this name.')
    // Other windows use this folder too. Studio then tries the next number.
    const taken = () => refuse('NoModificationAllowedError', 'Another program uses this name.')
    if (found && create && !this.#own.has(file)) throw taken()
    if (found) return { size: found.size }
    if (!create) throw refuse('NotFoundError', 'There is no file with this name.')
    mkdirSync(this.folder, { recursive: true })
    try {
      closeSync(openSync(file, 'wx'))
    } catch (error) {
      if (error.code === 'EEXIST') throw taken()
      throw error
    }
    this.#own.add(file)
    return { size: 0 }
  }

  async #write(file, size, read) {
    if (!Number.isSafeInteger(size) || size < 0 || size > limit)
      throw refuse('QuotaExceededError', 'A file can have at most 512 MiB.')
    // The final name shows either the old content or the complete new content.
    const part = path.join(this.folder, `.studio-${process.pid}-${++this.#count}.part`)
    const target = openSync(part, 'wx')
    try {
      try {
        for (let offset = 0; offset < size;) {
          const bytes = Buffer.from(await read(offset, Math.min(chunk, size - offset)), 'base64')
          if (!bytes.length || offset + bytes.length > size) throw Error('The file data is not complete.')
          for (let done = 0; done < bytes.length;) done += writeSync(target, bytes, done)
          offset += bytes.length
        }
      } finally {
        closeSync(target)
      }
      renameSync(part, file)
    } catch (error) {
      rmSync(part, { force: true })
      throw error
    }
    return { size: statSync(file).size }
  }
}
