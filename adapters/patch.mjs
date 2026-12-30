#!/usr/bin/env node
// notrecode-windows: applies the Windows adapters to a build copy of upstream, before the Linux build.
//
//   node adapters/patch.mjs <root>           apply (idempotent: an applied edit is recognised by its marker)
//   node adapters/patch.mjs <root> --check   report only; exit 0 all applied, 2 something pending, 1 an anchor is gone
//
// Every edit is guarded: its anchor must occur exactly once, or nothing is written at all. Covers process-tree
// cancellation (taskkill /T), launch-priority (PATH/PATHEXT, .cmd shims, no nice, no /bin/sh), the processes supervisor
// and its PTY (ConPTY command line, hang-up without a signal), and the terminal plugin (PowerShell 5.1, Windows home,
// prompt reading without ps/stty).

import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const tag = 'notrecode-windows'
/** Bracketed so no id is a prefix of another's marker (`launch` and `launch-script`). */
const mark = id => `[${tag}:${id}]`

/** Files copied whole into the tree; one that exists without the header is someone else's and is never replaced. */
export const copies = [{ id: 'windows-module', from: join(here, 'windows-host.ts'), to: 'packages/host/src/windows.ts' }]

const effectSpawnerFiles = root => {
  const store = join(root, 'node_modules/.pnpm')
  if (!existsSync(store)) return []
  return readdirSync(store)
    .filter(name => name.startsWith('@effect+platform-node-shared@'))
    .sort()
    .map(name => `node_modules/.pnpm/${name}/node_modules/@effect/platform-node-shared/dist/internal/nodeChildProcessSpawner.js`)
    .filter(file => existsSync(join(root, file)))
}

