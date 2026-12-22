import type { ModelAsset, ModelSource, Delivery } from './schema'
import type { AssetPool } from '../../assets/pool'
import { invalid } from '../../core/errors'
import { measurements, type Measurements, type ModelKey } from './measurements'

const revision = '6927e3f720516e33929f0361d564a2c075f4b3d2'
const base = 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/' + revision + '/Models/'
const repo = 'https://github.com/KhronosGroup/glTF-Sample-Assets/tree/' + revision + '/Models/'
const indexDigest = '343fd323d0ac51123d6f9a8ee63f33015a8c4b977d51d4f163bcf108cd0a4063'
export const allDeliveries: Delivery[] = ['render', 'project', 'model', 'animation', 'game', 'app']
export interface Candidate extends Measurements {
  dimensionsMm: number[]
  provider: 'Khronos' | 'Quaternius'
  original?: string
  key: string
  name: string
  creator: string
  description: string
  category: string
  style: string
  license: 'CC0-1.0' | 'CC-BY-4.0'
  credit: string
  bytes: number
  hash: string
  scale: number
  url: string
  evidence: string
}
function candidate(
  key: ModelKey,
  name: string,
  creator: string,
  description: string,
  category: string,
  style: string,
  license: Candidate['license'],
  credit: string,
  bytes: number,
  hash: string,
  scale = 1,
): Candidate {
  return {
    ...measurements(key, scale),
    provider: 'Khronos',
    key,
    name,
    creator,
    description,
    category,
    style,
    license,
    credit,
    bytes,
    hash,
    scale,
    url: repo + key,
    evidence: repo.replace('/tree/', '/blob/') + key + '/README.md#legal',
  }
}
const pack = 'https://quaternius.com/packs/ultimateanimatedanimals.html'
function wildlife(
  key: ModelKey,
  joints: number,
  scale: number,
  bytes: number,
  hash: string,
  original: string,
): Candidate {
  return {
    ...measurements(key, scale),
    provider: 'Quaternius',
    key,
    name: key,
    creator: 'Quaternius',
    description: 'Quadruped · Walk, Idle, Eating, Gallop · ' + joints + ' joints',
    category: 'Animal',
    style: 'Low poly',
    license: 'CC0-1.0',
    credit: 'Quaternius · Ultimate Animated Animal Pack (2021). CC0 1.0.',
    bytes,
    hash,
    original,
    scale,
    url: pack,
    evidence: pack,
  }
}
// These are links and measured facts. No sample bytes or provider screenshots
// from Khronos are included in the application. Quaternius GLBs are local.
export const catalog = [
  wildlife(
    'Stag',
    38,
    0.35,
    1117856,
    'f7c1d45c130d2dd9315cb633216707e744412f911a76b32b5332143b188258b6',
    '170b964909d16d1ab4d428b1d714f25016913d32481acd9c3d62923192583be6',
  ),
  wildlife(
    'Deer',
    46,
    0.32,
    947640,
    '343c40a610d341b1004a65dc7ee1a565a371bbf36ff69397b5224d09a4830a64',
    'b8afd0647e7a74332ce802c8326dfefe1a2b76da67ab925a631aaddb5ae9bdd4',
  ),
  wildlife(
    'Wolf',
    51,
    0.35,
    794324,
    'dd3c476a9e1baa0f667825666f2fe7c6d54f729999b68f6586a95f5033c4a107',
    'cc02e9d128b5715f352ee8bea086f97a35f1d875d240de99b0f9f2775c37d415',
  ),
  candidate(
    'Fox',
    'Fox',
    'PixelMannen, tomkranis, AsoboStudio and scurest',
    'Textured quadruped · Survey, Walk, Run · 24 joints',
    'Animal',
    'Low poly',
    'CC-BY-4.0',
    'Model by PixelMannen (2014, CC0). Rig and animation © 2014 tomkranis. glTF conversion © 2017 @AsoboStudio and @scurest. Both CC BY 4.0.',
    162852,
    'd97044e701822bac5a62696459b27d7b375aada5de8574ed4362edbba94771f7',
    0.01,
  ),
  candidate(
    'Lantern',
    'Street lantern',
    'Microsoft and Frank Galligan',
    'Metal and glass · four textures',
    'Prop',
    'Realistic',
    'CC0-1.0',
    'Initial version by sbtron, Microsoft (2017). Draco compression by Frank Galligan (2018). CC0.',
    9564264,
    'a79458c4b02d695187a952f23a63b8bf278e7bc3d316a3c2a314f2d6974181f1',
    0.1,
  ),
  candidate(
    'WaterBottle',
    'Water bottle',
    'Microsoft',
    'Painted metal · four textures',
    'Prop',
    'Realistic',
    'CC0-1.0',
    'Microsoft (2017). CC0.',
    8966700,
    'b337e526fd6a162013c2984aeec163f5fbb4f717252724dfc3f3458bd51df94b',
  ),
  candidate(
    'RiggedFigure',
    'Rigged figure',
    'Cesium',
    'Animated humanoid · 19 joints',
    'Character',
    'Low poly',
    'CC-BY-4.0',
    '© 2017 Cesium. CC BY 4.0.',
    50116,
    'd6be85417d3e256861ee733eea6916093a7af7c79c16366181fd8abcaeb38cf5',
  ),
  candidate(
    'AnimatedMorphCube',
    'Morph cube',
    'Microsoft',
    'Animated shape keys · Square',
    'Study',
    'Geometric',
    'CC0-1.0',
    'Microsoft (2017). CC0.',
    6752,
    '214ee56160a50dbf22543a1d66dbf860986e87f0efac3d89feac1359d0e6aeab',
  ),
  candidate(
    'DiffuseTransmissionPlant',
    'Potted plant',
    'Rico Cilliers and Eric Chadwick',
    'Animated plant · cutout leaves · core material fallback',
    'Plant',
    'Realistic',
    'CC-BY-4.0',
    'Original by Rico Cilliers (2021, CC0). Materials and animation by Eric Chadwick © 2024 Darmstadt Graphics Group GmbH, CC BY 4.0.',
    5759100,
    '1748be8847e24bdd5cb6c5ac2bfd0afe8f11efc4f85091148550555e47c7ee83',
  ),
  candidate(
    'ToyCar',
    'Toy car',
    'Guido Odendahl and Eric Chadwick',
    'Static toy car, 38.38 mm long · dimensions include the draped display',
    'Vehicle',
    'Realistic',
    'CC0-1.0',
    'Car by Guido Odendahl. Extensions and scene composition by Eric Chadwick (2020). CC0.',
    5422412,
    '01a60862de55cd4b9f3acfab0b0def86451800f9c42467fcd61052c16cb9838c',
  ),
  candidate(
    'BarramundiFish',
    'Barramundi fish',
    'Microsoft',
    'Textured fish · static · three 2K textures',
    'Animal',
    'Realistic',
    'CC0-1.0',
    'Microsoft (2017). CC0.',
    12488144,
    'ecc3bafb6b00f2c8b810863c388e3768a7b7ea0d0335e8cb8c574c266e571f4a',
  ),
  candidate(
    'Avocado',
    'Avocado',
    'Microsoft',
    'Textured fruit · static · three 2K textures',
    'Prop',
    'Realistic',
    'CC0-1.0',
    'Microsoft (2017). CC0.',
    8110040,
    'ccc9c3ce56423720b09399c2351537207cd5a65f859f9e6e2f30922762f3abd4',
  ),
] as const

