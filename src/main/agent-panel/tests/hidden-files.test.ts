import { describe, expect, it } from 'vitest'
import { exportFiles } from '../folder-export-channel.js'
import type { FolderExportDeps } from '../folder-export-channel.js'
import { checkPath, hiddenFiles } from '../folder-rules.js'
import { CANCEL, hiddenQuestionSpec, SAVE_THEM } from '../hidden-question.js'

const files = (...paths: string[]) => paths.map((path) => ({ path, text: 'x' }))

/** A save that records, in order, what it asked of the person. */
function setup (agree: boolean): { deps: FolderExportDeps, asked: string[], listed: string[][] } {
  const asked: string[] = []
  const listed: string[][] = []
  return {
    asked,
    listed,
    deps: {
      confirmHidden: async (paths) => { asked.push('question'); listed.push([...paths]); return agree },
      pick: async () => { asked.push('picker'); return undefined },
      blocked: () => null,
      fs: { kindOf: async () => null, realpath: async (path) => path, makeDirectory: async () => undefined, writeNew: async () => undefined, removeFile: async () => undefined, removeDirectory: async () => undefined },
      tally: () => undefined
    }
  }
}

describe('the files with a hidden name in a save', () => {
  it('are the ones with a part that starts with a dot, .well-known aside', () => {
    expect(hiddenFiles(['index.html', '.env', '.vscode/tasks.json', '.git/hooks/pre-commit', 'a/.hidden', '.well-known/security.txt', 'a.b/c.d', '.well-known/.secret']))
      .toEqual(['.env', '.vscode/tasks.json', '.git/hooks/pre-commit', 'a/.hidden', '.well-known/.secret'])
  })

  it('are listed to the person before the folder picker opens', async () => {
    const run = setup(true)
    await exportFiles({ files: files('index.html', '.env', '.git/hooks/pre-commit'), pressed: true }, run.deps)
    expect(run.asked).toEqual(['question', 'picker'])
    expect(run.listed).toEqual([['.env', '.git/hooks/pre-commit']])
  })

  it('a person who says no is shown no picker, and the save is cancelled', async () => {
    const run = setup(false)
    expect(await exportFiles({ files: files('.env'), pressed: true }, run.deps)).toEqual({ outcome: 'cancelled' })
    expect(run.asked).toEqual(['question'])
  })

  it('a save with none asks nothing but the folder', async () => {
    const run = setup(true)
    await exportFiles({ files: files('index.html', '.well-known/security.txt'), pressed: true }, run.deps)
    expect(run.asked).toEqual(['picker'])
  })

  it('are all named up to ten, and counted past that', () => {
    const names = Array.from({ length: 13 }, (_each, index) => `.f${String(index)}`)
    const spec = hiddenQuestionSpec(names)
    expect(spec.detail?.split('\n')).toEqual([...names.slice(0, 10), 'and 3 more'])
    expect(hiddenQuestionSpec(names.slice(0, 10)).detail?.split('\n')).toEqual(names.slice(0, 10))
    expect(spec.buttons[CANCEL]).toBe('Cancel')
    expect(spec.cancelId).toBe(CANCEL)
    expect(spec.guarded).toEqual([SAVE_THEM])
  })
})

describe('a name Windows would read as another file', () => {
  it('is refused, since it may stand for a hidden one that the question would not list', () => {
    for (const path of ['GIT~1/hooks/pre-commit', 'vscode~1/tasks.json', 'a/ENV~1', 'GI1A2B~1', 'PROGRA~1.TXT']) expect(checkPath(path).ok, path).toBe(false)
  })

  it('leaves ordinary names with a tilde alone', () => {
    for (const path of ['notes~.txt', 'a~b.txt', 'screenshot~1.png', 'draft~1.markdown', '~cache/x', 'v1.2~rc/x.txt']) expect(checkPath(path).ok, path).toBe(true)
  })
})
