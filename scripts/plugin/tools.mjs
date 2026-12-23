// Refresh plugin/server/tools.json from the current build. Run npm run build first.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { format } from 'prettier'
import { preview } from 'vite'
import { Studio } from '../../plugin/server/studio.mjs'

const home = await mkdtemp(path.join(tmpdir(), 'kinetic-tools-'))
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
let tools
const studio = new Studio({
  env: {
    ...process.env,
    KINETIC_HOME: home,
    KINETIC_HEADLESS: '1',
    KINETIC_STUDIO_URL: server.resolvedUrls.local[0],
  },
  onTools: (found) => (tools = found),
})
try {
  await studio.open('?new=1')
} finally {
  await studio.close()
  await server.close()
  await rm(home, { recursive: true, force: true })
}
tools.sort((a, b) => a.name.localeCompare(b.name))
await writeFile(
  'plugin/server/tools.json',
  await format(JSON.stringify(tools), { parser: 'json', printWidth: 110 }),
)
console.log('Saved', tools.length, 'tools.')
process.exit()
