import assert from 'node:assert/strict'

// Sample the whole rig, skipping pairs attached to the same animated carrier.
// Use a denser schedule near deployment, over-centre stops and the return.
export async function survey(call, save, full) {
  const times = full
    ? [
        0, 0.78, 1.23, 1.43, 1.68, 1.91, 2.2, 2.5, 2.82, 3.04, 3.32, 3.8, 4.12, 4.36, 4.57, 4.8, 5, 5.17,
        5.32, 5.47, 5.59, 5.71, 5.89, 6, 6.17, 6.32, 6.56, 6.77, 7.02, 7.33, 7.62, 7.94, 8.33, 8.64, 9.52, 10,
        10.28, 10.49, 10.75, 11, 11.38, 11.85, 13, 14.4, 15, 15.92, 16.53, 17.42, 18.3, 19.5, 20.44, 21, 22,
      ]
    : [0, 1.8, 2.7, 3.8, 4.7, 5.47, 6.32, 7.2, 8, 10, 10.48, 11]
  const events = {}
  const summary = []
  for (const time of times) {
    const { spatial } = await call('scene_validate', {
      time,
      interference: { mode: 'mesh', movingOnly: true },
      limit: 240,
    })
    const { truncated, total, findings, triangleTests, tested, sameCarrier } = spatial.interference
    await save('mesh-' + time, spatial)
    const changed = findings.filter((f) => f.severity === 'warning').length
    for (const { a, b, state } of findings) {
      const key = state + ' ' + [a, b].sort().join(' ')
      ;(events[key] ??= []).push(time)
    }
    summary.push({ time, total, truncated, changed, tested, sameCarrier, triangleTests })
    console.log('mesh', time, total, changed, triangleTests, truncated ? 'truncated' : '')
  }
  await save('review', { times, summary, events })
  assert(
    summary.every((m) => !m.truncated && m.changed === 0),
    'Inspect review.json',
  )
  assert.deepEqual(Object.keys(events).sort(), ['contact arch_L mask_L', 'contact arch_R mask_R'])
  assert(Object.values(events).every((ts) => ts.length === times.length))
}
// Scoped gap reports supplement the broad review. They detect a piston
// withdrawn past its guide even when the assembly has no intersections.
export async function inspectTravel(call, save, full = false) {
  const tests = [
    [
      'landing',
      [0, 1.46, 2, 2.52, 2.9, 19.5, 20.5, 22],
      [
        ['jackPin0', 'jackGuide0'],
        ['jackPin1', 'jackGuide1'],
        ['pin_R', 'ventral'],
        ['pin_L', 'ventral'],
      ],
    ],
    [
      'legs',
      [0, 2.4, 4.2, 5.35, 6.17, 6.8, 9, 16.2, 18.3, 21.7],
      [
        ['ankleRing', 'torque'],
        ['bootRotor', 'ankleRing'],
        ['kneeCore', 'shaft'],
        ['guide0', 'shaft'],
        ['guide0', 'piston0'],
        ['guide1', 'piston1'],
        ['pelvis', 'hipRing'],
      ],
    ],
    [
      'hands',
      [0, 4.89, 5.4, 6.25, 7.5, 10, 16.2, 20],
      [
        ['elbowCore', 'ulna'],
        ['wristGuide', 'wrist'],
        ['palmSocket', 'wristGuide'],
        ['pivot', 'hook0'],
        ['thumbPin', 'hook'],
      ],
    ],
    [
      'socket',
      [0, 2.4, 4.15, 5.2, 5.36, 5.47, 5.62, 5.74, 5.9, 6.1, 8.48, 10, 16.53],
      [
        ['yoke', 'universal'],
        ['extension', 'scapula'],
      ],
    ],
    [
      'head',
      [0, 5.92, 6.47, 7.35, 7.9, 8.51, 11, 14.4, 18],
      [
        ['mastRam', 'bushing'],
        ['trayAxis', 'trayHinge'],
        ['neckSeal', 'neckSpin'],
        ['deck', 'hinge'],
      ],
    ],
    [
      'wheels',
      [0, 5.47, 10, 19],
      [
        ['front', 'arch'],
        ['front', 'flare'],
        ['rear', 'shoulder'],
        ['rear', 'liner'],
      ],
    ],
  ]
  const single = new Set(['beam', 'pelvis', 'scapula', 'trayAxis', 'trayHinge', 'neckSeal', 'neckSpin'])
  const results = []
  for (const [name, stages, list] of tests) {
    const pairs =
      name === 'landing'
        ? list
        : ['_R', '_L'].flatMap((s) =>
            list
              .filter((pair) => s === '_R' || pair.some((x) => !single.has(x)))
              .map((pair) => pair.map((id) => id + (single.has(id) ? '' : s))),
          )
    const evidence = []
    const times = full ? stages : [stages[0], ...stages.filter((t) => t === 5.47), 10]
    for (const time of times) {
      const { spatial } = await call('scene_validate', {
        time,
        interference: { mode: 'mesh', pairs, ...(name === 'wheels' ? { clearance: 0.25 } : { maxGap: 1 }) },
        limit: 100,
      })
      const { findings, truncated } = spatial.interference
      if (truncated || findings.length !== pairs.length) throw Error('Incomplete ' + name + ' report')
      evidence.push(...findings)
    }
    const warnings = evidence.filter((r) => r.severity === 'warning')
    const report = {
      name,
      times,
      min: Math.min(...evidence.map((r) => r.gap)),
      max: Math.max(...evidence.map((r) => r.gap)),
      checks: evidence.length,
      warnings,
    }
    await save('distance-' + name, evidence)
    console.log(
      name,
      report.min,
      report.max,
      warnings.length,
      'flagged',
      JSON.stringify(warnings.slice(0, 1)),
    )
    results.push(report)
  }
  await save('distances', results)
  assert(
    results.every((item) => item.warnings.length === 0),
    'Inspect distances.json',
  )
  return results
}
