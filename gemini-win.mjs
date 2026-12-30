import {readFileSync,writeFileSync} from 'node:fs'
const f='source/plugins/acp/src/builtin.ts'
const src=readFileSync(f,'utf8')
if(!src.includes('if (!settings.gemini)'))throw Error('Review ACP registration')
writeFileSync(f,src.replace('Off by default.', 'Enabled by default on Windows.').replace('if (!settings.gemini)',"const windows = globalThis.process?.platform === 'win32'\n    if (!(settings.gemini ?? windows))").replace("return [...plugins, localAgentPlugin(geminiProtocol,",`const cli = windows ? {
      ...geminiProtocol,
      binary: globalThis.process.execPath,
      args: (input: Parameters<typeof geminiProtocol.args>[0]) => [
        globalThis.process.execPath.replace(/[^\\\\/]+$/u, '') + 'gemini/bundle/gemini.js',
        ...geminiProtocol.args(input),
      ],
    } : geminiProtocol
    return [...plugins, localAgentPlugin(cli,`))
