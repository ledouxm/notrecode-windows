import {generateKeyPairSync,sign,createHash,createPublicKey} from 'node:crypto'
import {readFileSync,writeFileSync,existsSync,createReadStream} from 'node:fs'
const secret='.release-key.pem'
const pub='delivery/dist/launcher/release.pub'
if(!existsSync(secret)){
 if(existsSync(pub))throw Error('Missing private key for this release channel')
 const {privateKey,publicKey}=generateKeyPairSync('ed25519')
 writeFileSync(secret,privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600,flag:'wx'})
 writeFileSync(pub,publicKey.export({type:'spki',format:'pem'}),{flag:'wx'})
}
const key=readFileSync(secret)
if(createPublicKey(key).export({type:'spki',format:'pem'})!==readFileSync(pub,'utf8'))throw Error('Wrong release key')
const file=process.argv[2]
if(file){
 const h=createHash('sha256')
 for await(const d of createReadStream(file))h.update(d)
 writeFileSync(file+'.sig',sign(null,h.digest(),key))
}
