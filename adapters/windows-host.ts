/**
 * notrecode-windows: the Windows answers to upstream's POSIX-only seams, copied into the build copy as
 * `packages/host/src/windows.ts` by `adapters/patch.mjs`. Not upstream code.
 *
 * - A process group is a process tree here: `taskkill /T` ends it, and the tree's root pid stands for the group.
 * - A shell line goes to the shell whose syntax it is written in: PowerShell 5.1 for an interactive terminal and for
 *   PowerShell syntax, `cmd.exe` for a plain or `&&` line run as a process (Node's own `shell: true`), and a POSIX `sh`
 *   only when one is configured (`NOTRECODE_POSIX_SHELL`) or on PATH. Never Git Bash as a requirement, never WSL (its
 *   `System32\bash.exe` is skipped). A POSIX line with no sh gets a refusal that names the reason, not a blind wrap.
 * - A program resolves through PATH and PATHEXT; an npm or pnpm `.cmd` shim runs its script with node, any other batch
 *   file through `cmd.exe` with every argument escaped (Node refuses to spawn a `.cmd` without a shell).
 * - The terminal's prompt check reads the shell and its children with one CIM query, as `ps` and `stty` do elsewhere.
 *
 * Erasable TypeScript only, no imports: Node 24 runs it as it is, and a Worker build that never calls it pays nothing.
 */

type Env = Readonly<Record<string, string | undefined>>

const current = (): NodeJS.Process | undefined => globalThis.process

const processEnv = (): Env => current()?.env ?? {}

/** A variable by its name in any case, as Windows reads it (`Path`, `PATH`). */
const envValue = (env: Env, name: string): string | undefined => {
  if (env[name] !== undefined) return env[name]
  const wanted = name.toUpperCase()
  for (const [key, value] of Object.entries(env)) if (key.toUpperCase() === wanted && value !== undefined) return value

  return undefined
}

const systemRoot = (env: Env) => envValue(env, 'SystemRoot') ?? envValue(env, 'windir') ?? 'C:\\Windows'

const baseName = (file: string) => (file.split(/[\\/]/u).pop() ?? file).toLowerCase()

const stem = (file: string) => baseName(file).replace(/\.(exe|cmd|bat|com)$/u, '')

const dirName = (file: string) => {
  const at = Math.max(file.lastIndexOf('\\'), file.lastIndexOf('/'))
  return at < 0 ? '.' : file.slice(0, at)
}

const joinPath = (folder: string, name: string) => (/[\\/]$/u.test(folder) ? `${folder}${name}` : `${folder}\\${name}`)

const hasPathPart = (file: string) => /[\\/]/u.test(file) || /^[A-Za-z]:/u.test(file)

/** Windows PowerShell 5.1, the one every Windows ships, at its fixed place. */
const windowsPowerShell = (env: Env = processEnv()) => `${systemRoot(env)}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`

const comspec = (env: Env = processEnv()) => envValue(env, 'ComSpec') ?? `${systemRoot(env)}\\System32\\cmd.exe`

/** The interactive shell: `NOTRECODE_WINDOWS_SHELL` (a `pwsh.exe`, a `cmd.exe`…) or Windows PowerShell 5.1. */
const interactiveShell = (env: Env = processEnv()) => envValue(env, 'NOTRECODE_WINDOWS_SHELL') || windowsPowerShell(env)

const isPowerShell = (file: string) => stem(file) === 'powershell' || stem(file) === 'pwsh'

/** The PowerShell a one-shot line runs in: the interactive one when it is a PowerShell, else 5.1. */
const scriptPowerShell = (env: Env) => (isPowerShell(interactiveShell(env)) ? interactiveShell(env) : windowsPowerShell(env))

/** What a terminal opened with no command runs; `shellWords` reads it back as the interactive shell itself. */
const loginLine = () => 'powershell.exe -NoLogo'

/** `-EncodedCommand`'s form: base64 of UTF-16LE, so no quoting of the line can go wrong on its way. */
const encodePowerShell = (script: string) => {
  let binary = ''
  for (let index = 0; index < script.length; index += 1) {
    const unit = script.charCodeAt(index)
    binary += String.fromCharCode(unit & 0xff, unit >> 8)
  }
  return btoa(binary)
}

const quotePowerShell = (text: string) => `'${text.replaceAll("'", "''")}'`

/** A folder as `cd` takes it in the interactive shell: `cd 'C:\x'` in PowerShell, `cd /d "C:\x"` in cmd. */
const quoteFolder = (folder: string, env: Env = processEnv()) =>
  stem(interactiveShell(env)) === 'cmd' ? `/d "${folder.replaceAll('"', '')}"` : quotePowerShell(folder)

