import {spawn} from 'node:child_process'
import {resolve,join} from 'node:path'
import fs from 'node:fs'
import http from 'node:http'
const root=fs.mkdtempSync(resolve('codex-test-'))
const env={...process.env,NOTRECODE_SHARED_SERVER:'off'}
for(const k of ['HOME','USERPROFILE','APPDATA','LOCALAPPDATA','CODEX_HOME','XDG_DATA_HOME','XDG_CONFIG_HOME','XDG_CACHE_HOME','TEMP','TMP']) {
 env[k]=resolve(root,k)
 fs.mkdirSync(env[k],{recursive:true})
}
for(const k of Object.keys(env))if(/KEY|TOKEN|PASSWORD/i.test(k))delete env[k]
env.CODEX_HOME=join(env.LOCALAPPDATA,'NotrecodeWindows','profile','codex')
fs.mkdirSync(env.CODEX_HOME,{recursive:true})
const server=http.createServer((req,res)=>{
 console.log('local API',req.method,req.url.split('?')[0])
 req.resume()
 if(!req.url.includes('responses')){res.writeHead(404);res.end('{}');return}
 res.writeHead(200,{'Content-Type':'text/event-stream'})
 const msg={type:'message',role:'assistant',id:'msg_abc',status:'completed',content:[{type:'output_text',text:'NCW_OK',annotations:[]}]}
 const response={id:'resp_abc',object:'response',status:'completed',model:'gpt-5',output:[msg],usage:{input_tokens:2,output_tokens:1,total_tokens:3}}
 for(const data of [{type:'response.created',response:{...response,status:'in_progress',output:[]}},{type:'response.output_item.done',output_index:0,item:msg},{type:'response.completed',response}])res.write('event: '+data.type+'\ndata: '+JSON.stringify(data)+'\n\n')
 res.end()
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
fs.writeFileSync(join(env.CODEX_HOME,'config.toml'),`model_provider="fixture"
model="gpt-5"
[model_providers.fixture]
name="fixture"
base_url="http://127.0.0.1:${server.address().port}/v1"
wire_api="responses"
`)
const home=join(env.LOCALAPPDATA,'NotrecodeWindows','profile')
fs.mkdirSync(home,{recursive:true})
env.PATH=env.SystemRoot+'\\System32;'+env.SystemRoot+';'+env.SystemRoot+'\\System32\\WindowsPowerShell\\v1.0'
const child=spawn(resolve(process.argv[2]||'beta','versions','win02','node.exe'),[resolve(process.argv[2]||'beta','versions','win02','boot.mjs'),'-p','Say hello','--agent','codex'],{cwd:root,env,stdio:['ignore','pipe','pipe']})
let output=''
for(const s of [child.stdout,child.stderr])s.on('data',d=>output+=d)
child.on('exit',c=>{console.log(c,output.slice(-800));process.exit(c===0&&output.includes('NCW_OK')?0:1)})
setTimeout(()=>child.kill(),45000).unref()
