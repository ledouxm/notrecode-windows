import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
const file=join(process.argv[2],'packages/plugin-host/src/isolation/child-files.ts')
const before='runner: bundled, pluginApi: hasApi ? api : undefined, roots: undefined'
const after='runner: bundled, pluginApi: hasApi ? api : undefined, roots: hasApi ? [path.dirname(bundled)] : undefined'
const source=readFileSync(file,'utf8')
if(!source.includes(after)){
 if(source.split(before).length!==2)throw Error('Isolation layout changed, review runtime roots')
 writeFileSync(file,source.replace(before,after))
}
function replace(relative,from,to){
 const path=join(process.argv[2],'plugins',relative)
 const old=readFileSync(path,'utf8')
 if(old.includes(to))return
 if(old.split(from).length!==2)throw Error('Review '+relative)
 writeFileSync(path,old.replace(from,to))
}
const absolute=name=>String.raw`(${name}.startsWith('/') || /^[a-z]:[\\/]/iu.test(${name}))`
replace('threads/src/portable.ts',"!project.startsWith('/')",'!'+absolute('project'))
replace('workspace/src/workspaces.ts',"project !== undefined && project.startsWith('/')","project !== undefined && "+absolute('project'))
replace('tools-core/src/plugin.ts',"project?.startsWith('/')","project != null && "+absolute('project'))
replace('tools-core/src/fs-tools.ts',"project.startsWith('/') || project.startsWith('~/')",absolute('project')+" || project.startsWith('~/')")
replace('threads/src/ui/project-picker.ts',"query.startsWith('/') || query.startsWith('~')",absolute('query')+" || query.startsWith('~')")
replace('threads/src/projects.ts',"const trimmed = typed.trim()",String.raw`const trimmed = typed.trim().replaceAll('\\', '/')`)
replace('threads/src/projects.ts',"!trimmed.startsWith('/')","!"+absolute('trimmed'))
replace('threads/src/projects.ts',"cut === 0 ? '/' : trimmed.slice(0, cut)","cut === 0 ? '/' : cut === 2 && trimmed[1] === ':' ? trimmed.slice(0,3) : trimmed.slice(0, cut)")
// Bundle these children as for the embedded distribution. There is no checkout on the target.
const build=join(process.argv[2],'apps/cli/build.ts')
const original=readFileSync(build,'utf8')
const bare='external: [...bundleExternals, /^[^./]/u],'
if(original.includes(bare)){
 if(original.split(bare).length!==3)throw Error('Check bundled child dependencies')
 writeFileSync(build,original.replaceAll(bare,'external: [...bundleExternals],'))
}