/** The edits, in order per file. `find` must occur once; `replace` carries `mark(id)`, which says it is applied. */
export const editsFor = root => [
  {
    id: 'host-export',
    file: 'packages/host/src/index.ts',
    find: "export { LaunchPriority } from './launch-priority.ts'\n",
    replace: `export { LaunchPriority } from './launch-priority.ts'\nexport { Windows } from './windows.ts' // ${mark('host-export')}\n`,
  },
  {
    id: 'node-import',
    file: 'packages/host/src/node.ts',
    find: "import { type HostAddress, type HostShape, type HostSignal, HostSignalFailed } from './contracts.ts'\n",
    replace: `import { type HostAddress, type HostShape, type HostSignal, HostSignalFailed } from './contracts.ts'\nimport { Windows } from './windows.ts' // ${mark('node-import')}\n`,
  },
  {
    id: 'group-alive',
    file: 'packages/host/src/node.ts',
    find: '  isGroupAlive: pid => Effect.sync(() => probe(-pid)),\n',
    replace: `  // ${mark('group-alive')}: Windows has no process groups; the tree's root pid stands for one.\n  isGroupAlive: pid => Effect.sync(() => (current()?.platform === 'win32' ? probe(pid) : probe(-pid))),\n`,
  },
  {
    id: 'signal-group',
    file: 'packages/host/src/node.ts',
    find: '        current()?.kill(-input.pid, input.signal)\n',
    replace: [
      `        // ${mark('signal-group')}: \`taskkill /T\` ends the tree, which is what a group signal reaches elsewhere.`,
      "        if (current()?.platform === 'win32') Windows.signalTree(input.pid, input.signal)",
      '        else current()?.kill(-input.pid, input.signal)',
      '',
    ].join('\n'),
  },
  {
    id: 'launch-import',
    file: 'packages/host/src/launch-priority.ts',
    find: "import { Host } from './host.ts'\n",
    replace: `import { Host } from './host.ts'\nimport { Windows } from './windows.ts' // ${mark('launch-import')}\n`,
  },
  {
    id: 'launch-native',
    file: 'packages/host/src/launch-priority.ts',
    find: '  const more = yield* addedHere(input.priority)\n  if (more === null) return ChildProcess.make(input.binary, [...input.args], input.options)\n',
    replace: [
      `  // ${mark('launch-native')}: PATH and PATHEXT as Windows reads them, no \`nice\`. An npm or pnpm \`.cmd\` shim runs its script`,
      '  // with node; any other batch file goes through `cmd.exe` with every argument escaped.',
      "  if (host.platform === 'win32') {",
      '    const asked = Object.fromEntries(',
      '      Object.entries(input.options.env ?? {}).map(([name, value]) => [name, Redacted.isRedacted(value) ? Redacted.value(value) : value]),',
      '    )',
      '    const inherited = yield* host.env',
      "    const named = Windows.envValue(asked, 'PATH')",
      '    const resolved = Windows.resolveLaunch({',
      '      binary: input.binary,',
      '      args: input.args,',
      "      searchPath: input.options.extendEnv === false ? named : (named ?? Windows.envValue(inherited, 'PATH')),",
      "      pathext: Windows.envValue(asked, 'PATHEXT') ?? Windows.envValue(inherited, 'PATHEXT'),",
      '    })',
      '    if (resolved === undefined)',
      '      return yield* new LaunchMissing({',
      '        program: input.binary,',
      "        message: 'it is not installed, or not on this PATH',",
      '        hint: `Install ${input.binary}, or add its folder to PATH.`,',
      '      })',
      '    return resolved.shell',
      '      ? ChildProcess.make(resolved.command, { ...input.options, shell: true, windowsHide: true })',
      '      : ChildProcess.make(resolved.command, [...resolved.args], { ...input.options, windowsHide: true })',
      '  }',
      '  const more = yield* addedHere(input.priority)',
      '  if (more === null) return ChildProcess.make(input.binary, [...input.args], input.options)',
      '',
    ].join('\n'),
  },
  {
    id: 'shell-words',
    file: 'packages/host/src/launch-priority.ts',
    find: "  const more = yield* addedHere(input.priority)\n  const plain: readonly [string, ReadonlyArray<string>] = ['/bin/sh', ['-c', input.script]]\n",
    replace: [
      `  // ${mark('shell-words')}: a terminal's line goes to the shell its syntax is written for, never \`/bin/sh\`.`,
      "  if ((yield* Host).platform === 'win32') return Windows.shellWords(input.script)",
      '  const more = yield* addedHere(input.priority)',
      "  const plain: readonly [string, ReadonlyArray<string>] = ['/bin/sh', ['-c', input.script]]",
      '',
    ].join('\n'),
  },
  {
    id: 'launch-script',
    file: 'packages/host/src/launch-priority.ts',
    find: '  const more = yield* addedHere(input.priority)\n  // Nothing to add: the script as the runtime always ran it, with the shell option making it one line.\n',
    replace: [
      `  // ${mark('launch-script')}: cmd.exe (Node's own \`shell: true\`) for a plain or \`&&\` line, PowerShell for its own`,
      '  // syntax, an sh only when one is configured or on PATH, and a refusal that says why otherwise.',
      "  if ((yield* Host).platform === 'win32') {",
      "    const plan = Windows.scriptPlan(input.script, 'script')",
      "    return plan.kind === 'cmd'",
      '      ? ChildProcess.make(input.script, { ...input.options, shell: true, windowsHide: true })',
      '      : ChildProcess.make(plan.words[0], [...plan.words[1]], { ...input.options, shell: false, detached: false, windowsHide: true })',
      '  }',
      '  const more = yield* addedHere(input.priority)',
      '  // Nothing to add: the script as the runtime always ran it, with the shell option making it one line.',
      '',
    ].join('\n'),
  },
  {
    id: 'pty-import',
    file: 'plugins/processes/src/supervisor/pty.ts',
    find: "import { LaunchPriority } from '@notrecode/host'\n",
    replace: `import { LaunchPriority, Windows } from '@notrecode/host' // ${mark('pty-import')}\n`,
  },
  {
    id: 'pty-args',
    file: 'plugins/processes/src/supervisor/pty.ts',
    find: '      binding.spawn(program[0], [...program[1]], {\n',
    replace: [
      `      // ${mark('pty-args')}: ConPTY takes one command line; cmd.exe's \`/s /c "…"\` must reach it verbatim.`,
      "      binding.spawn(program[0], globalThis.process?.platform === 'win32' ? Windows.ptyArgs(program) : [...program[1]], {",
      '',
    ].join('\n'),
  },
  {
    id: 'pty-hangup',
    file: 'plugins/processes/src/supervisor/pty.ts',
    find: "    hangUp: () => pty.kill('SIGHUP'),\n",
    replace: [
      `    // ${mark('pty-hangup')}: node-pty refuses any signal on Windows; a bare kill closes the pseudo-console.`,
      "    hangUp: () => (globalThis.process?.platform === 'win32' ? pty.kill() : pty.kill('SIGHUP')),",
      '',
    ].join('\n'),
  },
  {
    id: 'hangup-safe',
    file: 'plugins/processes/src/supervisor/terminal-session.ts',
    find: '            yield* Effect.sync(() => opened.hangUp()).pipe(Effect.ignore)\n',
    replace: [
      `            // ${mark('hangup-safe')}: a hang-up that throws must not skip ending the tree below.`,
      '            yield* Effect.try({ try: () => opened.hangUp(), catch: error => error }).pipe(Effect.ignore)',
      '',
    ].join('\n'),
  },
  {
    id: 'terminal-import',
    file: 'plugins/terminal/src/plugin.ts',
    find: "import { Host } from '@notrecode/host/host'\n",
    replace: `import { Host } from '@notrecode/host/host'\nimport { Windows } from '@notrecode/host' // ${mark('terminal-import')}\n`,
  },
  {
    id: 'terminal-home',
    file: 'plugins/terminal/src/plugin.ts',
    find: "      const home = Option.getOrElse(yield* Config.option(Config.String('HOME')), () => '/')\n",
    replace: [
      `      // ${mark('terminal-home')}: Windows sets USERPROFILE, not HOME.`,
      "      const home = Option.getOrElse(yield* Config.option(Config.String('HOME')), () => Windows.homeDir() ?? '/')",
      '',
    ].join('\n'),
  },
  {
    id: 'terminal-shell',
    file: 'plugins/terminal/src/plugin.ts',
    find: '                command: input.command === undefined ? (options.shell ?? loginShell) : commandShell(input.command),\n',
    replace: [
      `                // ${mark('terminal-shell')}: PowerShell 5.1 (or NOTRECODE_WINDOWS_SHELL) instead of \`$SHELL -l\`. A command`,
      "                // goes as it is: the supervisor's shell words route it by its syntax.",
      '                command:',
      "                  platform === 'win32'",
      '                    ? (input.command ?? options.shell ?? Windows.loginLine())',
      '                    : input.command === undefined',
      '                      ? (options.shell ?? loginShell)',
      '                      : commandShell(input.command),',
      '',
    ].join('\n'),
  },
  {
    id: 'reader-import',
    file: 'plugins/terminal/src/shell-reader.ts',
    find: "import { ParsedCommand } from '@notrecode/host'\n",
    replace: `import { ParsedCommand, Windows } from '@notrecode/host' // ${mark('reader-import')}\n`,
  },
  {
    id: 'shell-reader',
    file: 'plugins/terminal/src/shell-reader.ts',
    find: "  const wholeTable = () => spawner.string(ParsedCommand.make('ps', ['-A', '-o', 'pid=,pgid=,tpgid=,tty=,comm=']))\n",
    replace: [
      `  // ${mark('shell-reader')}: no \`ps\` or \`stty\`; one CIM read names the shell and the programs it runs.`,
      "  if (globalThis.process?.platform === 'win32') {",
      '    const tree = (shell: number) =>',
      "      spawner.string(ParsedCommand.make(Windows.windowsPowerShell(), Windows.treeProbeArgs(shell), { stdin: 'ignore' })).pipe(",
      '        Effect.map(Windows.parseTreeProbe),',
      '        Effect.orElseSucceed(() => undefined),',
      '      )',
      '    const windowsReader: ShellReader = {',
      '      foreground: shell =>',
      '        shell === null',
      '          ? Effect.succeed(undefined)',
      "          : Effect.map(tree(shell), found => (found === undefined ? undefined : { shell: found.shell, commands: found.children, tty: '' })),",
      '      atPrompt: (shell, options) =>',
      '        shell === null ? Effect.succeed(false) : Effect.map(tree(shell), found => found !== undefined && Windows.atPrompt(found, options?.fresh === true)),',
      '    }',
      '    return windowsReader',
      '  }',
      "  const wholeTable = () => spawner.string(ParsedCommand.make('ps', ['-A', '-o', 'pid=,pgid=,tpgid=,tty=,comm=']))",
      '',
    ].join('\n'),
  },
  {
    id: 'run-import',
    file: 'plugins/terminal/src/run-in-terminal.ts',
    find: "import type { ShellReader } from './shell-reader.ts'\n",
    replace: `import type { ShellReader } from './shell-reader.ts'\nimport { Windows } from '@notrecode/host' // ${mark('run-import')}\n`,
  },
  {
    id: 'run-folder',
    file: 'plugins/terminal/src/run-in-terminal.ts',
    find: 'const quoted = (folder: string) => ',
    replace: `// ${mark('run-folder')}: \`cd\` as the Windows shell reads it (PowerShell quotes, or cmd's \`/d "…"\`).\nconst quoted = (folder: string) => globalThis.process?.platform === 'win32' ? Windows.quoteFolder(folder) : `,
  },
  // A spawn with no `windowsHide` opens a console window per detached child on Windows (the supervisor, each process).
  ...effectSpawnerFiles(root).map(file => ({
    id: 'spawn-hide',
    file,
    find: '    windowsHide: options.windowsHide ?? !detached\n',
    replace: `    // ${mark('spawn-hide')}: a server never opens console windows on Windows.\n    windowsHide: options.windowsHide ?? (platform === "win32" ? true : !detached)\n`,
  })),
]

