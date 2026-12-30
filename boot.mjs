import {join,resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {mkdirSync,existsSync,writeFileSync} from 'node:fs'
const root=dirname(fileURLToPath(import.meta.url))
const env=process.env
if(process.platform!=='win32'||process.arch!=='x64')throw Error('Windows x64 requis')
const home=join(env.LOCALAPPDATA,'NotrecodeWindows','profile')
env.NOTRECODE_HOME=home
env.NOTRECODE_CONFIG_HOME=join(home,'config')
mkdirSync(home,{recursive:true})
const paths=env.PATH.split(';').filter(p=>p&&/^(?:[a-z]:\\|\\\\)/i.test(p))
const vendor=join(root,'codex')
const extra=[join(vendor,'bin'),join(vendor,'codex-path')]
if(!existsSync(join(vendor,'bin','codex.exe'))) console.warn('Codex absent. Gemini reste disponible.')
env.GEMINI_CLI_HOME=join(home,'gemini')
mkdirSync(env.GEMINI_CLI_HOME,{recursive:true})
env.CODEX_HOME=join(home,'codex')
mkdirSync(env.CODEX_HOME,{recursive:true})
const config=join(home,'config.json')
if(!existsSync(config)){
 const defaults={approvals:{mode:'ask'},plugins:{builtin:{'agent-runtimes':{enabled:true,config:{codexHookTrust:'notrecodeHomes'}}}}}
 try {writeFileSync(config,JSON.stringify(defaults,null,2),{flag:'wx'})}
 catch(e){if(e.code!=='EEXIST')throw e}
}
env.PATH=[root,...extra,...paths].join(';')
const port=Number(env.NCW_PORT||17340)
if(!Number.isInteger(port)||port<1024||port>65535)throw Error('NCW_PORT invalide')
const args=process.argv.slice(2)
if(args[0]==='--gemini-login'){
 const {spawnSync}=await import('node:child_process')
 const cli=join(root,'gemini','bundle','gemini.js')
 const result=spawnSync(process.execPath,[cli,...(args[1]==='--version'?['--version']:[])],{stdio:'inherit',cwd:env.GEMINI_CLI_HOME,env})
 if(result.error)throw result.error
 process.exit(result.status??1)
}
if(!args.length) {
 console.log('NOTREcode Windows - Gardez cette fenetre ouverte. Ctrl+C pour arreter.')
 // Avoid treating the distribution as a project.
 const workspace=join(home,'workspace')
 mkdirSync(workspace,{recursive:true})
 process.chdir(workspace)
 args.push('serve','--host','127.0.0.1','--port',String(port),'--open')
}
process.argv=[process.execPath,resolve(root,'notre.mjs'),...args]
await import('./notre.mjs')
