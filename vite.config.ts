import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  base: '/kinetic-studio/',
  plugins: [
    react(),
    {
      name: 'listen-directory-index',
      // Serve the same directory URL as Pages during development.
      configureServer(server) {
        server.middlewares.use((request, _, next) => {
          for(const page of ['listen/','runtime/']){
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
      input: ['index.html','runtime/index.html'],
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
