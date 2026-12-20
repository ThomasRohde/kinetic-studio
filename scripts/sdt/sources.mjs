// SPDX-License-Identifier: GPL-3.0-or-later
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import assert from 'node:assert/strict'

export const cache = resolve(process.env.SDT_SOURCES || '.test/distribution/sdt')
export const archives = {
  sdt: {
    file: 'sdt-83.0.0.tar.gz',
    root: 'SDT-0509de418e7bebc8b37866b3b4458e0acc8cf1f4',
    url: 'https://codeload.github.com/SkAT-VG/SDT/tar.gz/0509de418e7bebc8b37866b3b4458e0acc8cf1f4',
    sha256: '4fba31525e98e01b78116c2d8e84da1f8866b99a5e0855b329fc5000d93b901b',
  },
  builder: {
    file: 'json-builder.tar.gz',
    root: 'json-builder-84eb75a53ef9b093cc8d501a7719a45409c56c6f',
    url: 'https://codeload.github.com/ChromaticIsobar/json-builder/tar.gz/84eb75a53ef9b093cc8d501a7719a45409c56c6f',
    sha256: 'a22bda778b0286e4e57280fc9a97c3df4d267f9aab2e7e347b362002e8b3087c',
  },
  parser: {
    file: 'json-parser.tar.gz',
    root: 'json-parser-94f66d8f83c1d84ccccd7540ec2f51cf8325d272',
    url: 'https://codeload.github.com/json-parser/json-parser/tar.gz/94f66d8f83c1d84ccccd7540ec2f51cf8325d272',
    sha256: '2ae5151213b51bf4b1baf8363c498c60f183fc8eb1a86ccc53f669b80d442f4e',
  },
  zig: {
    file: 'zig-0.14.1.tar.xz',
    root: 'zig-0.14.1',
    url: 'https://ziglang.org/download/0.14.1/zig-0.14.1.tar.xz',
    sha256: '237f8abcc8c3fd68c70c66cdbf63dce4fb5ad4a2e6225ac925e3d5b4c388f203',
  },
}

export function fetchChecked(url, file, sha) {
  if (!existsSync(file))
    execFileSync(process.platform === 'win32' ? 'curl.exe' : 'curl', [
      '--fail',
      '--silent',
      '--show-error',
      '--location',
      '--retry',
      '3',
      '--proto',
      '=https',
      '--output',
      file,
      url,
    ])
  const actual = createHash('sha256').update(readFileSync(file)).digest('hex')
  assert.equal(
    actual,
    sha,
    'Unexpected archive for ' + url + '. Review upstream before updating the checksum.',
  )
  return file
}

export function source({ file, sha256, url }) {
  mkdirSync(cache, { recursive: true })
  return fetchChecked(url, join(cache, file), sha256)
}

/** Unpack into a new private directory on every build. Retain the checked
 * archives and compiler caches, but no stale inputs from earlier builds. */
export function withScratch(callback) {
  mkdirSync(cache, { recursive: true })
  const dir = mkdtempDisposableSync(join(cache, 'sdt-'))
  try {
    return callback(dir.path)
  } finally {
    assert.equal(dirname(realpathSync(dir.path)), realpathSync(cache))
    dir.remove()
  }
}
