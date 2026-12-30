// node --test adapters/test/   (Node 24 runs the .ts module as it is)
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Windows, posixReason, resolveProgram, shimScript } from '../windows-host.ts'

const env = { SystemRoot: 'C:\\Windows', ComSpec: 'C:\\Windows\\System32\\cmd.exe', Path: 'C:\\Windows\\System32;C:\\tools' }
const ps51 = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
const none = () => false
const decoded = words => {
  const at = words[1].indexOf('-EncodedCommand')
  const bytes = atob(words[1][at + 1])
  let text = ''
  for (let i = 0; i < bytes.length; i += 2) text += String.fromCharCode(bytes.charCodeAt(i) | (bytes.charCodeAt(i + 1) << 8))
  return text
}
const plan = (script, target, more = {}, exists = none) => Windows.scriptPlan(script, target, { env: { ...env, ...more }, exists })

describe('scriptPlan', () => {
  it('runs a plain process line in cmd.exe, as Node shell: true does', () => {
    assert.deepEqual(plan('pnpm dev', 'script'), { kind: 'cmd', words: ['C:\\Windows\\System32\\cmd.exe', ['/d', '/s', '/c', 'pnpm dev']] })
  })

  it('opens the interactive shell for the login line', () => {
    assert.deepEqual(plan(Windows.loginLine(), 'interactive').words, [ps51, ['-NoLogo']])
    assert.deepEqual(plan(Windows.loginLine(), 'interactive', { NOTRECODE_WINDOWS_SHELL: 'C:\\pwsh\\pwsh.exe' }).words, ['C:\\pwsh\\pwsh.exe', ['-NoLogo']])
    assert.deepEqual(plan(Windows.loginLine(), 'interactive', { NOTRECODE_WINDOWS_SHELL: 'C:\\Windows\\System32\\cmd.exe' }).words, ['C:\\Windows\\System32\\cmd.exe', []])
  })

  it('runs a plain terminal line in PowerShell 5.1 with its exit code kept', () => {
    const result = plan('node --version', 'interactive')
    assert.equal(result.kind, 'powershell')
    assert.equal(result.words[0], ps51)
    assert.match(decoded(result.words), /^node --version\n\$notrecodeOk = \$\?/u)
  })

  it('sends && and a bare -- to cmd.exe, which PowerShell 5.1 cannot carry', () => {
    assert.equal(plan('npm run build && npm test', 'interactive').kind, 'cmd')
    assert.equal(plan('npm run dev -- --port 3000', 'interactive').kind, 'cmd')
  })

  it('keeps PowerShell syntax in PowerShell, even for a process', () => {
    assert.equal(plan("$env:PORT = '3000'; npm start", 'script').kind, 'powershell')
    assert.equal(plan('Get-ChildItem | Select-Object -First 3', 'script').kind, 'powershell')
  })

  it('refuses && in a PowerShell line under 5.1, not under pwsh', () => {
    assert.equal(plan('Get-Item x && echo y', 'script').kind, 'refused')
    assert.equal(plan('Get-Item x && echo y', 'script', { NOTRECODE_WINDOWS_SHELL: 'C:\\pwsh\\pwsh.exe' }).kind, 'powershell')
  })

  it('never wraps a POSIX line in PowerShell: an sh when there is one, a refusal that says why otherwise', () => {
    const refused = plan('export FOO=1; ./run.sh', 'script')
    assert.equal(refused.kind, 'refused')
    assert.match(decoded(refused.words), /POSIX shell \(`export`\).*exit 127/su)
    const sh = 'C:\\Git\\usr\\bin\\sh.exe'
    assert.deepEqual(plan('export FOO=1; ./run.sh', 'script', { NOTRECODE_POSIX_SHELL: sh }, file => file === sh).words, [sh, ['-c', 'export FOO=1; ./run.sh']])
  })

  it('finds an sh.exe on PATH but never WSL under the Windows folder', () => {
    const wsl = 'C:\\Windows\\System32\\sh.exe'
    assert.equal(plan('cat x 2>/dev/null', 'script', {}, file => file === wsl).kind, 'refused')
    assert.equal(plan('cat x 2>/dev/null', 'script', {}, file => file === 'C:\\tools\\sh.exe').words[0], 'C:\\tools\\sh.exe')
  })

  it('reads the POSIX signs, and ignores what single quotes hold', () => {
    assert.equal(posixReason('FOO=bar node x.js'), 'a `NAME=value command` prefix')
    assert.equal(posixReason('echo $(date)'), 'command substitution `$(…)`')
    assert.equal(posixReason('ls ~/src'), 'a `~/` path')
    assert.equal(posixReason('echo $PATH'), 'an sh variable (`$NAME`)')
    assert.equal(posixReason('echo $HOME'), undefined)
    assert.equal(posixReason("echo 'a $(b) c'"), undefined)
    assert.equal(posixReason('docker ps'), undefined)
  })
})

