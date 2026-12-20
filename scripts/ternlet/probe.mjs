import assert from 'node:assert/strict'

// Scope this probe to registration and read-only capture. Never print image bytes.
export async function run({ tools, callTool, screenshot }) {
  const inventory = await tools()
  const names = new Set(inventory.map((tool) => tool.name))
  for (const name of [
    'studio_describe',
    'scene_inspect',
    'simulation_control',
    'asset_import',
    'material_apply',
    'sound_apply',
    'sound_inspect',
    'sound_render',
    'scene_apply',
    'geometry_eval',
    'geometry_inspect',
    'motion_define',
    'timeline_control',
    'camera_control',
    'scene_validate',
    'scene_capture',
    'scene_history',
    'project_export',
  ])
    assert(names.has(name), 'Missing tool ' + name)
  const description = await callTool('studio_describe')
  assert.equal(description.ok, true, 'Missing studio_describe response')
  console.log(
    'Read project',
    description.studio,
    'revision',
    description.revision,
    'objects',
    description.nodes,
  )
  const summary = await callTool('scene_capture')
  assert.equal(summary.ok, true)
  assert.equal(summary.projectId, description.projectId)
  assert.equal(summary.revision, description.revision)
  assert.equal(summary.preview, false)
  const capture = await callTool('scene_capture', { inline: true, width: 256 })
  const tabCapture = await screenshot?.()
  const nativeImage = tabCapture?.content?.find((b) => b.type === 'image' && b.mimeType === 'image/png')
  console.log('Native tab screenshot blocks', tabCapture?.content?.map((b) => b.type) ?? 'unavailable')
  if (nativeImage) {
    const png = Buffer.from(nativeImage.data, 'base64')
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    console.log('Native tab PNG', png.readUInt32BE(16), 'x', png.readUInt32BE(20), 'bytes', png.byteLength)
  }
  const blocks = capture.content ?? []
  const image = blocks.find((b) => b.type === 'image' && b.mimeType === 'image/png')
  const wrapped = blocks
    .map((b) => b.text ?? '')
    .join('\n')
    .match(/"data"\s*:\s*"(iVBORw0KGgo[A-Za-z0-9+/=]+)"/)
  const png = image?.data ?? wrapped?.[1]
  if (!png) {
    console.log(
      'No inline PNG in the MCP response. Text bytes',
      blocks.map((b) => b.text?.length ?? 0),
    )
    return
  }
  const bytes = Buffer.from(png, 'base64')
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  assert.equal(bytes.readUInt32BE(16), 256)
  console.log(
    'PNG transport',
    image ? 'MCP image block' : 'serialized JSON text',
    'size',
    256,
    'x',
    bytes.readUInt32BE(20),
    'bytes',
    bytes.byteLength,
  )
}