/** Ends with the line's own outcome: a failed last command (a cmdlet, or a program's non-zero exit) is its exit code. */
const withExitCode = (script: string) =>
  `${script}\n$notrecodeOk = $?; $notrecodeCode = $LASTEXITCODE\nif (-not $notrecodeOk) { if ($notrecodeCode) { exit $notrecodeCode } else { exit 1 } }\nexit 0`

/** One argument as the MSVCRT parser reads it back (`CommandLineToArgvW`). */
const quoteArgument = (arg: string) => {
  if (arg !== '' && !/[\s"]/u.test(arg)) return arg
  let quoted = '"'
  let slashes = 0
  for (const char of arg) {
    if (char === '\\') {
      slashes += 1
      continue
    }
    if (char === '"') quoted += `${'\\'.repeat(slashes * 2 + 1)}"`
    else quoted += `${'\\'.repeat(slashes)}${char}`
    slashes = 0
  }
  return `${quoted}${'\\'.repeat(slashes * 2)}"`
}

const cmdMeta = /([()\][%!^"`<>&|;, *?])/gu

/** cross-spawn's escaping for a line `cmd.exe /d /s /c "…"` runs: quoted for the program, then every meta character. */
const escapeCmdArgument = (arg: string, twice: boolean) => {
  let escaped = arg.replace(/(?=(\\+?)?)\1"/gu, '$1$1\\"').replace(/(?=(\\+?)?)\1$/u, '$1$1')
  escaped = `"${escaped}"`.replace(cmdMeta, '^$1')
  return twice ? escaped.replace(cmdMeta, '^$1') : escaped
}

const cmdLine = (file: string, args: ReadonlyArray<string>) => {
  const twice = /node_modules[\\/]\.bin[\\/][^\\/]+\.cmd$/iu.test(file)
  return [file.replace(cmdMeta, '^$1'), ...args.map(arg => escapeCmdArgument(arg, twice))].join(' ')
}

export type ScriptKind = 'direct' | 'powershell' | 'cmd' | 'posix' | 'refused'

export interface ScriptPlan {
  readonly kind: ScriptKind
  readonly words: readonly [string, ReadonlyArray<string>]
  /** Why the line reads as POSIX shell, for `posix` and `refused`. */
  readonly reason?: string | undefined
}

/** Who runs a line: an interactive terminal (PowerShell by default) or a process (cmd.exe by default). */
export type ScriptTarget = 'interactive' | 'script'

/** Single-quoted text is literal in both sh and PowerShell: nothing in it decides the shell. */
const outsideSingleQuotes = (script: string) => script.replace(/'[^'\r\n]*'/gu, "''")

/** PowerShell's automatic variables, which read the same in a POSIX line: `$HOME` alone decides nothing. */
const neutralVariables = new Set(['home', 'pwd', 'true', 'false', 'null', 'args', 'input', 'host', 'profile', 'pshome', 'lastexitcode', 'error'])

const posixSigns: ReadonlyArray<readonly [string, RegExp]> = [
  ['command substitution `$(…)`', /\$\(/u],
  ['parameter expansion `${…}`', /\$\{/u],
  ['backtick command substitution', /`[^`\r\n]+`/u],
  ['`export`', /(^|[;&|]\s*)export\s+[A-Za-z_]/mu],
  ['a `NAME=value command` prefix', /(^|[;&|]\s*)[A-Za-z_][A-Za-z0-9_]*=[^\s=]*\s+[^\s=]/mu],
  ['`exec`, `source`, `eval`, `unset` or `alias`', /(^|[;&|(]\s*)(exec|source|eval|unset|alias)\s/mu],
  ['`.` (source)', /(^|[;&|]\s*)\.\s+\S/mu],
  ['`/dev/…`', /\/dev\/(null|stdin|stdout|stderr|tty)\b/u],
  ['a here-document', /<<-?\s*['"]?[A-Za-z_]/u],
  ['`[[ … ]]`', /\[\[\s/u],
  ['a `~/` path', /(^|[\s=])~\//mu],
  ['sh control words', /(^|;)\s*(then|do|fi|done|esac)\b/mu],
  ['a positional or special parameter', /\$[0-9#@!*]/u],
]

const powerShellSigns: ReadonlyArray<RegExp> = [
  /\$env:/iu,
  /\b(Get|Set|New|Remove|Start|Stop|Invoke|Test|Write|Out|Select|Where|ForEach|Import|Export|Add|Clear|Copy|Move|Rename|Join|Split|Resolve|Measure|Sort|Group|Format|ConvertTo|ConvertFrom|Wait|Push|Pop)-[A-Z][A-Za-z]+\b/u,
  /(^|[;{]\s*)\$[A-Za-z_]\w*\s*=(?!=)/mu,
  /@\(|@\{/u,
  /\[[A-Za-z][\w.]*\]::/u,
  /\|\s*[%?]\s*\{/u,
  /\s-(eq|ne|lt|gt|le|ge|like|notlike|match|notmatch|and|or|not)\s/iu,
]

/** A `$NAME` that is not one of PowerShell's own and not `$env:`: an sh variable. */
const posixVariable = (text: string) => {
  for (const match of text.matchAll(/\$([A-Za-z_][A-Za-z0-9_]*)(?![A-Za-z0-9_:])/gu)) {
    if (!neutralVariables.has((match[1] ?? '').toLowerCase())) return true
  }
  return false
}

/** Why `script` is written for a POSIX sh, or undefined when nothing in it says so. */
export const posixReason = (script: string): string | undefined => {
  const text = outsideSingleQuotes(script)
  for (const [reason, sign] of posixSigns) if (sign.test(text)) return reason

  return posixVariable(text) ? 'an sh variable (`$NAME`)' : undefined
}

export const looksPowerShell = (script: string) => {
  const text = outsideSingleQuotes(script)
  return powerShellSigns.some(sign => sign.test(text))
}

/** `&&`, `||`, `%VAR%` and a bare `--` (which PowerShell 5.1 eats before an npm `.ps1` shim sees it) are cmd's. */
const wantsCmd = (script: string) => {
  const text = outsideSingleQuotes(script)
  return /&&|\|\|/u.test(text) || /%[A-Za-z_][A-Za-z0-9_]*%/u.test(text) || /(^|\s)--(\s|$)/u.test(text)
}

const shellNames = new Set(['powershell', 'pwsh', 'cmd', 'nu'])

/** A bare shell, as a terminal's own command: `powershell.exe -NoLogo`, `pwsh`, `cmd.exe`, a full path with no spaces. */
const directShell = (script: string, env: Env): readonly [string, ReadonlyArray<string>] | undefined => {
  const words = script.trim().split(/\s+/u)
  const [first, ...rest] = words
  if (first === undefined || !shellNames.has(stem(first)) || rest.some(word => !/^[-/][A-Za-z]+$/u.test(word))) return undefined
  // The default line names the interactive shell, whichever the person configured.
  if (script.trim() === loginLine()) {
    const shell = interactiveShell(env)
    return [shell, isPowerShell(shell) ? ['-NoLogo'] : []]
  }
  return [stem(first) === 'powershell' && !hasPathPart(first) ? windowsPowerShell(env) : first, rest]
}

/** An sh to run a POSIX line with: `NOTRECODE_POSIX_SHELL`, else an `sh.exe` on PATH outside the Windows folder (WSL). */
const posixShell = (env: Env, exists: (file: string) => boolean): string | undefined => {
  const named = envValue(env, 'NOTRECODE_POSIX_SHELL')
  if (named) return exists(named) ? named : undefined
  const windows = systemRoot(env).toLowerCase()
  for (const folder of (envValue(env, 'PATH') ?? '').split(';')) {
    if (folder === '' || folder.toLowerCase().startsWith(windows)) continue
    const candidate = joinPath(folder, 'sh.exe')
    if (exists(candidate)) return candidate
  }
  return undefined
}

const fileExists = (file: string) => {
  try {
    return current()?.getBuiltinModule('node:fs').statSync(file, { throwIfNoEntry: false })?.isFile() === true
  } catch {
    return false
  }
}

const readText = (file: string) => {
  try {
    return current()?.getBuiltinModule('node:fs').readFileSync(file, 'utf8')
  } catch {
    return undefined
  }
}

const refusal = (reason: string, env: Env): ScriptPlan => {
  const message = `notrecode on Windows: this line is written for a POSIX shell (${reason}) and no sh is available. Rewrite it for PowerShell or cmd, or set NOTRECODE_POSIX_SHELL to an sh.exe.`
  return {
    kind: 'refused',
    reason,
    words: [windowsPowerShell(env), ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encodePowerShell(`[Console]::Error.WriteLine(${quotePowerShell(message)}); exit 127`)]],
  }
}

/** Which shell runs `script`, and the words that start it. Deterministic for a given line, environment and file set. */
export const scriptPlan = (
  script: string,
  target: ScriptTarget,
  world: { readonly env?: Env; readonly exists?: (file: string) => boolean } = {},
): ScriptPlan => {
  const env = world.env ?? processEnv()
  const exists = world.exists ?? fileExists
  if (target === 'interactive') {
    const direct = directShell(script, env)
    if (direct !== undefined) return { kind: 'direct', words: direct }
  }
  const powerShell = scriptPowerShell(env)
  const chains = /&&|\|\|/u.test(outsideSingleQuotes(script))
  const asPowerShell = (): ScriptPlan => ({
    kind: 'powershell',
    words: [powerShell, [...(target === 'interactive' ? ['-NoLogo'] : ['-NoLogo', '-NoProfile', '-NonInteractive', '-OutputFormat', 'Text']), '-EncodedCommand', encodePowerShell(withExitCode(script))]],
  })
  if (looksPowerShell(script)) {
    // Windows PowerShell 5.1 has no `&&` or `||`; pwsh 7 has both.
    if (chains && stem(powerShell) !== 'pwsh') return refusal('`&&` or `||` in a PowerShell line, which Windows PowerShell 5.1 cannot parse: join with `;` or `if ($?) { … }`', env)
    return asPowerShell()
  }
  const posix = posixReason(script)
  if (posix !== undefined) {
    const sh = posixShell(env, exists)
    return sh === undefined ? refusal(posix, env) : { kind: 'posix', reason: posix, words: [sh, ['-c', script]] }
  }
  if (wantsCmd(script) || target === 'script') return { kind: 'cmd', words: [comspec(env), ['/d', '/s', '/c', script]] }

  return asPowerShell()
}

/** `LaunchPriority.shellCommand` on Windows: a terminal's line, as the program and arguments that run it. */
const shellWords = (script: string): readonly [string, ReadonlyArray<string>] => scriptPlan(script, 'interactive').words

/**
 * The arguments node-pty hands ConPTY, which takes one command line: `cmd.exe /s /c "…"` verbatim (cmd strips the outer
 * quotes and reads the rest as typed), every other program's arguments quoted as `CommandLineToArgvW` reads them.
 */
const ptyArgs = (program: readonly [string, ReadonlyArray<string>]): string => {
  const [file, args] = program
  if (stem(file) === 'cmd' && args.length === 4 && args[0] === '/d' && args[1] === '/s' && args[2] === '/c') return `/d /s /c "${args[3]}"`

  return args.map(quoteArgument).join(' ')
}

export type Launch =
  | { readonly shell: false; readonly command: string; readonly args: ReadonlyArray<string> }
  /** A batch file with no script to run directly: the whole escaped line, for `shell: true` (`cmd.exe /d /s /c "…"`). */
  | { readonly shell: true; readonly command: string }

/** The script an npm (`"%dp0%\…"`) or pnpm (`"%~dp0\…"`) `.cmd` shim runs with node, relative to the shim's folder. */
export const shimScript = (text: string): string | undefined => {
  const found = /"%~?dp0%?\\?([^"%]+\.[cm]?js)"\s+%\*/iu.exec(text)
  return found?.[1]
}

/** Where `binary` is, as `CreateProcess` would run it, with PATHEXT's order. */
export const resolveProgram = (input: {
  readonly binary: string
  readonly searchPath: string | undefined
  readonly pathext: string | undefined
  readonly exists: (file: string) => boolean
}): string | undefined => {
  const extensions = (input.pathext ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(ext => ext !== '')
  const named = extensions.some(ext => input.binary.toLowerCase().endsWith(ext.toLowerCase()))
  const candidates = (base: string) => [...(named ? [base] : []), ...extensions.map(ext => `${base}${ext.toLowerCase()}`)]
  if (hasPathPart(input.binary)) return candidates(input.binary).find(input.exists)
  for (const folder of (input.searchPath ?? '').split(';')) {
    if (folder === '') continue
    const found = candidates(joinPath(folder, input.binary)).find(input.exists)
    if (found !== undefined) return found
  }
  return undefined
}

/** `LaunchPriority.launch` on Windows: the program to spawn, or undefined when nothing on PATH answers to `binary`. */
const resolveLaunch = (input: {
  readonly binary: string
  readonly args: ReadonlyArray<string>
  readonly searchPath: string | undefined
  readonly pathext: string | undefined
  readonly exists?: (file: string) => boolean
  readonly read?: (file: string) => string | undefined
  readonly node?: string
}): Launch | undefined => {
  const exists = input.exists ?? fileExists
  const read = input.read ?? readText
  const found = resolveProgram({ binary: input.binary, searchPath: input.searchPath, pathext: input.pathext, exists })
  if (found === undefined) return undefined
  if (!/\.(cmd|bat)$/iu.test(found)) return { shell: false, command: found, args: input.args }
  const script = shimScript(read(found) ?? '')
  if (script !== undefined) {
    const folder = dirName(found)
    const beside = joinPath(folder, 'node.exe')
    const node = exists(beside) ? beside : (input.node ?? current()?.execPath ?? 'node')
    return { shell: false, command: node, args: [joinPath(folder, script), ...input.args] }
  }
  return { shell: true, command: cmdLine(found, input.args) }
}

/** `taskkill` at its fixed place, so a PATH that lacks System32 still finds it. */
const taskkill = (args: ReadonlyArray<string>) =>
  current()
    ?.getBuiltinModule('node:child_process')
    .spawnSync(`${systemRoot(processEnv())}\\System32\\taskkill.exe`, [...args], { windowsHide: true, stdio: 'ignore' }).status ?? null

const alive = (pid: number) => {
  try {
    current()?.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** What `kill(-pid, signal)` does elsewhere, for the tree under `pid`: throws as `kill` does when it could not. */
const signalTree = (pid: number, signal: string) => {
  if (!alive(pid)) throw Object.assign(new Error(`kill ESRCH: no process ${pid}`), { code: 'ESRCH' })
  if (signal === 'SIGUSR2') throw new Error(`${signal} has no Windows equivalent`)
  const tree = ['/PID', String(pid), '/T']
  // A gentle stop first: a window closes, a console program refuses (it can only be ended forcefully), and then it is.
  const status = signal === 'SIGKILL' ? taskkill([...tree, '/F']) : taskkill(tree) === 0 ? 0 : taskkill([...tree, '/F'])
  if (status !== 0 && alive(pid)) throw new Error(`taskkill /T could not end process ${pid} (exit ${status})`)
}

/** What a terminal's shell is and runs: its own image name and its children's, `.exe` dropped. */
export interface ShellTree {
  readonly shell: string
  readonly children: ReadonlyArray<string>
}

/** One CIM read of the shell and its children, by PowerShell 5.1: `ps` and `stty` do it elsewhere. */
const treeProbeArgs = (pid: number) => [
  '-NoLogo',
  '-NoProfile',
  '-NonInteractive',
  '-EncodedCommand',
  encodePowerShell(
    [
      `$p = Get-CimInstance Win32_Process -Filter 'ProcessId=${Math.trunc(pid)}'`,
      'if (-not $p) { exit 1 }',
      "'shell ' + $p.Name",
      `Get-CimInstance Win32_Process -Filter 'ParentProcessId=${Math.trunc(pid)}' | ForEach-Object { 'child ' + $_.Name }`,
    ].join('\n'),
  ),
]

/** The console hosts ConPTY starts beside a shell: never a command of its own. */
const consoleHosts = new Set(['conhost', 'openconsole'])

export const parseTreeProbe = (output: string): ShellTree | undefined => {
  let shell: string | undefined
  const children: Array<string> = []
  for (const line of output.split(/\r?\n/u)) {
    const found = /^(shell|child) (.+)$/u.exec(line.trim())
    if (found === null) continue
    const name = stem(found[2] ?? '')
    if (found[1] === 'shell') shell = name
    else if (!consoleHosts.has(name) && !children.includes(name)) children.push(name)
  }
  return shell === undefined ? undefined : { shell, children }
}

/** The shells a terminal types into on Windows; `nu` only when it was just opened for the code, as elsewhere. */
const promptShells = new Set(['powershell', 'pwsh', 'cmd'])

/** A known shell running nothing of its own: it reads a command line. A cmdlet that runs long reads the same. */
const atPrompt = (tree: ShellTree, fresh: boolean) => (promptShells.has(tree.shell) || (fresh && tree.shell === 'nu')) && tree.children.length === 0

/** The person's home folder on Windows, where `HOME` is usually unset. Undefined elsewhere. */
const homeDir = (env: Env = processEnv()): string | undefined => {
  if (current()?.platform !== 'win32') return undefined
  const drive = envValue(env, 'HOMEDRIVE')
  const path = envValue(env, 'HOMEPATH')
  return envValue(env, 'USERPROFILE') ?? (drive !== undefined && path !== undefined ? `${drive}${path}` : undefined)
}

export const Windows = {
  envValue,
  windowsPowerShell,
  interactiveShell,
  comspec,
  loginLine,
  encodePowerShell,
  quotePowerShell,
  quoteFolder,
  quoteArgument,
  cmdLine,
  scriptPlan,
  shellWords,
  ptyArgs,
  resolveLaunch,
  signalTree,
  treeProbeArgs,
  parseTreeProbe,
  atPrompt,
  homeDir,
} as const