describe('ptyArgs and quoting', () => {
  it('hands cmd.exe its /s /c line verbatim', () => {
    assert.equal(Windows.ptyArgs(['C:\\Windows\\System32\\cmd.exe', ['/d', '/s', '/c', 'echo "a b" && dir']]), '/d /s /c "echo "a b" && dir"')
  })

  it('quotes other arguments as CommandLineToArgvW reads them', () => {
    assert.equal(Windows.ptyArgs(['pwsh.exe', ['-NoLogo', 'a b', 'x"y', 'C:\\a b\\', '']]), '-NoLogo "a b" "x\\"y" "C:\\a b\\\\" ""')
  })

  it('escapes a batch file line for cmd.exe as cross-spawn does', () => {
    assert.equal(Windows.cmdLine('C:\\x\\tool.bat', ['a b', 'x&y']), 'C:\\x\\tool.bat ^"a^ b^" ^"x^&y^"')
  })

  it('quotes a folder for the interactive shell', () => {
    assert.equal(Windows.quoteFolder("C:\\it's", env), "'C:\\it''s'")
    assert.equal(Windows.quoteFolder('C:\\a b', { ...env, NOTRECODE_WINDOWS_SHELL: 'cmd.exe' }), '/d "C:\\a b"')
  })

  it('encodes for -EncodedCommand as UTF-16LE base64', () => {
    assert.equal(Windows.encodePowerShell('a'), 'YQA=')
  })
})

describe('resolveLaunch', () => {
  const npmShim = [
    '@ECHO off',
    'IF EXIST "%dp0%\\node.exe" (',
    '  SET "_prog=%dp0%\\node.exe"',
    ')',
    'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*',
  ].join('\r\n')
  const pnpmShim = '@IF EXIST "%~dp0\\node.exe" (\r\n  "%~dp0\\node.exe"  "%~dp0\\..\\pnpm\\bin\\pnpm.cjs" %*\r\n)'
  const files = {
    'C:\\tools\\codex.cmd': npmShim,
    'C:\\tools\\pnpm.cmd': pnpmShim,
    'C:\\tools\\claude.exe': '',
    'C:\\tools\\odd.bat': '@echo %*',
  }
  const world = { searchPath: 'C:\\tools', pathext: '.COM;.EXE;.BAT;.CMD', exists: file => file in files, read: file => files[file], node: 'C:\\node\\node.exe' }

  it('finds a program by PATHEXT', () => {
    assert.equal(resolveProgram({ binary: 'claude', searchPath: 'C:\\tools', pathext: undefined, exists: world.exists }), 'C:\\tools\\claude.exe')
    assert.deepEqual(Windows.resolveLaunch({ ...world, binary: 'claude', args: ['-p'] }), { shell: false, command: 'C:\\tools\\claude.exe', args: ['-p'] })
  })

  it('runs an npm or pnpm shim script with node, arguments untouched', () => {
    assert.equal(shimScript(npmShim), 'node_modules\\@openai\\codex\\bin\\codex.js')
    assert.deepEqual(Windows.resolveLaunch({ ...world, binary: 'codex', args: ['app-server', 'a "b"'] }), {
      shell: false,
      command: 'C:\\node\\node.exe',
      args: ['C:\\tools\\node_modules\\@openai\\codex\\bin\\codex.js', 'app-server', 'a "b"'],
    })
    assert.deepEqual(Windows.resolveLaunch({ ...world, binary: 'pnpm', args: [] }).args, ['C:\\tools\\..\\pnpm\\bin\\pnpm.cjs'])
  })

  it('runs any other batch file through cmd.exe with escaped arguments', () => {
    assert.deepEqual(Windows.resolveLaunch({ ...world, binary: 'odd', args: ['a&b'] }), { shell: true, command: 'C:\\tools\\odd.bat ^"a^&b^"' })
  })

  it('answers nothing for a program that is not there', () => {
    assert.equal(Windows.resolveLaunch({ ...world, binary: 'missing', args: [] }), undefined)
  })
})

describe('shell tree', () => {
  it('reads the probe, dropping console hosts', () => {
    const tree = Windows.parseTreeProbe('shell powershell.exe\r\nchild conhost.exe\r\nchild node.exe\r\n')
    assert.deepEqual(tree, { shell: 'powershell', children: ['node'] })
    assert.equal(Windows.atPrompt(tree, false), false)
    assert.equal(Windows.atPrompt({ shell: 'powershell', children: [] }, false), true)
    assert.equal(Windows.atPrompt({ shell: 'nu', children: [] }, false), false)
    assert.equal(Windows.atPrompt({ shell: 'nu', children: [] }, true), true)
    assert.equal(Windows.parseTreeProbe(''), undefined)
  })
})
