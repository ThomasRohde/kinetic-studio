import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { createReadStream, lstatSync } from 'node:fs'
import { resolve } from 'node:path'
import { pipeline } from 'node:stream'
import { claudePlugin } from './scripts/plugin/pack.ts'

export default defineConfig({
  base: '/kinetic-studio/',
  plugins: [
    react(),
    claudePlugin(),
    {
      name: 'studio-source-downloads',
      // Vite normally treats .gz as HTTP compression. Downloadable source
      // archives must reach the browser with their SHA256SUMS bytes intact.
      configurePreviewServer(server) {
        const { base, root, environments } = server.config
        const dir = resolve(root, environments.client.build.outDir, 'source')
        const prefix = base + 'source/'
        server.middlewares.use((request, response, next) => {
          const path = request.url?.split('?')[0]
          if (!path?.startsWith(prefix) || !['GET', 'HEAD'].includes(request.method ?? '')) return next()
          const name = path.slice(prefix.length)
          if (!/^[a-z0-9][a-z0-9.-]*\.tar\.gz$/.test(name)) return next()
          const file = resolve(dir, name)
          const entry = lstatSync(file, { throwIfNoEntry: false })
          if (!entry?.isFile()) {
            response.writeHead(404).end()
            return
          }
          response.writeHead(200, {
            'Content-Type': 'application/gzip',
            'Content-Disposition': 'attachment; filename="' + name + '"',
            'Content-Length': entry.size,
            'Cache-Control': 'no-cache',
          })
          if (request.method === 'HEAD') response.end()
          else
            pipeline(createReadStream(file), response, (error) => {
              if (error) response.destroy(error)
            })
        })
      },
    },
    {
      name: 'listen-directory-index',
      // Serve the same directory URL as Pages during development.
      configureServer(server) {
        server.middlewares.use((request, _, next) => {
          for (const page of ['listen/', 'runtime/']) {
            const path = server.config.base + page
            if (request.url?.split('?')[0] === path)
              request.url = request.url.replace(path, path + 'index.html')
          }
          next()
        })
      },
    },
  ],
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 850,
    rolldownOptions: {
      input: ['index.html', 'runtime/index.html'],
      output: {
        codeSplitting: {
          groups: [
            { name: 'three', test: /node_modules[\\/]three[\\/]build/ },
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
          ],
        },
      },
    },
  },
  test: { include: ['src/**/*.test.ts', 'tests/**/*.test.{ts,mjs}'] },
})
