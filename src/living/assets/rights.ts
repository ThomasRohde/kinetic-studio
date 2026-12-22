import type { ProjectAsset } from '../../core/schema'
import type { Delivery, ModelAsset, ModelSource } from './schema'
import { verifiedCandidate, candidateSource } from './catalog'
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
export function combineSources(existing: ModelAsset, incoming: ModelAsset): ModelAsset {
  if (existing.hash !== incoming.hash) invalid('Only identical bytes may be linked.')
  const sources = [...existing.sources]
  for (const s of incoming.sources) {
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
  // Free text is still subject to manual review. Remove Markdown control
  // characters and likely paths, URL or credential fragments from exports.
  return value
    .replace(
      /(?:[a-z][a-z0-9+.-]*:\/+|[a-z]:[\\/]|^\/|\\\\|www\.)\S+|\S+@\S+\.\S+|(?:token|secret|password|key)=\S+/gi,
      'redacted',
    )
    .replace(/[\u0000-\u001f\x60<>\[\]()*\\#|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const licenses = {
  'CC0-1.0': 'https://creativecommons.org/publicdomain/zero/1.0/',
  'CC-BY-4.0': 'https://creativecommons.org/licenses/by/4.0/',
}
export interface RightsIssue {
  assetId: string
  name: string
  delivery: Delivery
  severity: 'block' | 'review' | 'credit'
  reason: string
  action: string
}
export function reviewRights(assets: readonly ProjectAsset[], delivery: Delivery) {
  const issues: RightsIssue[] = []
  const credits = ['# Model credits', '', 'Output · ' + delivery, '']
  const rows = assets
    .filter((a): a is ModelAsset => 'model' in a)
    .map((asset) => {
      const verified = verifiedCandidate(asset)
      const sourceList = [...asset.sources]
      const pinned = verified ? candidateSource(verified, asset.sources[0].acquired) : undefined
      const known = (s: ModelSource) =>
        !!pinned &&
        s.provider === pinned.provider &&
        s.originalHash === pinned.originalHash &&
        s.identifier === pinned.identifier
      // Imported metadata is not authority. Supply the immutable attribution
      // even if the package tried to erase the known provider's credit.
      if (pinned && !sourceList.some(known)) sourceList.push(pinned)
      const sources = sourceList.map((s) => {
        const trusted = known(s)
        const source = trusted ? pinned! : s
        const name = safeText(asset.name)
        const issue = (severity: RightsIssue['severity'], reason: string, action: string) => {
          issues.push({ assetId: asset.id, name, delivery, severity, reason, action })
        }
        if (
          !source.allowed.includes(delivery) ||
          source.license === 'unknown' ||
          (!trusted && source.originalHash !== asset.model.files[0].hash)
        ) {
          issue(
            'block',
            'This source does not establish permission for ' + delivery + ' delivery.',
            'Supply evidence for this use, replace this model or explicitly exclude it.',
          )
        } else if (!trusted) {
          issue(
            'review',
            'User declaration. Studio cannot verify this source.',
            'Check ownership, dependencies and the supplied licence before sharing.',
          )
        }
        if (source.license === 'CC-BY-4.0') {
          if (!source.creator.trim() || !source.evidence.trim() || !source.attribution.trim())
            issue(
              'block',
              'Required attribution is incomplete.',
              'Provide creator, evidence and attribution or exclude this model.',
            )
          else
            issue(
              'credit',
              'Include attribution with the output.',
              'Ship CREDITS.md and describe any additional changes.',
            )
        }
        const licenseUrl =
          source.license in licenses ? licenses[source.license as keyof typeof licenses] : undefined
        const changes = source.changes.map(safeText)
        if (delivery !== 'project')
          changes.push(
            'Used in a Kinetic Studio ' +
              delivery +
              ' output. Scene placement, timing and appearance may differ from the original.',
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
          provider: source.provider,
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
        title: safeText(asset.name),
        hash: asset.hash,
        dependencies: asset.model.files.map((f) => ({ size: f.size, hash: f.hash })),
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
      scope: 'Imported 3D models and their dependencies',
      delivery,
      assets: rows,
      issues,
    },
  }
}
