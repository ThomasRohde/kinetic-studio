// SPDX-License-Identifier: GPL-3.0-or-later
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { zipSync } from 'three/addons/libs/fflate.module.js'
import type { Plugin } from 'vite'

export const site = 'https://thomasrohde.github.io/kinetic-studio/'
export const zipName = 'kinetic-studio-plugin.zip'

/** Pack the plugin folder and the catalog that lets Claude Code install it by
 * address. The same files always give the same bytes. */
export function packPlugin(dir: string, base = site) {
  const paths = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== '.DS_Store')
    .map((entry) => join(entry.parentPath, entry.name))
  const files = Object.fromEntries(
    paths
      .map((path) => [path.slice(dir.length + 1).replaceAll('\\', '/'), path])
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([name, path]) => ['kinetic-studio/' + name, new Uint8Array(readFileSync(path))]),
  )
  // Zip times have no time zone, so a local date gives the same bytes anywhere.
  const zip = zipSync(files, { level: 9, mtime: new Date(1980, 0, 1) })
  const sha256 = createHash('sha256').update(zip).digest('hex')
  const { name, description, author } = JSON.parse(
    readFileSync(join(dir, '.claude-plugin/plugin.json'), 'utf8'),
  )
  const catalog = {
    name: 'kinetic-studio',
    description: 'The Kinetic Studio plugin for Claude',
    owner: author,
    // The version stays in plugin.json. The query keeps an old cached zip from
    // being checked against a new digest.
    plugins: [
      {
        name,
        description,
        source: {
          source: 'archive',
          url: base + 'plugin/' + zipName + '?sha256=' + sha256.slice(0, 12),
          sha256,
        },
      },
    ],
  }
  return { zip, catalog: JSON.stringify(catalog, null, 2) + '\n' }
}

/** Publish both files under `plugin/` in the build and in the dev server. */
export function claudePlugin(): Plugin {
  const dir = resolve('plugin')
  return {
    name: 'claude-plugin-download',
    generateBundle() {
      const { zip, catalog } = packPlugin(dir)
      this.emitFile({ type: 'asset', fileName: 'plugin/' + zipName, source: zip })
      this.emitFile({ type: 'asset', fileName: 'plugin/marketplace.json', source: catalog })
    },
    configureServer(server) {
      server.middlewares.use(server.config.base + 'plugin/', (request, response, next) => {
        const path = request.url?.split('?')[0]
        if (path === '/' + zipName)
          response.writeHead(200, { 'Content-Type': 'application/zip' }).end(packPlugin(dir).zip)
        else if (path === '/marketplace.json')
          response.writeHead(200, { 'Content-Type': 'application/json' }).end(packPlugin(dir).catalog)
        else next()
      })
    },
  }
}
