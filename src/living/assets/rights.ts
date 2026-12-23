import type { ProjectAsset } from '../../core/schema'
import type { Delivery, MediaSource, ModelAsset, ModelSource } from './schema'
import { allDeliveries, verifiedCandidate, candidateSource } from './catalog'
import { invalid } from '../../core/errors'

export function localSource(title: string, originalHash: string): ModelSource {
  return {
    provider: 'local',
    creator: '',
    title,
    identifier: '',
    url: '',
    acquired: new Date().toISOString().slice(0, 10),
    license: 'unknown',
    evidence: '',
    attribution: '',
    allowed: [],
    originalHash,
    derivatives: [],
    changes: [],
  }
}

// Do not replace rights when a new import has the same bytes. In particular,
// a local "CC0" label must not clear a prior restriction on the same content.
export function combineSources<A extends ProjectAsset>(existing: A, incoming: A): A {
  if (existing.hash !== incoming.hash) invalid('Only identical bytes may be linked.')
  // Media with no record stays unconfirmed beside the new declaration.
  const sources: MediaSource[] = [...(existing.sources ?? [localSource(existing.name, existing.hash)])]
  for (const s of incoming.sources ?? []) {
    if (
      !sources.some(
        (x) =>
          x.identifier === s.identifier &&
          x.url === s.url &&
          x.license === s.license &&
          x.provider === s.provider &&
          x.title === s.title &&
          x.evidence === s.evidence &&
          x.creator === s.creator &&
          x.attribution === s.attribution &&
          x.originalHash === s.originalHash &&
          x.derivatives.join(',') === s.derivatives.join(',') &&
          JSON.stringify(x.changes) === JSON.stringify(s.changes) &&
          x.allowed.join(',') === s.allowed.join(','),
      )
    )
      sources.push(s)
  }
  if (sources.length > 16)
    invalid(
      'This asset already has 16 source declarations. Review the project before importing another copy.',
    )
  return { ...existing, sources }
}