const occurrences = (text, find) => {
  let count = 0
  for (let at = text.indexOf(find); at !== -1; at = text.indexOf(find, at + find.length)) count += 1
  return count
}

const header = `notrecode-windows: the Windows answers`

/** Plans every write before any happens, so a missing anchor leaves the tree as it was. */
export const plan = root => {
  const problems = []
  const writes = new Map()
  const report = []
  for (const copy of copies) {
    const target = join(root, copy.to)
    const wanted = readFileSync(copy.from, 'utf8')
    const present = existsSync(target) ? readFileSync(target, 'utf8') : undefined
    if (present === wanted) report.push({ id: copy.id, file: copy.to, state: 'applied' })
    else if (present !== undefined && !present.includes(header)) problems.push(`${copy.to}: exists and is not ours; refusing to replace it`)
    else {
      writes.set(target, wanted)
      report.push({ id: copy.id, file: copy.to, state: present === undefined ? 'pending' : 'updated' })
    }
  }
  const edits = editsFor(root)
  if (!edits.some(edit => edit.id === 'spawn-hide')) problems.push('node_modules/.pnpm/@effect+platform-node-shared@*: not found; run pnpm install in the build copy first')
  for (const edit of edits) {
    const target = join(root, edit.file)
    if (!writes.has(target) && !existsSync(target)) {
      problems.push(`${edit.file}: missing (${edit.id})`)
      continue
    }
    const text = writes.get(target) ?? readFileSync(target, 'utf8')
    if (text.includes(mark(edit.id))) {
      report.push({ id: edit.id, file: edit.file, state: 'applied' })
      continue
    }
    const found = occurrences(text, edit.find)
    if (found !== 1) {
      problems.push(`${edit.file}: anchor of ${edit.id} found ${found} times, expected once; upstream changed, update adapters/patch.mjs`)
      continue
    }
    writes.set(target, text.replace(edit.find, () => edit.replace))
    report.push({ id: edit.id, file: edit.file, state: 'pending' })
  }
  return { problems, writes, report }
}