export function verifiedCandidate(asset: Pick<ModelAsset, 'hash'>) {
  return catalog.find((c) => c.hash === asset.hash)
}
export function candidateSource(item: Candidate, date = new Date().toISOString().slice(0, 10)): ModelSource {
  return {
    provider: item.provider,
    creator: item.creator,
    title: item.name,
    identifier: item.key + '@' + (item.original ? '2021' : revision),
    url: item.url,
    acquired: date,
    license: item.license,
    evidence: item.evidence,
    attribution: item.credit,
    originalHash: item.original ?? item.hash,
    derivatives: item.original ? [item.hash] : [],
    changes: item.original
      ? ['Retained Walk, Idle, Eating and Gallop. Shared identical binary views and packed as GLB.']
      : [],
    allowed: [...allDeliveries],
  }
}
const aliases: Record<string, string> = {
  Stag: 'red deer buck antlers male cervid',
  Deer: 'red deer doe female cervid',
  Wolf: 'grey gray wolf canine',
  Fox: 'red fox canine',
  RiggedFigure: 'human person people',
  Lantern: 'lamp light streetlight',
  WaterBottle: 'flask drink container',
  DiffuseTransmissionPlant: 'houseplant foliage leaves indoor plant',
  ToyCar: 'automobile auto',
  Avocado: 'food produce',
  BarramundiFish: 'sea bass aquatic freshwater',
}
function matches(query: string, value: string) {
  const text = terms(value)
  return terms(query)
    .split(' ')
    .every((t) => text.includes(t))
}
export function filterCatalog(query = '', items: readonly Candidate[] = catalog) {
  return items.filter((c) =>
    matches(
      query,
      [
        c.key,
        c.name,
        c.description,
        aliases[c.key] ?? '',
        c.category,
        c.style,
        c.license,
        c.creator,
        c.provider,
        'GLB',
        c.original ? 'offline local' : 'online',
        c.rig,
        c.joints ? 'skinned rigged' : '',
        c.clips.length ? 'animated' : 'static',
        ...c.clips,
      ].join(' '),
    ),
  )
}
function terms(query: string) {
  return query
    .toLowerCase()
    .trim()
    .replace(/[-_\s]+/g, ' ')
    .replace(
      /\b(animals|quadrupeds|characters|humanoids|props|plants|vehicles|cars|chairs|lamps|bottles|sofas|flowers|fruits|avocados|stags|humans)\b/g,
      (s) => s.slice(0, -1),
    )
    .replace(/\b(walk|eat|gallop)ing\b/g, '$1')
    .replace(/\brunning\b/g, 'run')
    .replace(/\bwolves\b/g, 'wolf')
    .replace(/\bfoxes\b/g, 'fox')
}
export type CatalogFilters = {
  category?: string
  rig?: string
  style?: string
  animation?: string
  maxBytes?: number
  maxTriangles?: number
  maxHeightMm?: number
  minHeightMm?: number
  license?: string
  offline?: boolean
}
export function matchingCandidates(rows: readonly Candidate[], f: CatalogFilters) {
  const match = (term: string | undefined, value: string) => !term || terms(value).includes(terms(term))
  return rows.filter(
    (c) =>
      (!f.license || c.license === f.license) &&
      (f.offline === undefined || Boolean(c.original) === f.offline) &&
      c.bytes <= (f.maxBytes ?? Infinity) &&
      c.triangles <= (f.maxTriangles ?? Infinity) &&
      c.dimensionsMm[2] >= (f.minHeightMm ?? 0) &&
      c.dimensionsMm[2] <= (f.maxHeightMm ?? Infinity) &&
      match(f.style, c.style) &&
      match(f.category, c.category) &&
      match(f.rig, c.rig + (c.joints ? ' skinned rigged' : '')) &&
      match(f.animation, c.clips.length ? c.clips.join(' ') + ' animated' : 'static'),
  )
}
async function retrieve(
  url: string,
  limit: number,
  digest: string,
  signal?: AbortSignal,
  progress?: (fraction: number) => void,
) {
  const guard = AbortSignal.timeout(45_000)
  const request = signal ? AbortSignal.any([signal, guard]) : guard
  const response = await fetch(url, {
    signal: request,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    cache: 'no-store',
  })
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {})
    invalid('Source unavailable. Use a project copy or import an authorized file.')
  }
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body.cancel().catch(() => {})
    invalid('The remote file has grown. Preview cancelled before import.')
  }
  const reader = response.body.getReader()
  const data = new Uint8Array(limit)
  let length = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (length + value.length > limit) invalid('Remote data exceeds the pinned download budget.')
      data.set(value, length)
      length += value.length
      progress?.(length / limit)
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  const bytes = data.subarray(0, length)
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
  if (hash !== digest)
    invalid('Source hash mismatch. No asset changed. Review the provider version before retrying.')
  request.throwIfAborted()
  return bytes
}

