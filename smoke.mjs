import {spawn} from 'node:child_process'
import {resolve,join} from 'node:path'
import fs from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
const version=resolve(process.argv[2]||'final/versions/win02')
const {chromium}=await import(pathToFileURL(join(version,'node_modules/playwright-core/index.mjs')))
const root=fs.mkdtempSync(resolve('Profil é '))
const env={...process.env,BROWSER:'none',NOTRECODE_TEST_OWNER_PIPE:'1',NCW_PORT:process.argv[3]||'49189'}
for(const k of ['HOME','USERPROFILE','APPDATA','LOCALAPPDATA','XDG_DATA_HOME','XDG_CONFIG_HOME','XDG_CACHE_HOME','TEMP','TMP']) {
 env[k]=resolve(root,k)
 fs.mkdirSync(env[k],{recursive:true})
}
for(const k of Object.keys(env))if(/KEY|TOKEN|PASSWORD/i.test(k))delete env[k]
env.PATH=env.SystemRoot+'\\System32;'+env.SystemRoot+';'+env.SystemRoot+'\\System32\\WindowsPowerShell\\v1.0'
const home=join(env.LOCALAPPDATA,'NotrecodeWindows','profile')
const base='http://127.0.0.1:'+env.NCW_PORT
const child=spawn(join(version,'node.exe'),['boot.mjs'],{env,cwd:version})
let stdout=''
for(const s of [child.stdout,child.stderr])s.on('data',d=>stdout+=d)
const timer=setTimeout(()=>child.kill(),100000)
child.once('exit',()=>clearTimeout(timer))
let browser
try {
 let url
 for(let i=0;i<180&&!url&&child.exitCode===null;i++){await wait(250);url=stdout.match(/web UI: (http:\/\/127\.0\.0\.1:\d+\S+)/)?.[1]}
 assert.equal(new URL(url).origin,base)
 const token=fs.readFileSync(join(home,'secrets','SERVER_OWNER'),'utf8').trim()
 const call=async(op,input)=>{
 const r=await fetch(base+'/invoke/'+op,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(input),signal:AbortSignal.timeout(20000)})
 const result=await r.json()
 if(!r.ok)throw Error(op+' '+JSON.stringify(result).slice(0,800))
 return result
 }
 assert.equal((await call('threads.list',{})).threads.length,0)
 const available=await call('agents.list',{})
 const ids=(available.agents??available).map(a=>a.id)
 assert.ok(ids.includes('gemini')&&ids.includes('codex'),JSON.stringify(ids))
 console.log('fresh profile, Gemini and Codex OK')
 browser=await chromium.launch({channel:'msedge',headless:true})
 const p=await browser.newPage()
 p.on('pageerror',e=>console.log('error',e.message.slice(0,200)))
 await p.goto(url)
 await p.getByText('Get started',{exact:true}).first().waitFor({timeout:20000})
 console.log('Edge onboarding OK')
 await browser.close()
 const t=await call('threads.create',{title:'Vérification',project:root})
 console.log('thread created',t.project)
 const plugin=join(root,'hello-plugin')
 fs.cpSync(resolve('hello-plugin'),plugin,{recursive:true})
 await call('plugins.install',{source:plugin,enable:true,grant:['net']})
 const greeting=async()=> (await call('hello.greet',{name:'Martin'})).text
 assert.equal(await greeting(),'Hello Martin')
 await call('plugins.configure',{id:'hello',config:{greeting:'Bonjour'}})
 assert.equal(await greeting(),'Bonjour Martin')
 console.log('plugin install & live change OK')
 const entry=join(plugin,'src','plugin.ts')
 const code=fs.readFileSync(entry,'utf8')
 assert.ok(code.includes('input.name}'))
 fs.writeFileSync(entry,code.replace('input.name}', 'input.name} v2'))
 await call('plugins.update',{id:'hello'})
 assert.equal(await greeting(),'Bonjour Martin v2')
 console.log('live code change OK')
 for(const terminal of [false,true]){
 const name=terminal?'powershell-pty':'powershell-script'
 const proc=await call('processes.start',{name,cwd:root,command:"Write-Output ('NCW' + (21*2))",...terminal?{terminal:{cols:90,rows:30}}:{}})
 let text=''
 for(let i=0;i<50;i++){await wait(250);if(fs.existsSync(proc.log))text=fs.readFileSync(proc.log,'utf8');if(text.includes('NCW42'))break}
 if(!text.includes('NCW42'))throw Error(name+' '+text.slice(-360))
 console.log(name,'OK')
 }
 const {name}=await call('terminal.open',{cwd:root,size:{cols:100,rows:30},key:'live'})
 try {
  await wait(1600)
  await call('terminal.input',{name,data:"Write-Output ('RESULT' + (21*2))\r"})
  const record=(await call('processes.list',{})).find(x=>x.name===name)
  let transcript=''
  for(let i=0;i<50;i++){await wait(250);transcript=fs.readFileSync(record.log,'utf8');if(transcript.includes('RESULT42'))break}
  assert.ok(transcript.includes('RESULT42'),transcript.slice(-250))
  console.log('interactive input OK')
 }finally{await call('terminal.close',{name})}
 console.log('terminal close OK')
} catch(e) {console.error(e.message,stdout.replace(/http\S+/g,'[url]').slice(-700));process.exitCode=1}
finally {await browser?.close();child.stdin.end();setTimeout(()=>{if(child.exitCode===null)child.kill()},6000).unref()}
