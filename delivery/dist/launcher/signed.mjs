import {verify,createHash} from 'node:crypto'
import {readFileSync,createReadStream} from 'node:fs'
import {resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
const file=resolve('Update.zip')
try {
 const signature=readFileSync(file+'.sig')
 const hash=createHash('sha256')
 for await(const bytes of createReadStream(file))hash.update(bytes)
 const digest=hash.digest()
 if(!verify(null,digest,readFileSync(new URL('./release.pub',import.meta.url)),signature))throw Error('Signature invalide')
 const id='build-'+digest.toString('hex').slice(0,16)
 const ps=resolve(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe')
 const result=spawnSync(ps,['-NoProfile','-ExecutionPolicy','Bypass','-File',resolve('launcher/Update.ps1'),'-ZipPath',file,'-Sha256',digest.toString('hex'),'-Id',id],{stdio:'inherit'})
 process.exitCode=result.status??1
} catch (error) {
 console.error('Mise a jour refusee. Verifiez Update.zip et Update.zip.sig.',error.message)
 process.exitCode=1
}