// The discovery index must match the pinned public revision. Never trust a
// provider-supplied URL, path, license declaration or file size.
// The index is not a licence manifest. These additional GLB listings had
// their legal sections reviewed at the pinned revision. No automatic import
// or performance claims until a variant has measured, hash-verified bytes.
const listings = [
  ['BoomBox', 'Boom box', 'CC0-1.0', 'portable stereo radio speaker audio'],
  ['GlassVaseFlowers', 'Glass vase with flowers', 'CC0-1.0', 'plant bouquet floral'],
  ['SheenChair', 'Sheen chair', 'CC0-1.0', 'furniture seat'],
  ['ChairDamaskPurplegold', 'Purple and gold damask chair', 'CC-BY-4.0', 'furniture seat'],
  ['GlamVelvetSofa', 'Velvet sofa', 'CC-BY-4.0', 'couch furniture seat'],
  ['CommercialRefrigerator', 'Commercial refrigerator', 'CC-BY-4.0', 'fridge kitchen appliance'],
  ['TrafficCone', 'Traffic cone', 'CC-BY-4.0', 'road safety construction'],
] as const

export function providerLeads(available: ReadonlySet<string>, query: string, f: CatalogFilters) {
  // A lead has no measured data. Never imply that it passed technical filters.
  if (
    !query.trim() ||
    f.offline ||
    f.category ||
    f.rig ||
    f.style ||
    f.animation ||
    f.maxBytes != null ||
    f.maxTriangles != null ||
    f.maxHeightMm != null ||
    f.minHeightMm != null
  )
    return []
  return listings
    .filter(
      ([key, name, license, aliases]) =>
        available.has(key) &&
        (!f.license || f.license === license) &&
        matches(query, [key, name, aliases, license, 'Khronos online GLB'].join(' ')),
    )
    .map(([key, name, license]) => ({
      name,
      license,
      review: repo.replace('/tree/', '/blob/') + key + '/README.md#legal',
    }))
}

