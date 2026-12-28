// The folders programs worked in when the browser crashed are gone at the next start, and nothing else is.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sweepWorkFolders, workFolderIn } from '../work-folders.js'

const posix = process.platform !== 'win32'

describe('the folders an earlier run left', () => {
  let dir: string
  let root: string
  let logs: string[]
  const sweep = async (at = root): Promise<void> => { await sweepWorkFolders(at, (line) => { logs.push(line) }) }
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'orivon-work-')); root = join(dir, 'native-work'); logs = [] })
  afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

  it('are removed with what is in them, and a folder this run makes meanwhile stays', async () => {
    for (const file of ['a', 'b']) writeFileSync(join(workFolderIn(root), file), 'left')
    const sweeping = sweep()
    const mine = workFolderIn(root)
    await sweeping
    expect(readdirSync(root).map((name) => join(root, name))).toEqual([mine])
    expect(logs).toEqual([])
  })

  it('are the only thing removed', async () => {
    mkdirSync(join(root, 'run-notes-of-mine'), { recursive: true })
    mkdirSync(join(root, 'other'))
    writeFileSync(join(root, 'run-abcdef'), 'a file')
    await sweep()
    expect(readdirSync(root).sort()).toEqual(['other', 'run-abcdef', 'run-notes-of-mine'])
  })

  it.skipIf(!posix)('are never reached through a link, nor is anything a link in one of them leads to', async () => {
    const mine = join(dir, 'mine')
    mkdirSync(mine)
    writeFileSync(join(mine, 'kept'), 'kept')
    const left = workFolderIn(root)
    symlinkSync(mine, join(left, 'link'))
    symlinkSync(mine, join(root, 'run-linked'.slice(0, 10)))
    await sweep()
    expect(existsSync(left)).toBe(false)
    expect(readFileSync(join(mine, 'kept'), 'utf8')).toBe('kept')
    // The folder of folders is a link itself: what it leads to is left as it is.
    const elsewhere = join(dir, 'elsewhere')
    const theirs = workFolderIn(elsewhere)
    symlinkSync(elsewhere, join(dir, 'linked'))
    await sweep(join(dir, 'linked'))
    expect(existsSync(theirs)).toBe(true)
  })

  it.skipIf(!posix || process.getuid?.() === 0)('are left for the next start when they cannot be removed, and the others still go', async () => {
    const stuck = workFolderIn(root)
    mkdirSync(join(stuck, 'inner'))
    writeFileSync(join(stuck, 'inner', 'file'), '')
    chmodSync(join(stuck, 'inner'), 0o500)
    const other = workFolderIn(root)
    await sweep()
    expect([existsSync(stuck), existsSync(other)]).toEqual([true, false])
    expect(logs).toEqual([expect.stringMatching(/^\[native\] a folder an earlier run left was not removed: E[A-Z]+$/)])
    chmodSync(join(stuck, 'inner'), 0o700)
  })

  it('say nothing when no program ever ran', async () => {
    await sweep()
    expect([existsSync(root), logs]).toEqual([false, []])
  })
})
