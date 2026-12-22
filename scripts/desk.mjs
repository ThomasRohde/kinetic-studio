// Optional desktop preview. Pass files explicitly. The standard Pages build
// needs no server extension. Keep project files outside the distribution.
import { readFile, realpath, stat } from 'node:fs/promises'
import { basename, isAbsolute, relative, resolve, sep } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { preview } from 'vite'

const mib = 1024 ** 2
const host = '127.0.0.1'
const base = '/kinetic-studio/'

export async function desktopCollection(args) {
  let port = 5198,
    root = 'dist'
  const selected = []
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i],
      value = args[i + 1]
    if (!value) throw Error('Provide a value for ' + key)
    if (key === '--port') port = Number(value)
    else if (key === '--dist') root = value
    else if (key === '--project' || key === '--model') selected.push({ kind: key.slice(2), path: value })
    else throw Error('Use --project, --model, --dist and --port.')
  }
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw Error('Choose a local port from 1024 to 65535.')
  if (!selected.length || selected.length > 32) throw Error('Choose 1–32 files using --project or --model.')
  const dist = await realpath(root)
  const index = await readFile(resolve(dist, 'index.html'), 'utf8')
  if (!index.includes('Kinetic Studio') || !index.includes(base + 'assets/'))
    throw Error('Use a built Studio distribution. Run npm run build first.')
  const rows = [],
    buffers = new Map()
  let budget = 128 * mib
  for (const { kind, path } of selected) {
    const file = await realpath(path)
    const name = basename(file)
    const rel = relative(dist, file)
    if (!isAbsolute(rel) && !rel.startsWith('..' + sep))
      throw Error('Keep selected files outside the distribution.')
    if (
      name.length > 240 ||
      /[\\/\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(name) ||
      !(kind === 'model' ? /\.glb$/i : /\.(kinetic|json)$/i).test(name)
    )
      throw Error('Use .glb for a model and .kinetic or .json for a project.')
    const entry = await stat(file)
    const limit = kind === 'model' ? 32 * mib : /\.kinetic$/i.test(name) ? 64 * mib + 16 : 16 * mib
    if (!entry.isFile() || !entry.size || entry.size > limit || entry.size > budget)
      throw Error('Choose regular, nonempty files within the project and model limits, 128 MiB total.')
    const data = await readFile(file)
    if (entry.size !== data.length) throw Error('File changed while opening. Retry with a stable copy.')
    budget -= data.length
    const id = randomUUID()
    rows.push({ id, kind, name, size: data.length, hash: createHash('sha256').update(data).digest('hex') })
    buffers.set(id, data)
  }
  const key = randomUUID(),
    address = host + ':' + port,
    prefix = base + 'collection/'
  const manifest = Buffer.from(JSON.stringify(rows))
  function serve(req, res, next) {
    if (!req.url?.startsWith(prefix)) return next()
    const id = req.url.slice(prefix.length)
    const body = id === 'list' ? manifest : buffers.get(id)
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (
      req.method !== 'GET' ||
      req.headers.host !== address ||
      req.headers['sec-fetch-site'] !== 'same-origin' ||
      req.headers['x-kinetic-collection'] !== key ||
      !body
    ) {
      res.writeHead(404).end()
      return
    }
    res
      .writeHead(200, {
        'Content-Type': id === 'list' ? 'application/json' : 'application/octet-stream',
        'Content-Length': body.length,
      })
      .end(body)
  }
  const server = await preview({
    configFile: false,
    base,
    publicDir: false,
    build: { outDir: dist },
    preview: {
      host,
      port,
      strictPort: true,
      cors: false,
      headers: { 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' },
    },
    plugins: [
      {
        name: 'kinetic-local-files',
        configurePreviewServer(s) {
          s.middlewares.use(serve)
        },
      },
    ],
  })
  return { server, url: 'http://' + address + base + '?new=1#collection=' + key }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  desktopCollection(process.argv.slice(2))
    .then(({ url }) => {
      console.log(
        'Private local collection. Open this session link, then File and projects → Local collection.',
      )
      console.log(url)
      console.log('Keep the link private. Stop the preview with Ctrl+C.')
    })
    .catch((e) => {
      console.error(e.message)
      process.exitCode = 1
    })
}