let live: Set<string> | undefined
export async function searchProvider(query = '', signal?: AbortSignal, refresh = false) {
  signal?.throwIfAborted()
  if (!live || refresh) {
    const bytes = await retrieve(base + 'model-index.json', 256 * 1024, indexDigest, signal)
    const rows: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    if (!Array.isArray(rows)) invalid('Unsupported source catalogue. Use local files instead.')
    live = new Set(
      rows
        .filter((row) => typeof row?.name === 'string' && row.variants?.['glTF-Binary'] === row.name + '.glb')
        .map((row) => row.name as string),
    )
  }
  const available = live
  const candidates = filterCatalog(
    query,
    catalog.filter((c) => c.original || available.has(c.key)),
  )
  return { candidates, available }
}
export async function searchModels(query = '', signal?: AbortSignal, refresh = false) {
  return (await searchProvider(query, signal, refresh)).candidates
}

const localCache = new Map<string, Blob>()
export function cached(key: string) {
  return localCache.has(key)
}
export function clearDownloads() {
  localCache.clear()
}
export async function fetchModel(
  pool: AssetPool,
  key: string,
  signal?: AbortSignal,
  progress?: (fraction: number) => void,
): Promise<ModelAsset> {
  const item = catalog.find((c) => c.key === key)
  if (!item) invalid('Select a reviewed source identifier from the catalogue.')
  signal?.throwIfAborted()
  let blob = localCache.get(key)
  if (!blob) {
    if (!item.original && !(await searchModels('', signal)).some((c) => c.key === key))
      invalid('The source has withdrawn this variant.')
    const url = item.original
      ? import.meta.env.BASE_URL + 'living/' + key + '.glb'
      : base + key + '/glTF-Binary/' + key + '.glb'
    const bytes = await retrieve(url, item.bytes, item.hash, signal, progress)
    blob = new Blob([bytes], { type: 'model/gltf-binary' })
  }
  const asset = await pool.registerModel(blob, item.name, { signal, source: candidateSource(item) })
  localCache.delete(key)
  localCache.set(key, blob)
  while (Array.from(localCache.values()).reduce((n, b) => n + b.size, 0) > 24 * 1024 ** 2) {
    const oldest = localCache.keys().next().value
    if (!oldest) break
    localCache.delete(oldest)
  }
  return asset
}
