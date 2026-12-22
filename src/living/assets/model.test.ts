import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach,describe,it,expect,vi } from 'vitest'
import * as T from 'three'
import { createDocument,SceneStore } from '../../core'
import { AssetPool,importProject,exportProject } from '../../assets'
import { modelSchema } from './schema'
import { catalog,candidateSource,filterCatalog,matchingCandidates } from './catalog'
import { makeModel,clipTime } from './model'
import { combineSources,reviewRights } from './rights'
import { materialize } from './envelope'
import { inspectImage } from '../../assets/image'

afterEach(()=>vi.unstubAllGlobals())

function synth(interpolation='LINEAR') {
  const values=interpolation==='CUBICSPLINE'?
    [0,0,0, 0,0,0, 1,0,0, 1,0,0, 2,0,0, 0,0,0]:
    [0,0,0, 2,0,0]
  const data=new Float32Array([0,0,0,1,0,0,0,1,0, 1,3, ...values])
  const json={
    asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],
    nodes:[{name:'Same name',children:[1]},{name:'Same name',mesh:0}],
    buffers:[{byteLength:data.byteLength}],
    bufferViews:[{buffer:0,byteLength:36},{buffer:0,byteOffset:36,byteLength:8},{buffer:0,byteOffset:44,byteLength:values.length*4}],
    accessors:[
      {bufferView:0,componentType:5126,type:'VEC3',count:3,min:[0,0,0],max:[1,1,0]},
      {bufferView:1,componentType:5126,type:'SCALAR',count:2,min:[1],max:[3]},
      {bufferView:2,componentType:5126,type:'VEC3',count:values.length/3},
    ],
    meshes:[{primitives:[{attributes:{POSITION:0}}]}],
    animations:[{channels:[{sampler:0,target:{node:1,path:'translation'}}],samplers:[{input:1,output:2,interpolation}]}],
  }
  return {json,data,glb:()=>new Blob([materialize(json,[new Uint8Array(data.buffer)],data.byteLength)])}
}
function wildlife(key:string) {
  const bytes=readFileSync('public/living/'+key+'.glb')
  const candidate=catalog.find(c=>c.key===key)!
  return {file:new Blob([Uint8Array.from(bytes)]),candidate,source:candidateSource(candidate)}
}
describe('registered model pipeline',()=>{
  it.each(['LINEAR','CUBICSPLINE','STEP'])('preserves %s with a nonzero start, source names, nested frames and independently sampled times',async method=>{
    const pool=new AssetPool()
    const asset=await pool.registerModel(synth(method).glb(),'Test')
    expect(asset.model.dimensions).toEqual([1000,0,1000])
    expect(asset.model.clips[0]).toMatchObject({name:'Clip 1',start:1,end:3,duration:2})
    const a=await makeModel({assetId:asset.id,loop:false},pool,asset)
    const b=await makeModel({assetId:asset.id,speed:-1},pool,asset)
    const get=(actor:typeof a)=>actor.root.getObjectByName('gltf_node_1')!
    expect(get(a).userData.sourceName).toEqual('Same name')
    expect(get(a).parent?.userData.sourceName).toEqual('Same name')
    a.seek(1)
    b.seek(0)
    expect(get(a).getWorldPosition(new T.Vector3()).x).toBeCloseTo(method==='STEP'?0:1000,4)
    expect(get(b).getWorldPosition(new T.Vector3()).x).toBeCloseTo(2000,4)
    a.seek(2)
    expect(get(a).position.x).toEqual(2)
    a.seek(0)
    expect(get(a).position.x).toEqual(0)
    a.dispose();b.dispose()
  })
  it.each(['Stag','Deer','Wolf'])('imports real %s skin, clips and credits with shared mesh storage and independent poses',async key=>{
    const pool=new AssetPool()
    const {file,candidate,source}=wildlife(key)
    const asset=await pool.registerModel(file,key,{source})
    if(process.env.KINETIC_MODEL_CORPUS){
      const m=asset.model
      console.log(JSON.stringify({key,nodes:m.nodes,triangles:m.triangles,dimensions:m.dimensions,vertices:m.vertices,bones:m.bones,skins:m.skins,clips:m.clips.map(c=>[c.name,c.duration]),slots:m.slots,resolution:m.resolution,memory:m.memory}))
    }
    expect(asset.hash).toBe(candidate.hash)
    expect(candidate).toMatchObject({sourceMm:asset.model.dimensions,triangles:asset.model.triangles,joints:asset.model.bones,materials:asset.model.materials,textures:asset.model.textures,decodedBytes:asset.model.memory})
    expect(asset.model.bones).toBeGreaterThan(30)
    expect(asset.model.clips.map(c=>c.name)).toEqual(['Walk','Idle','Eating','Gallop'])
    const opts={assetId:asset.id,scale:candidate.scale}
    const a=await makeModel(opts,pool,asset)
    const b=await makeModel({...opts,clip:1},pool,asset)
    const get=(actor:typeof a)=>actor.root.getObjectByProperty('isSkinnedMesh',true) as T.SkinnedMesh
    expect(get(a).skeleton).not.toBe(get(b).skeleton)
    expect(get(a).geometry).toBe(get(b).geometry)
    const before=get(a).skeleton.boneMatrices!.slice()
    const other=get(b).skeleton.boneMatrices!.slice()
    a.seek(.223)
    expect(get(a).skeleton.boneMatrices).not.toEqual(before)
    expect(get(b).skeleton.boneMatrices).toEqual(other)
    a.seek(0)
    expect(get(a).skeleton.boneMatrices).toEqual(before)
    a.dispose();b.seek(.5);b.dispose()
    const review=reviewRights([asset],'game')
    expect(review.blocked).toBe(false)
    expect(review.manifest.assets[0].sources[0].verified).toBe(true)
    expect(review.credits).toContain('Quaternius')
  })
  it('compares dimensions, motion, rig, style, triangle cost and offline rights',()=>{
    const rows=matchingCandidates(catalog,{rig:'quadrupeds',animation:'walking',offline:true,license:'CC0-1.0',category:'animals',style:'low-poly',maxTriangles:4000,minHeightMm:1000,maxHeightMm:2000})
    expect(rows.map(c=>c.key)).toEqual(['Stag','Deer'])
    expect(matchingCandidates(rows,{maxBytes:1_000_000}).map(c=>c.key)).toEqual(['Deer'])
    expect(filterCatalog('quadrupeds walking GLB')).toHaveLength(4)
  })
  it.each(['Stag','Deer','Wolf'])('samples the imported %s against the slope, measures raw and corrected skin, and seeks reversibly',async key=>{
    const pool=new AssetPool(),{file,candidate,source}=wildlife(key)
    const asset=await pool.registerModel(file,key,{source})
    const route={from:[0,3500],to:[0,-3500],duration:6,terrain:{slope:8,relief:0,width:15000,depth:15000}}
    const opts={assetId:asset.id,clip:0,scale:candidate.scale}
    for(const offset of [0,40,...(key==='Stag'?[-1]:[])]){
      const plant=offset!==-1
      const actor=await makeModel(modelSchema.parse({...opts,traverse:{...route,hoofOffset:plant?offset:0,plant,showContacts:true,showTrails:true}}),pool,asset)
      const initial=actor.inspect(0)
      expect(initial.path![2]).toBeGreaterThan(0)
      const samples=key==='Stag'?360:60
      let active=0,air=0,gap=0,raw=0,drift=0,reach=0,angle=0,worstTime=0,joint=''
      for(let i=0;i<=samples;i++){
        actor.seek(6*i/samples)
        const pose=actor.inspect(6*i/samples)
        for(const c of pose.contacts!){
          if(!c.active){air++;continue}
          active++
          if(c.gap>gap){worstTime=6*i/samples;joint=c.joint;gap=c.gap}
          raw=Math.max(raw,Math.abs(c.rawGap))
          drift=Math.max(drift,c.driftMm??0)
          reach=Math.max(reach,c.reachMm)
          angle=Math.max(angle,c.angle)
        }
      }
      expect(actor.inspect(7).path![2]).toBeLessThan(0)
      expect(actor.inspect(0)).toEqual(initial)
      if(process.env.KINETIC_MODEL_CORPUS)console.log(JSON.stringify({species:key,offset,plant,active,air,gap,raw,drift,reach,angle,worstTime,joint}))
      expect(active).toBeGreaterThan(samples)
      expect(air).toBeGreaterThan(0)
      if(plant){
        expect(gap).toBeGreaterThanOrEqual(offset*.8)
        expect(gap).toBeLessThan(5+offset)
        expect(drift).toBeLessThan(5)
      }else{
        expect(gap).toBeGreaterThan(15)
        expect(gap).toBeCloseTo(raw)
        expect(drift).toBeGreaterThan(60)
      }
      actor.dispose()
    }
  })
  it('binds original bytes to the document, and reopens the portable package with an empty pool',async()=>{
    const pool=new AssetPool()
    const {file,source}=wildlife('Deer')
    const asset=await pool.registerModel(file,'Doe',{source,id:'deer'})
    const store=new SceneStore(createDocument('Walk','study'),doc=>pool.bind(doc))
    const project=await store.apply([{op:'asset',asset},{op:'create',node:{id:'doe',name:'Doe',living:{kind:'model',options:{assetId:'deer',clip:2,scale:.32}}}}])
    const bundle=exportProject(project,pool)
    expect(bundle.ext).toEqual('kinetic')
    const next=new AssetPool()
    const reopened=await importProject(bundle.blob,next)
    expect(reopened.assets).toEqual([asset])
    expect(await next.blob(asset).arrayBuffer()).toEqual(await file.arrayBuffer())
    const corrupted=new Blob([bundle.blob.slice(0,-1),new Uint8Array([221])])
    await expect(importProject(corrupted,next)).rejects.toThrow()
    expect(next.blob(asset).size).toEqual(file.size)
  })
  it('rejects invalid names, sparse data and destructive resource requests before allowing the next valid file',async()=>{
    const pool=new AssetPool()
    const bad=synth()
    bad.json.nodes[0].children=[0]
    await expect(pool.registerModel(bad.glb(),'Circular')).rejects.toThrow(/Cyclic/)
    const oversized=synth()
    oversized.json.accessors[0].count=500_000_000
    await expect(pool.registerModel(oversized.glb(),'Oversized')).rejects.toThrow(/count/)
    const nan=synth()
    nan.data[0]=NaN
    await expect(pool.registerModel(nan.glb(),'NaN')).rejects.toThrow(/numeric/)
    const invalid=synth()
    Object.assign(invalid.json.accessors[0],{sparse:{count:2,indices:{bufferView:0,componentType:5121},values:{bufferView:0}}})
    await expect(pool.registerModel(invalid.glb(),'Sparse')).rejects.toThrow(/Sparse/)
    const draco=synth()
    Object.assign(draco.json,{extensionsUsed:['KHR_draco_mesh_compression']})
    await expect(pool.registerModel(draco.glb(),'Draco')).rejects.toThrow(/KHR_draco/)
    const c=new AbortController()
    c.abort()
    await expect(pool.registerModel(synth().glb(),'Cancel',{signal:c.signal})).rejects.toThrow()
    expect((await pool.registerModel(synth().glb(),'Good')).model.triangles).toBe(1)
    expect(modelSchema.safeParse({assetId:'a',scale:-1}).success).toBe(false)
  })
  it('resolves companion buffers from explicit selections only and retains original bytes',async()=>{
    const pool=new AssetPool()
    const fetch=vi.fn()
    vi.stubGlobal('fetch',fetch)
    const {json,data}=synth()
    const companion=new File([data],'mesh.bin')
    function withUri(uri:string){
      Object.assign(json.buffers[0],{uri})
      return new Blob([JSON.stringify(json)])
    }
    for(const uri of ['https://untrusted.invalid/example.bin','../mesh.bin','%2e%2e/mesh.bin','C:\\mesh.bin','//share/model.bin','neighbor.bin'])
      await expect(pool.registerModel(withUri(uri),'mesh',{companions:[companion]})).rejects.toThrow()
    const asset=await pool.registerModel(withUri('buffers/mesh.bin'),'mesh',{companions:[companion]})
    expect(asset.mime).toBe('application/vnd.kinetic.gltf')
    expect(asset.model.files.map(f=>f.name)).toEqual(['model.gltf','mesh.bin'])
    expect(fetch).not.toHaveBeenCalled()
    const p2=new AssetPool()
    await p2.hydrate({assets:[asset]},[pool.blob(asset)])
    expect(p2.blob(asset).size).toEqual(asset.size)
  })
  it('checks private fields, explicit output restrictions, attribution and provenance union',async()=>{
    const pool=new AssetPool()
    const {file,source}=wildlife('Wolf')
    const a=await pool.registerModel(file,'Wolf',{source})
    const b=await pool.registerModel(file,'Wolf local')
    b.sources[0]={...b.sources[0],license:'restricted',allowed:['render'],creator:'User',url:'https://private.invalid?token=hidden',evidence:'C:\\local\\photo.jpg'}
    const combined=combineSources(a,b)
    expect(combined.id).toBe(a.id)
    expect(combined.sources).toHaveLength(2)
    expect(reviewRights([combined],'model').blocked).toBe(true)
    const review=reviewRights([combined],'render')
    expect(review.blocked).toBe(false)
    expect(review.issues[0].severity).toBe('review')
    expect(JSON.stringify(review)).not.toMatch(/private\.invalid|hidden|photo\.jpg/)
    expect(reviewRights([{...b,sources:[{...b.sources[0],license:'CC-BY-4.0'}]}],'render').blocked).toBe(true)
    expect(filterCatalog('quadruped walk offline')).toHaveLength(3)
    expect(clipTime({assetId:'a',speed:-2,start:1,end:5},0,7,.25)).toBe(4.5)
  })
})

