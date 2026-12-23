import type { Command, SceneDocument } from '../core/schema'
import { finishKinds, finishes, weatherPresets } from '../finishes/schema'
import { profiles, collisionKinds, detailLevels } from '../interchange/schema'

export function surfacesGuide() {
  const commands: Command[] = [
    {
      op: 'material',
      id: 'oxide',
      material: {
        procedural: { kind: 'anodized', seed: 25, weather: { style: 'service', scratches: 0.28 } },
        clearcoat: 0.2,
        clearcoatRoughness: 0.22,
      },
    },
    {
      op: 'material',
      id: 'glass',
      material: {
        color: '#cbe9eb',
        metalness: 0,
        roughness: 0.08,
        opacity: 0.8,
        transmission: 0.74,
        ior: 1.52,
      },
    },
    {
      op: 'material',
      id: 'ring',
      material: {
        procedural: { kind: 'knurled', resolution: 256 },
        mapping: { mode: 'box', size: [12, 12] },
      },
    },
    {
      op: 'create',
      node: {
        id: 'gauge',
        name: 'Pressure gauge',
        geometry: {
          kind: 'source',
          scene: true,
          source: [
            'caseback = cyl(15,5,segs=48) | mat(materialId="oxide")',
            'dial = cyl(12,1,segs=48) | move(0,0,3) | mat(materialId="glass")',
            'bezel = pipe(15,12.1,2,segs=48) | move(0,0,3.5) | mat("brass")',
          ].join('\n'),
        },
        shading: { mode: 'smooth', crease: 35 },
      },
    },
    { op: 'region', id: 'gauge', part: 'bezel', materialId: 'ring' },
    {
      op: 'create',
      node: {
        id: 'second',
        name: 'Left gauge',
        sourceId: 'gauge',
        mirror: 'x',
        position: [-38, 0, 0],
        regions: { bezel: 'oxide' },
      },
    },
  ]
  return {
    use: 'Try commands together in scene_apply on a blank project. First send estimate:true, then dryRun:true, then omit both. Read geometry_inspect detail regions by node ID and scene_inspect detail palette by materialId.',
    commands,
    order:
      'Named solid overrides beat inherited overrides, then whole-node finishes, mat(materialId="id") and native Sculta colors. Set op region materialId:null to clear one override. Use patch.regions to replace all. Occurrence patch.regions is keyed by master child ID and then part. Missing names fail in dryRun or commit.',
    pbr: 'op material replaces the complete recipe with replace:true. Preserve fields when editing. color and emissive use #rrggbb. emissiveIntensity 0–16, ior 1–2.333, normalScale 0–4. metalness, roughness, opacity, transmission, clearcoat, clearcoatRoughness, aoIntensity and mapIntensity use 0–1. See materials for maps and selection edits.',
    normals:
      'Set node.shading or update patch.shading with mode source, flat or smooth. Crease angle in degrees, default 32. Null restores inheritance. Render normals only. Measure the unsmoothed kernel triangles.',
    procedural:
      'Choose kind, optional unsigned 32-bit seed, resolution 128, 256, 512 or 1024, detail and relief 0–2. Mapping size is mm per repeat except UV mode. Project files retain the recipe. GLB bakes maps. Reuse shared recipes. Limit 50,331,648 pixels across texture uploads.',
    library: finishKinds.map((kind) => ({ kind, ...finishes[kind] })),
    weather:
      'Optional procedural.weather starts from style factory, service or abandoned. Override individual layers 0–1, age, distribution, interaction 0–1, color #rrggbb, scale 0.25–4 and direction ±360 degrees. Set age:0 for a clean comparison keeping layer settings. See weatherPresets. mapping.reliefMask:true projects local depth, edges and exposure on square tiles without rotation or mirroring. For box mapping use zero offset and a tile at least 1.08 × largest component extent. Six local depth views cost six times the pixels. Planar uses one view, aligned to the local origin plus offset. Hidden layers share the topmost projection. Other modes use tile detail.',
    weatherPresets,
  }
}
export function shotGuide() {
  const from = { position: [56, -70, 37], target: [0, 0, 3], projection: 'perspective', fov: 36 } as const
  const to = { ...from, position: [27, -54, 26], fov: 30 }
  return {
    tracking:
      'On a shot, add follow:{ids:["person-id"],mode:"dolly",anchor:"RightHand",offset:[0,0,20]}. Choose 1–8 unique node IDs. Aim keeps the eye fixed, dolly carries the eye-to-aim vector, group backs up to fit all anchors using radius in mm. Modes are lowercase. World offset in mm. Anchors are body (default), origin, Head, Hips, LeftHand, RightHand, LeftFoot, RightFoot, load for mechanisms. Body follows a herd’s featured animal. Omit follow for the original lens.',
    use: 'Read scene_inspect detail shots. On a timeline of at least four seconds with no overlapping shots, run commands as one scene_apply. Use op shot to insert or replace by ID. Remove with removeShot and id. bookmark stores a camera without changing the view. removeBookmark takes id.',
    commands: [
      { op: 'bookmark', bookmark: { id: 'wide', name: 'Opening lens', camera: from } },
      {
        op: 'shot',
        shot: { id: 'approach', name: 'Approach', start: 0, end: 3, from, to, transition: 'smooth' },
      },
      {
        op: 'shot',
        shot: {
          id: 'dial',
          name: 'Gauge',
          start: 3,
          end: 4,
          from: { ...from, position: [0, -4, 52] },
          transition: 'cut',
        },
      },
    ],
    rules:
      'Seconds. Intervals include start and exclude end except at the timeline end. No overlap, minimum 0.001 s. Up to 256 takes and 128 bookmarks. Omit to or use cut for a hold. smooth and linear interpolate position, target and FOV with matching projection. Shots override camera tracks only inside each interval. Inspect scene_inspect detail world with time or scene_capture without touching playback.',
    delivery:
      'Use project_export action estimate then start with format video and options {width:1920,height:1080,fps:24,quality:"high"}. An explicit options.camera locks one view for the film. Animated GLB has transform tracks and companion lens and cut data for the runtime player.',
  }
}
export function runtimeGuide(doc: SceneDocument) {
  const request = { projectId: doc.id, revision: doc.revision, action: 'estimate', format: 'game' }
  return {
    use: 'Try project_export with these examples. Use action start after checking the returned budget. Poll status and result with jobId. review opens delivery. Use the independent runtime player for component picking, LODs and variable FOV.',
    profiles,
    detailLevels,
    collisionKinds,
    actionCount: doc.timeline.actions?.length ?? 0,
    actions: doc.timeline.actions?.slice(0, 20).map((a) => ({
      id: a.id,
      name: a.name,
      rangeSeconds: a.rangeSeconds,
      playback: a.playback,
      bindings: a.bindings.slice(0, 16),
      total: a.bindings.length,
    })),
    author:
      'Read timeline_control before editing. scene_apply command {op:"timeline",patch:{actions:[...]}} replaces the list atomically. Preserve other definitions. Each has id, name, rangeSeconds:[in,out], bindings:[{partId,property:"position"|"quaternion"|"scale"|"deformation"}], playback:"normalized"|"once"|"loop", stop:"hold"|"rest". Sample motion before choosing channels. Set actionIds in game options, only one for a standalone clip. Omit for legacy export.',
    optimize:
      'options.optimization supports policy balanced, low-draw or low-memory, instancing auto or off, budgets with optional full, medium, distant or collision limits {modelDraws,triangles,geometryBytes}, deliveryBytes and onExceeded warn or block. Each level may override onExceeded or individual severity, e.g. {modelDraws:330,severity:{modelDraws:"block"}}. Blocked outputs require new settings and a new job. Use separateIds for a single export. To keep future material overrides independent, preserve semantic fields and update semantic.independent via scene_apply. Record the reason in semantic.custom with key game.use.',
    gantry: {
      yard: 'Top-level frames remain independently movable. Group fixed repeated parts under one parent with a shared material. Export once with instancing off and once with auto. Compare cost, culling bounds and the retained owners in both results.',
      build: {
        ...request,
        options: {
          profile: 'bundle',
          actionIds: ['crane.travel', 'crane.lift'],
          collisionIds: ['power_box'],
          optimization: {
            policy: 'balanced',
            instancing: 'auto',
            budgets: { full: { modelDraws: 330, severity: { modelDraws: 'warn' } } },
          },
        },
      },
      playback: {
        action: 'inspect',
        jobId: 'REPLACE_WITH_JOB_ID',
        section: 'owners',
        owner: 'load',
        poses: [
          { id: 'crane.travel', phase: 0.6 },
          { id: 'crane.lift', phase: 0.25 },
        ],
      },
    },
    inspect:
      'After result, project_export action inspect uses jobId, level, section owners, surfaces, actions, colliders or diagnostics, optional owner or search query, poses:[{id,phase}], offset and limit (24 max). Owner-local Z-up mm. World Y-up metres. Review source stamp and digest. Use scene_capture for the editor and Inspect result in Studio for delivered images.',
    delivery:
      'review for manual download. In an unattended session use action save. Trusted collector only for action read with explicit per-result approval. See topic production. Never put host grants or file paths into project data.',
    examples: [
      {
        ...request,
        options: {
          profile: 'articulated',
          aspect: 16 / 9,
          translationMm: 0.01,
          rotationDeg: 0.01,
          scaleError: 0.00001,
        },
      },
      {
        ...request,
        options: { profile: 'runtime', lod: 'medium', maxErrorMm: 0.08, ratio: 0.55, batchVertices: 65536 },
      },
      { ...request, options: { profile: 'bundle', collision: 'compound', aspect: 16 / 9 } },
      { ...request, options: { profile: 'clip', clipName: 'Maintenance' } },
    ],
    meaning:
      'articulated keeps the editable hierarchy. runtime batches compatible rigid parts while retaining source ranges. static uses the current pose. clip targets the same compatible rig. bundle includes all detail levels, proxies and metadata. Tolerances simplify sampled tracks, zero disables channel reduction. glTF uses metres and Y up. Supply preservation lists as preserveIds, suppressIds, separateIds or collisionIds in options.',
    semantic: {
      op: 'update',
      id: 'gauge',
      patch: {
        semantic: {
          role: 'Instrument dial',
          interactionId: 'pressure',
          category: 'instrument',
          point: [0, 0, 3],
          jointAxis: [0, 0, 1],
          independent: true,
          lod: 'preserve',
          collision: 'manual',
          proxies: [{ kind: 'cylinder', radius: 15, height: 7 }],
          custom: [{ key: 'units', value: 'bar' }],
        },
      },
    },
    metadata:
      'Replace a complete node.semantic object or clear with null. point and primitive proxies use local mm, rotation XYZ degrees. Proxy kinds box (size triple), sphere (radius), capsule (radius and length), cylinder (radius and height). Up to 32. collision none omits a node. lod preserve, near or medium. Tags are data only. See mechanics for attachment frames.',
  }
}
