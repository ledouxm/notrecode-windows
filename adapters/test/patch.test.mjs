// node --test adapters/test/   Reads the upstream snapshot (NOTRECODE_UPSTREAM, default ../upstream) and patches a temp copy.
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { after, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { editsFor, run } from '../patch.mjs'

const upstream = process.env.NOTRECODE_UPSTREAM ?? resolve(dirname(fileURLToPath(import.meta.url)), '../../upstream')
const effectFile = 'node_modules/.pnpm/@effect+platform-node-shared@4.2.1_effect@4.2.1/node_modules/@effect/platform-node-shared/dist/internal/nodeChildProcessSpawner.js'
const made = []
after(() => made.forEach(dir => rmSync(dir, { recursive: true, force: true })))

/** A tree with only the files the edits touch, copied from the snapshot. */
const copyTree = () => {
  const root = mkdtempSync(join(tmpdir(), 'notrecode-windows-patch-'))
  made.push(root)
  mkdirSync(dirname(join(root, effectFile)), { recursive: true })
  cpSync(join(upstream, effectFile), join(root, effectFile))
  for (const file of new Set(editsFor(root).map(edit => edit.file))) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    cpSync(join(upstream, file), join(root, file))
  }
  return root
}

describe('patch.mjs', () => {
  it('applies every edit once, then finds them all applied', () => {
    const root = copyTree()
    assert.equal(run(root, { check: true }).code, 2)
    const first = run(root)
    assert.deepEqual(first.problems, [])
    assert.equal(first.code, 0)
    assert.ok(first.report.every(entry => entry.state !== 'applied'))
    for (const edit of editsFor(root)) assert.ok(readFileSync(join(root, edit.file), 'utf8').includes(`[notrecode-windows:${edit.id}]`), edit.id)
    assert.ok(readFileSync(join(root, 'packages/host/src/windows.ts'), 'utf8').includes('export const Windows'))
    const again = run(root)
    assert.equal(again.written.length, 0)
    assert.ok(again.report.every(entry => entry.state === 'applied'))
    assert.equal(run(root, { check: true }).code, 0)
  })

  it('writes nothing when one anchor is gone', () => {
    const root = copyTree()
    const target = join(root, 'plugins/processes/src/supervisor/pty.ts')
    writeFileSync(target, readFileSync(target, 'utf8').replace("pty.kill('SIGHUP')", "pty.kill('SIGTERM')"))
    const before = readFileSync(join(root, 'packages/host/src/node.ts'), 'utf8')
    const result = run(root)
    assert.equal(result.code, 1)
    assert.match(result.problems.join('\n'), /pty-hangup found 0 times/u)
    assert.equal(readFileSync(join(root, 'packages/host/src/node.ts'), 'utf8'), before)
  })

  it('refuses to replace a windows.ts that is not its own', () => {
    const root = copyTree()
    writeFileSync(join(root, 'packages/host/src/windows.ts'), 'export const Windows = {}\n')
    assert.equal(run(root).code, 1)
  })
})