// Point this at a small, locally authorized collection for a structural check.
// Header and scene tests in Node cannot prove raster decoding or GPU fidelity.
if(process.env.KINETIC_MODEL_CORPUS){
  const dir=process.env.KINETIC_MODEL_CORPUS
  it('measures selected public samples without network or private files',async()=>{
    vi.stubGlobal('self',globalThis)
    vi.stubGlobal('createImageBitmap',async (blob:Blob)=>({...inspectImage(await blob.arrayBuffer()),close(){}}))
    for(const key of ['Fox','CesiumMan','RiggedFigure','Lantern','WaterBottle','CesiumMilkTruck','AnimatedMorphCube','DiffuseTransmissionPlant','RobotExpressive']){
      const pool=new AssetPool()
      const bytes=readFileSync(join(dir,key+'.glb'))
      const asset=await pool.registerModel(new Blob([Uint8Array.from(bytes)]),key)
      const m=asset.model
      const obj=await makeModel({assetId:asset.id},pool,asset)
      const item=catalog.find(c=>c.key===key)
      if(item)expect(item).toMatchObject({sourceMm:m.dimensions,triangles:m.triangles,joints:m.bones,materials:m.materials,textures:m.textures,decodedBytes:m.memory,resolution:m.resolution,clips:m.clips.map(c=>c.name)})
      obj.seek(.125)
      obj.dispose()
      console.log(JSON.stringify({key,hash:asset.hash,bytes:asset.size,nodes:m.nodes,triangles:m.triangles,dimensions:m.dimensions,vertices:m.vertices,bones:m.bones,skins:m.skins,clips:m.clips.map(c=>[c.name,c.duration]),morphs:m.morphs,slots:m.materials,textures:m.textures,pixels:m.pixels,resolution:m.resolution,memory:m.memory,warnings:m.warnings}))
      expect(m.triangles).toBeGreaterThan(0)
    }
  },30000)
}