function safeText(value: string) {
  // Withhold the entire field if a path has spaces, a URL seems private
  // or a credential was pasted. Never publish user-provided evidence URLs.
  if (
    /(?:[a-z][a-z0-9+.-]*:\/+|[a-z]:[\\/]|(?:^|\s)\/|\\|www\.|\S+@\S+\.\S+|(?:token|secret|password|key|authorization)\s*[:=]|bearer\s+\S+|\S+\/\S+|\S+\.(?:local|internal|invalid)\b)/i.test(
      value,
    )
  )
    return 'redacted'
  return value
    .replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069\x60<>\[\]()*\\#|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// The Cue project corrects a four-byte RIFF header discrepancy. Both byte
// identities are independent of asset name or caller-supplied licence fields.
const originalCue = 'da01f63d3e5bcb71d84498f73bd96ed38297bbf073cee738a434dea727553c63'
const packagedCue = '6c5bc4e9e14543eb277bc2e5f0f9b2b18130abfdeddf2c2a795deb31eaaf2136'
function cueSource(asset: ProjectAsset): MediaSource | undefined {
  if (
    asset.mime !== 'audio/wav' ||
    asset.size !== 96812 ||
    asset.channels !== 1 ||
    asset.sampleRate !== 48000 ||
    asset.duration !== 1.008 ||
    (asset.hash !== originalCue && asset.hash !== packagedCue)
  )
    return
  const file = 'File:LL-Q1860_%28eng%29-Status_401-Blender.wav'
  const derived = asset.hash === packagedCue
  return {
    provider: 'Wikimedia Commons',
    creator: 'Status 401',
    title: 'Blender',
    identifier: 'LL-Q1860 (eng)-Status 401-Blender.wav@1188600956',
    url: 'https://commons.wikimedia.org/wiki/' + file,
    acquired: '2026-12-22',
    license: 'CC0-1.0',
    evidence: 'https://commons.wikimedia.org/w/index.php?title=' + file + '&oldid=1188600956',
    attribution: '“Blender” spoken and recorded by Status 401 for Lingua Libre, 21 January 2026.',
    allowed: [...allDeliveries],
    originalHash: originalCue,
    derivatives: derived ? [packagedCue] : [],
    changes: derived ? ['Corrected RIFF size from 96,800 to 96,804. The PCM samples are unchanged.'] : [],
  }
}

type ReviewedSource = Omit<MediaSource, 'license'> & {
  license: MediaSource['license'] | 'GPL-3.0-or-later'
}

function walnutSource(asset: ProjectAsset): ReviewedSource | undefined {
  if (
    asset.mime !== 'image/png' ||
    asset.width !== 1254 ||
    asset.height !== 1254 ||
    asset.size !== 2668520 ||
    asset.hash !== '080b6dcee6b1571bcc7cf4bae40eb40f0a22556af2077367331ef9865dd8b820'
  )
    return
  const revision = 'd1695dfc9fb945410956d423f70fb07f20b7047f'
  const root = 'https://github.com/ThomasRohde/kinetic-studio/blob/' + revision
  return {
    provider: 'Kinetic Studio',
    creator: 'Kinetic Studio contributors',
    title: 'Black walnut',
    identifier: 'walnut.png@' + revision,
    url: root + '/public/textures/walnut.png',
    acquired: '2026-12-20',
    license: 'GPL-3.0-or-later',
    evidence: root + '/docs/provenance.md#black-walnut',
    attribution:
      'Generated for the project with OpenAI image generation. GPL-3.0-or-later to the extent rights apply. No exclusivity claimed.',
    allowed: [...allDeliveries],
    originalHash: asset.hash,
    derivatives: [],
    changes: [],
  }
}

const licenses = {
  'CC0-1.0': 'https://creativecommons.org/publicdomain/zero/1.0/',
  'CC-BY-4.0': 'https://creativecommons.org/licenses/by/4.0/',
  'GPL-3.0-or-later': 'https://www.gnu.org/licenses/gpl-3.0.html',
}
export interface RightsIssue {
  assetId: string
  name: string
  delivery: Delivery
  severity: 'block' | 'review' | 'credit'
  reason: string
  action: string
}

function sourceRecords(asset: ProjectAsset) {
  const verified = 'model' in asset ? verifiedCandidate(asset) : undefined
  const pinned = verified
    ? candidateSource(verified, asset.sources?.[0].acquired)
    : (cueSource(asset) ?? walnutSource(asset))
  const records = (asset.sources ?? []).map((s): { source: ReviewedSource; trusted: boolean } => {
    if (
      verified &&
      pinned &&
      s.provider === pinned.provider &&
      s.originalHash === pinned.originalHash &&
      s.identifier === pinned.identifier &&
      // An explicit restriction on this copy is an additional declaration.
      // Restoring the catalogue credit cannot clear narrower permissions.
      s.license !== 'restricted' &&
      (s.license === 'unknown' || pinned.allowed.every((use) => s.allowed.includes(use)))
    )
      return { source: pinned, trusted: true }
    return { source: s, trusted: false }
  })
  // Imported metadata is not authority. Supply immutable attribution even
  // if a package omitted the known provider's credit. Keep local claims too.
  if (pinned && !records.some((r) => r.trusted)) records.push({ source: pinned, trusted: true })
  return records
}

export function publicAssetSummary(asset: ProjectAsset) {
  return {
    name: safeText(asset.name) || 'Asset',
    licenses: [...new Set(sourceRecords(asset).map(({ source }) => source.license))],
  }
}

export function reviewRights(assets: readonly ProjectAsset[], delivery: Delivery) {
  const issues: RightsIssue[] = []
  const credits = ['# Asset credits', '', 'Output · ' + delivery, '']
  const rows = assets.map((asset) => {
    const kind = 'model' in asset ? 'model' : 'duration' in asset ? 'recording' : 'image'
    const name = safeText(asset.name) || kind
    const issue = (severity: RightsIssue['severity'], reason: string, action: string) => {
      issues.push({ assetId: asset.id, name, delivery, severity, reason, action })
    }
    const sourceList = sourceRecords(asset)
    if (!sourceList.length) {
      issue(
        'review',
        'Rights for this ' + kind + ' are unrecorded.',
        'Add a source in Export → Asset rights or replace it before sharing.',
      )
      credits.push('## ' + name, '', 'Unrecorded ' + kind + ' rights. Review before sharing.', '')
    }
    const sources = sourceList.map(({ source, trusted }) => {
      const digest = 'model' in asset ? asset.model.files[0].hash : asset.hash
      if (!trusted && source.originalHash !== digest && !source.derivatives.includes(asset.hash)) {
        issue(
          'block',
          'The declared source does not match these bytes.',
          'Check the original and derivative hashes or replace the ' + kind + '.',
        )
      } else if (kind !== 'model' && source.license === 'unknown') {
        issue('review', 'Unconfirmed ' + kind + ' rights.', 'Review the source before sharing.')
      } else if (!source.allowed.includes(delivery) || source.license === 'unknown') {
        issue(
          'block',
          'This source does not establish permission for ' + delivery + ' delivery.',
          'Supply evidence for this use, replace this ' + kind + ' or explicitly exclude it.',
        )
      } else if (!trusted) {
        issue(
          'review',
          'User declaration. Studio cannot verify this source.',
          'Check ownership, dependencies and the supplied licence before sharing.',
        )
      }
      if (source.license === 'GPL-3.0-or-later')
        issue(
          'review',
          'Generated project texture.',
          'Check the project licence and retain applicable notices when sharing the texture.',
        )
      if (source.license === 'CC-BY-4.0') {
        if (!source.creator.trim() || !source.evidence.trim() || !source.attribution.trim())
          issue(
            'block',
            'Required attribution is incomplete.',
            'Provide creator, evidence and attribution or exclude this ' + kind + '.',
          )
        else
          issue(
            'credit',
            'Include attribution with the output.',
            'Check credits, restore required source links and describe any additional changes.',
          )
      }
      const licenseUrl =
        source.license in licenses ? licenses[source.license as keyof typeof licenses] : undefined
      const changes = source.changes.map(safeText)
      if (delivery !== 'project')
        changes.push(
          kind === 'recording'
            ? 'Used in a Kinetic Studio ' +
                delivery +
                ' output. Timing, pitch, spatial placement and mix may differ.'
            : 'Used in a Kinetic Studio ' +
                delivery +
                ' output. Placement, timing and appearance may differ.',
        )
      const title = safeText(source.title)
      const creator = safeText(source.creator)
      const attribution = trusted ? source.attribution : safeText(source.attribution)
      credits.push(
        '## ' + title,
        '',
        creator || 'Creator unrecorded',
        '',
        source.license + (licenseUrl ? ' · ' + licenseUrl : ''),
        attribution,
        trusted
          ? source.evidence
          : 'Declared by the importer. Verify the source and supply any required links before sharing.',
        ...changes,
        '',
      )
      return {
        title,
        creator,
        provider: safeText(source.provider),
        verified: trusted,
        identifier: trusted ? source.identifier : undefined,
        canonical: trusted ? source.url : undefined,
        evidence: trusted ? source.evidence : undefined,
        acquired: source.acquired,
        license: source.license,
        licenseUrl,
        attribution,
        permissions: source.allowed,
        originalHash: source.originalHash,
        derivatives: source.derivatives,
        changes,
      }
    })
    return {
      assetId: asset.id,
      title: name,
      kind,
      mime: asset.mime,
      hash: asset.hash,
      dependencies: ('model' in asset ? asset.model.files : [asset]).map((f) => ({
        size: f.size,
        hash: f.hash,
      })),
      sources,
    }
  })
  const blocked = issues.some((i) => i.severity === 'block')
  return {
    issues,
    blocked,
    credits: credits.join('\n'),
    manifest: {
      version: 1,
      scope: 'Imported models, images, recordings and their dependencies',
      delivery,
      assets: rows,
      issues,
    },
  }
}
