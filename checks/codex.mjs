// Patch Windows natif (x64) pour l'exécutable Codex : détection et lancement de codex.exe sans shell.
// Usage : node checks/codex.mjs <arbre> [--write] [--apply]
import { createHash } from 'node:crypto'
import { chmodSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const fragmentsDir = join(here, 'codex-win32')

export const MARKER = 'notrecode-windows:codex-win32 v1'
const begin = `// ${MARKER} — begin (checks/codex.mjs, not upstream code)\n`
const end = `// ${MARKER} — end\n`

const fragment = name => {
  const text = readFileSync(join(fragmentsDir, name), 'utf8').replace(/\r\n/g, '\n')
  return text.endsWith('\n') ? text : `${text}\n`
}
const indent = (text, spaces) =>
  text
    .split('\n')
    .map(line => (line === '' ? line : `${' '.repeat(spaces)}${line}`))
    .join('\n')
const block = (...parts) => `${begin}${parts.join('\n')}${end}`

export const fragments = {
  candidates: fragment('windows-candidates.ts.in'),
  pathOf: fragment('windows-path-of.ts.in'),
  launchBranch: fragment('launch-branch.ts.in'),
  whichBranch: fragment('which-branch.ts.in'),
}

/** Chaque fichier : des remplacements exacts, appliqués dans l'ordre ; chaque ancre doit apparaître une seule fois. */
export const PATCHES = [
  {
    path: 'packages/host/src/launch-priority.ts',
    edits: [
      {
        anchor: "import { Effect, FileSystem, Path, Redacted, Schema } from 'effect'\n",
        replacement: `import { Effect, FileSystem, Option, Path, Redacted, Schema } from 'effect' // ${MARKER}\n`,
      },
      {
        anchor: "import { Host } from './host.ts'\n",
        replacement: `import { Host } from './host.ts'\n\n${block(fragments.candidates, fragments.pathOf)}`,
      },
      {
        anchor: '  // `finds` reads a PATH the way macOS and Linux write it; elsewhere the spawn itself says what is missing.\n',
        replacement: `${indent(block(fragments.launchBranch), 2)}  // \`finds\` reads a PATH the way macOS and Linux write it; elsewhere the spawn itself says what is missing.\n`,
      },
    ],
  },
  {
    path: 'packages/runtime-contracts/src/which.ts',
    edits: [
      {
        anchor: "import { Config, Effect, FileSystem, Option, Path, PlatformError } from 'effect'\n",
        replacement: `import { Config, Effect, FileSystem, Option, Path, PlatformError } from 'effect'\n\n${block(fragments.candidates)}`,
      },
      {
        anchor: '    const candidates = directories.map(directory => deps.path.join(directory, command))\n',
        replacement: `${indent(block(fragments.whichBranch), 4)}    const candidates = directories.map(directory => deps.path.join(directory, command))\n`,
      },
    ],
  },
]

const count = (text, needle) => text.split(needle).length - 1
export const sha256 = text => createHash('sha256').update(text).digest('hex')

/** Le texte patché, ou null si une ancre manque ou se répète. */
export const patchText = (text, edits) => {
  let out = text
  for (const { anchor, replacement } of edits) {
    if (count(out, anchor) !== 1) return null
    out = out.replace(anchor, () => replacement)
  }
  return out
}

/** Le texte d'origine d'un fichier patché, ou null si le patch présent n'est pas exactement celui-ci. */
export const unpatchText = (text, edits) => {
  let out = text
  for (const { anchor, replacement } of [...edits].reverse()) {
    if (count(out, replacement) !== 1) return null
    out = out.replace(replacement, () => anchor)
  }
  return out
}

/**
 * L'état d'un fichier : `needed` (patch applicable, `text` = résultat), `already` (déjà patché par cette version),
 * `drift` (le fichier a changé : rien n'est écrit, le patch est à revoir).
 */
export const planFile = (text, edits) => {
  if (text.includes('\r\n')) return { status: 'drift', reason: 'fins de ligne CRLF : construire depuis un arbre LF (Linux)' }
  if (text.includes(MARKER)) {
    const original = unpatchText(text, edits)
    if (original !== null && !original.includes(MARKER) && patchText(original, edits) === text) return { status: 'already', text }
    return { status: 'drift', reason: 'marqueur présent mais patch différent de cette version' }
  }
  const patched = patchText(text, edits)
  if (patched === null) {
    const counts = edits.map(({ anchor }) => count(text, anchor)).join(',')
    return { status: 'drift', reason: `ancres introuvables ou multiples (occurrences : ${counts}) : upstream a changé` }
  }
  return { status: 'needed', text: patched }
}

const writeAtomic = (file, text, mode) => {
  // Écrire puis renommer : un lien physique vers le snapshot upstream (cp -al, reflink) n'est jamais modifié.
  const temporary = `${file}.codex-win32.tmp`
  writeFileSync(temporary, text, { flag: 'wx' })
  if (mode !== undefined) chmodSync(temporary, mode & 0o777)
  renameSync(temporary, file)
}

const usage = 'usage : node checks/codex.mjs <arbre> [--write] [--apply]'

export const run = (argv, options = {}) => {
  const log = options.log ?? console.log
  const snapshot = options.snapshot ?? resolve(here, '..', 'upstream')
  const outDir = options.outDir ?? join(here, 'out', 'codex-win32')
  const flags = new Set(argv.filter(arg => arg.startsWith('--')))
  const positional = argv.filter(arg => !arg.startsWith('--'))
  const unknown = [...flags].filter(flag => flag !== '--write' && flag !== '--apply')
  if (positional.length !== 1 || unknown.length > 0) {
    log(usage)
    return 1
  }
  const tree = resolve(positional[0])
  let treeReal
  try {
    treeReal = realpathSync(tree)
  } catch {
    log(`refusé : ${tree} n'existe pas`)
    return 2
  }
  const apply = flags.has('--apply')
  const write = flags.has('--write')
  if (apply) {
    let snapshotReal
    try {
      snapshotReal = realpathSync(snapshot)
    } catch {
      snapshotReal = undefined
    }
    if (snapshotReal !== undefined && snapshotReal === treeReal) {
      log(`refusé : --apply ne modifie jamais le snapshot ${snapshot} ; copier l'arbre de build puis l'y appliquer, ou utiliser --write`)
      return 2
    }
  }

  const plans = []
  for (const patch of PATCHES) {
    const file = join(treeReal, patch.path)
    let info
    try {
      info = lstatSync(file)
    } catch {
      plans.push({ patch, file, status: 'drift', reason: 'fichier absent' })
      continue
    }
    if (!info.isFile()) {
      plans.push({ patch, file, status: 'drift', reason: 'pas un fichier ordinaire (lien symbolique ?)' })
      continue
    }
    const before = readFileSync(file, 'utf8')
    plans.push({ patch, file, mode: info.mode, before, ...planFile(before, patch.edits) })
  }

  for (const plan of plans) log(`${plan.status.padEnd(8)} ${plan.patch.path}${plan.reason === undefined ? '' : ` — ${plan.reason}`}`)
  if (plans.some(plan => plan.status === 'drift')) {
    log('aucun fichier écrit : un fichier a dérivé, le patch doit être revu avant tout build Windows')
    return 2
  }

  if (write) {
    const manifest = {
      patch: MARKER,
      files: plans.map(plan => ({ path: plan.patch.path, status: plan.status, before: sha256(plan.status === 'already' ? unpatchText(plan.before, plan.patch.edits) : plan.before), after: sha256(plan.text) })),
    }
    for (const plan of plans) {
      const target = join(outDir, plan.patch.path)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, plan.text)
    }
    mkdirSync(outDir, { recursive: true })
    writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
    log(`overlay écrit : ${outDir}`)
  }
  if (apply) {
    for (const plan of plans) if (plan.status === 'needed') writeAtomic(plan.file, plan.text, plan.mode)
    // Relire : le résultat doit être reconnu comme déjà patché.
    for (const plan of plans) {
      const after = planFile(readFileSync(plan.file, 'utf8'), plan.patch.edits)
      if (after.status !== 'already') {
        log(`échec de vérification après écriture : ${plan.patch.path}`)
        return 2
      }
    }
    log(`appliqué dans ${treeReal}`)
  }
  if (!write && !apply) log(plans.every(plan => plan.status === 'already') ? 'rien à faire' : 'vérification seule : --write (overlay) ou --apply (arbre de build) pour écrire')
  return 0
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = run(process.argv.slice(2))
