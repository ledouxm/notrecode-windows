// node --test checks/codex.test.mjs
import assert from 'node:assert/strict'
import { linkSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { after, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { MARKER, PATCHES, fragments, patchText, planFile, run, sha256, unpatchText } from './codex.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const snapshot = resolve(here, '..', 'upstream')
const scratch = join(here, '.tmp', `codex-test-${process.pid}`)
after(() => rmSync(scratch, { recursive: true, force: true }))

let counter = 0
const freshDir = () => {
  const dir = join(scratch, String(counter++))
  mkdirSync(dir, { recursive: true })
  return dir
}
const original = path => readFileSync(join(snapshot, path), 'utf8')
/** Un arbre minimal : les fichiers visés, copiés (ou liés) depuis le snapshot, modifiables par `edit`. */
const makeTree = ({ link = false, edit = (_path, text) => text } = {}) => {
  const tree = freshDir()
  for (const { path } of PATCHES) {
    const target = join(tree, path)
    mkdirSync(dirname(target), { recursive: true })
    if (link) linkSync(join(snapshot, path), target)
    else writeFileSync(target, edit(path, original(path)))
  }
  return tree
}
const quiet = () => {
  const lines = []
  return { lines, log: line => lines.push(line) }
}
const snapshotHashes = () => PATCHES.map(({ path }) => sha256(original(path)))

describe('fragments injectés', () => {
  const windowsCandidates = new Function(`${stripTypeScriptTypes(fragments.candidates)}\nreturn windowsCandidates`)()
  const redacted = { isRedacted: value => typeof value === 'object' && value !== null && 'secret' in value, value: value => value.secret }
  const windowsPathOf = new Function('Redacted', `${stripTypeScriptTypes(fragments.pathOf)}\nreturn windowsPathOf`)(redacted)

  it('un nom nu cherche .com puis .exe dans PATH, guillemets et vides ignorés', () => {
    const found = windowsCandidates('codex', 'C:\\A;"C:\\Program Files\\B\\";; ')
    assert.deepEqual(found.native, ['C:\\A\\codex.com', 'C:\\A\\codex.exe', 'C:\\Program Files\\B\\codex.com', 'C:\\Program Files\\B\\codex.exe'])
    assert.deepEqual(found.shims.slice(0, 3), ['C:\\A\\codex.cmd', 'C:\\A\\codex.bat', 'C:\\A\\codex.ps1'])
  })
  it('un chemin explicite vers un .exe est pris tel quel, sans PATH', () => {
    assert.deepEqual(windowsCandidates('C:/Tools/codex.exe', 'C:\\A'), { native: ['C:/Tools/codex.exe'], shims: [] })
    assert.deepEqual(windowsCandidates('CODEX.EXE', 'C:\\A'), { native: ['C:\\A\\CODEX.EXE'], shims: [] })
    assert.deepEqual(windowsCandidates('.\\codex', '').native, ['.\\codex.com', '.\\codex.exe'])
  })
  it('un .cmd explicite n’est jamais natif', () => {
    assert.deepEqual(windowsCandidates('codex.cmd', 'C:\\A'), { native: [], shims: ['C:\\A\\codex.cmd'] })
  })
  it('PATH vide : rien, le répertoire courant n’est pas cherché', () => {
    assert.deepEqual(windowsCandidates('codex', ''), { native: [], shims: [] })
  })
  it('la racine d’un lecteur garde son séparateur', () => {
    assert.deepEqual(windowsCandidates('codex', 'C:\\').native, ['C:\\codex.com', 'C:\\codex.exe'])
  })
  it('PATH lu sans casse, premier défini en ordre trié comme Node', () => {
    assert.equal(windowsPathOf({ Path: 'a', PATH: 'b' }), 'b')
    assert.equal(windowsPathOf({ Path: 'a', PATH: undefined }), 'a')
    assert.equal(windowsPathOf({ path: 'x' }), 'x')
    assert.equal(windowsPathOf({ PATH: { secret: 'r' } }), 'r')
    assert.equal(windowsPathOf({ HOME: 'h' }), undefined)
    assert.equal(windowsPathOf(undefined), undefined)
  })
})

describe('patch des sources', () => {
  for (const patch of PATCHES) {
    it(`${patch.path} : applicable, idempotent, réversible, TypeScript lisible`, () => {
      const text = original(patch.path)
      assert.equal(text.includes(MARKER), false, 'le snapshot upstream ne doit pas être patché')
      const plan = planFile(text, patch.edits)
      assert.equal(plan.status, 'needed')
      assert.equal(planFile(plan.text, patch.edits).status, 'already')
      assert.equal(unpatchText(plan.text, patch.edits), text)
      assert.equal(patchText(text, patch.edits), plan.text)
      assert.doesNotThrow(() => stripTypeScriptTypes(plan.text))
    })
  }
  it('une ancre modifiée est une dérive, jamais un patch partiel', () => {
    const [patch] = PATCHES
    const changed = original(patch.path).replace(patch.edits[2].anchor, '  // reworded\n')
    assert.equal(planFile(changed, patch.edits).status, 'drift')
  })
  it('CRLF est une dérive', () => {
    const [patch] = PATCHES
    assert.equal(planFile(original(patch.path).replace(/\n/g, '\r\n'), patch.edits).status, 'drift')
  })
  it('un patch d’une autre version est une dérive', () => {
    const [patch] = PATCHES
    const patched = planFile(original(patch.path), patch.edits).text
    assert.equal(planFile(patched.replace('windowsPathOf(input.options.env)', 'windowsPathOf(undefined)'), patch.edits).status, 'drift')
  })
})

describe('commande', () => {
  it('vérification seule sur le snapshot : code 0, rien écrit', () => {
    const before = snapshotHashes()
    const out = quiet()
    assert.equal(run([snapshot], { snapshot, outDir: join(freshDir(), 'out'), log: out.log }), 0)
    assert.deepEqual(snapshotHashes(), before)
    assert.ok(out.lines.some(line => line.startsWith('needed')))
  })
  it('--apply refuse le snapshot, même par un lien symbolique', () => {
    const before = snapshotHashes()
    const alias = join(freshDir(), 'alias')
    symlinkSync(snapshot, alias)
    assert.equal(run([snapshot, '--apply'], { snapshot, log: quiet().log }), 2)
    assert.equal(run([alias, '--apply'], { snapshot, log: quiet().log }), 2)
    assert.deepEqual(snapshotHashes(), before)
  })
  it('--apply sur un arbre lié physiquement au snapshot ne touche pas le snapshot', () => {
    const before = snapshotHashes()
    const tree = makeTree({ link: true })
    assert.equal(run([tree, '--apply'], { snapshot, log: quiet().log }), 0)
    assert.deepEqual(snapshotHashes(), before)
    for (const { path } of PATCHES) assert.ok(readFileSync(join(tree, path), 'utf8').includes(MARKER))
    const again = quiet()
    assert.equal(run([tree, '--apply'], { snapshot, log: again.log }), 0)
    assert.ok(again.lines.filter(line => line.startsWith('already')).length === PATCHES.length)
  })
  it('--write produit un overlay et un manifeste déterministes', () => {
    const outDir = join(freshDir(), 'out')
    assert.equal(run([snapshot, '--write'], { snapshot, outDir, log: quiet().log }), 0)
    const first = readFileSync(join(outDir, 'manifest.json'), 'utf8')
    assert.equal(run([snapshot, '--write'], { snapshot, outDir, log: quiet().log }), 0)
    assert.equal(readFileSync(join(outDir, 'manifest.json'), 'utf8'), first)
    const manifest = JSON.parse(first)
    for (const entry of manifest.files) {
      assert.equal(entry.before, sha256(original(entry.path)))
      assert.equal(entry.after, sha256(readFileSync(join(outDir, entry.path), 'utf8')))
    }
  })
  it('une dérive dans un fichier n’écrit aucun fichier', () => {
    const tree = makeTree({ edit: (path, text) => (path.endsWith('which.ts') ? text.replace('deps.path.join(directory, command)', 'deps.path.join(command)') : text) })
    const before = PATCHES.map(({ path }) => readFileSync(join(tree, path), 'utf8'))
    assert.equal(run([tree, '--apply'], { snapshot, log: quiet().log }), 2)
    assert.deepEqual(
      PATCHES.map(({ path }) => readFileSync(join(tree, path), 'utf8')),
      before,
    )
  })
  it('un fichier visé en lien symbolique est refusé', () => {
    const tree = makeTree()
    const [patch] = PATCHES
    rmSync(join(tree, patch.path))
    symlinkSync(join(snapshot, patch.path), join(tree, patch.path))
    assert.equal(run([tree, '--apply'], { snapshot, log: quiet().log }), 2)
  })
  it('arguments invalides : code 1', () => {
    assert.equal(run([], { log: quiet().log }), 1)
    assert.equal(run([snapshot, '--force'], { log: quiet().log }), 1)
  })
})
