import {spawn} from 'node:child_process'
import {resolve,join} from 'node:path'
import fs from 'node:fs'
import http from 'node:http'
const version=resolve(process.argv[2]||'beta/versions/win02')
const root=fs.mkdtempSync(resolve('Gemini é '))
const env={SystemRoot:process.env.SystemRoot,ComSpec:process.env.ComSpec,PATHEXT:process.env.PATHEXT,NOTRECODE_SHARED_SERVER:'off'}
for(const k of ['HOME','USERPROFILE','APPDATA','LOCALAPPDATA','TEMP','TMP']) {
 env[k]=resolve(root,k)
 fs.mkdirSync(env[k],{recursive:true})
}
env.PATH=env.SystemRoot+'\\System32;'+env.SystemRoot+';'+env.SystemRoot+'\\System32\\WindowsPowerShell\\v1.0'
const home=join(env.LOCALAPPDATA,'NotrecodeWindows','profile','gemini','.gemini')
fs.mkdirSync(home,{recursive:true})
fs.writeFileSync(join(home,'settings.json'),JSON.stringify({security:{auth:{selectedType:'gemini-api-key'}},general:{enableAutoUpdate:false},telemetry:{enabled:false}}))
let calls=0,history=false
const server=http.createServer((req,res)=>{
 console.log('local API',req.method,req.url.split('?')[0])
 let request=''
 req.on('data',d=>request+=d)
 req.on('end',()=>{if(request.includes('GEMINI_ACP_OK_1'))history=true})
 if(req.url.includes('streamGenerateContent'))calls++
 const body={candidates:[{index:0,finishReason:'STOP',content:{role:'model',parts:[{text:'GEMINI_ACP_OK_'+calls}]}}],usageMetadata:{promptTokenCount:2,candidatesTokenCount:1,totalTokenCount:3}}
 if(req.url.includes('streamGenerateContent')){
 res.writeHead(200,{'Content-Type':'text/event-stream'})
 res.end('data: '+JSON.stringify(body)+'\n\n')
 }else{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(body))}
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
env.GOOGLE_GEMINI_BASE_URL='http://127.0.0.1:'+server.address().port
env.GEMINI_API_KEY='test-placeholder'
for(const turn of [1,2]){
 const child=spawn(join(version,'node.exe'),[join(version,'boot.mjs'),...(turn===2?['-c']:[]),'-p',turn===1?'Say hi':'Say hello again','--agent','gemini','--model','gemini-2.5-flash'],{cwd:root,env,stdio:['ignore','pipe','pipe']})
 let output=''
 for(const s of [child.stdout,child.stderr])s.on('data',d=>{console.log(String(d).slice(-800));output+=d})
 const timer=setTimeout(()=>child.kill(),65000)
 const code=await new Promise(r=>child.on('exit',r))
 clearTimeout(timer)
 if(code!==0||!output.includes('GEMINI_ACP_OK_'+turn))process.exit(1)
}
server.close()
if(!history)throw Error('Missing prior answer in resumed Gemini session')
console.log('ACP session resumed OK')