/** What the Windows copy still needs that no source edit can give: the ConPTY binding for win32-x64. */
export const warnings = root => {
  const store = join(root, 'node_modules/.pnpm')
  const binding = existsSync(store) && readdirSync(store).some(name => name.startsWith('@lydell+node-pty-win32-x64@'))
  return binding
    ? []
    : [
        '@lydell/node-pty-win32-x64 is not installed: terminals cannot open on Windows. Install it in the copy you ship ' +
          '(pnpm install --config.supportedArchitectures.os=current --config.supportedArchitectures.os=win32 ' +
          '--config.supportedArchitectures.cpu=current --config.supportedArchitectures.cpu=x64), or on the Windows machine.',
      ]
}

export const run = (root, { check = false } = {}) => {
  const { problems, writes, report } = plan(root)
  if (problems.length > 0) return { code: 1, problems, report, written: [] }
  const pending = report.some(entry => entry.state !== 'applied')
  if (check) return { code: pending ? 2 : 0, problems, report, written: [] }
  const written = []
  for (const [target, text] of [...writes].sort(([a], [b]) => a.localeCompare(b))) {
    const temporary = `${target}.${tag}.tmp`
    writeFileSync(temporary, text)
    renameSync(temporary, target)
    written.push(target)
  }
  return { code: 0, problems, report, written }
}

const main = argv => {
  const args = argv.filter(arg => !arg.startsWith('--'))
  const check = argv.includes('--check')
  if (args.length !== 1) {
    process.stderr.write('usage: node adapters/patch.mjs <root> [--check]\n')
    return 64
  }
  const root = resolve(args[0])
  if (!existsSync(join(root, 'packages/host/src/launch-priority.ts'))) {
    process.stderr.write(`${root}: not a notrecode checkout (no packages/host/src/launch-priority.ts)\n`)
    return 1
  }
  const result = run(root, { check })
  for (const entry of result.report) process.stdout.write(`${entry.state.padEnd(8)} ${entry.id.padEnd(16)} ${entry.file}\n`)
  for (const problem of result.problems) process.stderr.write(`error: ${problem}\n`)
  for (const warning of warnings(root)) process.stderr.write(`warning: ${warning}\n`)
  if (result.code === 1) process.stderr.write('nothing written\n')
  else if (!check) process.stdout.write(`${result.written.length} file(s) written\n`)
  return result.code
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2))
