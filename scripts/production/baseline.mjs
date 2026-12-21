// Use an untouched exported master outside the distribution. No editor internals.
import { chromium } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { cpus, totalmem, release } from 'node:os'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { go, choose, button } from '../../tests/browser/ui.mjs'

const url = process.env.STUDIO_URL || 'http://127.0.0.1:5323/kinetic-studio/'
const dir = process.env.OUT || '.test/p23/baseline'
const project = resolve(process.env.LEVIATHAN || '.test/p23/reference/kinetic/leviathan.kinetic.json')
const bytes = await readFile(project)
const master = JSON.parse(bytes)
const hash = createHash('sha256').update(bytes).digest('hex')
assert.equal(hash, '8664a65aa3c14d778929ce01146a43a020c220de44f81a4d0723cab02c8f29ee')
await mkdir(dir, {recursive:true})
const browser = await chromium.launch({channel:process.env.STUDIO_CHROME || 'chrome',
  args:['--enable-features=WebMCP','--enable-unsafe-swiftshader']})
const viewport = {width:1680, height:990}
const result = {url, browser:browser.version(),viewport,os:release(),cpu:cpus()[0].model,ram:totalmem(),
  sourceRevision:master.revision,hash,elapsedMs:{},errors:[]}
const page = await browser.newPage({viewport,baseURL:url, reducedMotion:'reduce'})
page.setDefaultTimeout(90000)
page.on('pageerror',e=>result.errors.push(e.message))
const shot = name=>page.screenshot({path:dir+'/'+name+'.jpg',quality:94})
const call = (name,args={})=>page.webmcp.callTool(name,args)
async function timed(label,fn) {
  const t=performance.now()
  const data=await fn()
  result.elapsedMs[label]=Math.round(performance.now()-t)
  console.log(label,result.elapsedMs[label])
  return data
}
try {
  await go(page)
  result.tools=(await page.webmcp.tools()).map(t=>t.name)
  const chooser=page.waitForEvent('filechooser')
  await choose(page,'File and projects','Import project file')
  const file=await chooser
  await timed('open',async()=>{
    await file.setFiles(project)
    await button(page, master.name).waitFor()
    await page.locator('.saveState.saved').waitFor()
  })
  const {projectId,revision,nodes,motions}=await call('studio_describe')
  result.project={revision,nodes,motions}
  assert.equal(nodes,3996)
  await shot('studio')
  result.valid=await timed('validation',()=>call('scene_validate',{}))
  result.gpu=await page.evaluate(()=>{
    const gl=document.querySelector('canvas').getContext('webgl2')
    const ext=gl?.getExtension('WEBGL_debug_renderer_info')
    return {gpu:ext&&gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
      buffer:[gl?.drawingBufferWidth,gl?.drawingBufferHeight],heap:performance.memory?.usedJSHeapSize}
  })
  const sheet={inline:true,width:480,height:272,times:[0,38,53,75],columns:2}
  for(let i=0;i<3;i++){
    const capture=await timed('sheet'+i,()=>call('scene_capture',sheet))
    const png=capture.content?.find(c=>c.type==='image')
    if(png && i===0)await writeFile(dir+'/sheet.png',Buffer.from(png.data,'base64'))
    assert.ok(png,capture.message)
  }
  const stamp={projectId,revision}
  for(const [name,source] of Object.entries({
    shell:'outer = revolve([(15,0),(20,2),(18,8),(10,13),(2,15)],segs=40)\n_inner = revolve([(14.7,-1),(19.7,2),(17.7,8),(9.7,13),(1.7,14.7)],segs=40)\ncap = outer | cut(_inner)',
    closed:'cap = revolve([(15,0),(20,2),(18,8),(10,13),(2,15),(1.7,14.7),(9.7,12.7),(17.7,7.7),(19.7,2),(14.7,0),(15,0)],segs=40)',
    control:'block = box(8,12,16)'})){
    result[name]=await timed(name,()=>call('geometry_eval',{geometry:{kind:'source',source}}))
  }
  await button(page,'Export').click()
  const dialog=page.getByRole('dialog')
  await dialog.getByRole('button',{name:/^Animated 3D/}).first().click()
  await shot('export')
  if(process.env.BASELINE_22){
    await button(page,'Download').click()
    result.animatedLimit=await dialog.getByRole('alert').innerText()
    await shot('glb-limit')
    await dialog.getByRole('button',{name:/^Animation/}).first().click()
    if(await button(page,'Download').isEnabled())await button(page,'Download').click()
    await shot('film-limit')
    result.filmLimit=await dialog.innerText()
  }
  await page.keyboard.press('Escape')
  const id=master.nodes.find(n=>n.geometry?.kind==='box').id
  for(let i=0;i<5;i++){
    const edit=await timed('edit'+i,()=>call('scene_apply',{...stamp,label:'Timing label edit',commands:[
      {op:'update',id,patch:{name:'Check '+i}}]}))
    assert.ok(edit.ok,edit.message)
    stamp.revision=edit.revision
  }
  await call('timeline_control',{...stamp,time:41,playing:true})
  result.playback=await page.evaluate(async()=>{
    const gaps=[], start=performance.now()
    let last=start
    while(last-start<5000){
      const t=await new Promise(requestAnimationFrame)
      if(last-start>=1000)gaps.push(t-last)
      last=t
    }
    const ordered=[...gaps].sort((a,b)=>a-b)
    return {frames:gaps.length, fps:1000*gaps.length/gaps.reduce((a,b)=>a+b,0),
      median:ordered[Math.floor(gaps.length/2)],p95:ordered[Math.floor(gaps.length*.95)],gaps}
  })
  await call('timeline_control',{...stamp,time:0,playing:false})
  console.log(result.project,result.gpu,result.playback.fps,result.valid.triangles)
} catch(e){
  await shot('failure')
  throw e
} finally {
  await writeFile(dir+'/metrics.json',JSON.stringify(result,null,2))
  await browser.close()
}
