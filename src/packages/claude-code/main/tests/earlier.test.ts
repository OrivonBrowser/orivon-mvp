import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dropEarlierConnection } from '../earlier.js'

const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })

describe('what is dropped of an earlier version\'s connection', () => {
  it('removes its sessions folder and record of calls at once, keeps the file of the choices for the page, and drops the row when the step runs', () => {
    const folder = mkdtempSync(join(tmpdir(), 'orivon-claude-earlier-'))
    folders.push(folder)
    mkdirSync(join(folder, 'claude-code', 'idle'), { recursive: true })
    writeFileSync(join(folder, 'model-calls.json'), '{}')
    writeFileSync(join(folder, 'claude-code-connection.json'), '{}')
    const retireRows = vi.fn()
    const step = dropEarlierConnection({ folder, retireRows, say: () => {} })
    expect([existsSync(join(folder, 'claude-code')), existsSync(join(folder, 'model-calls.json')), existsSync(join(folder, 'claude-code-connection.json'))]).toEqual([false, false, true])
    expect(retireRows).not.toHaveBeenCalled()
    step()
    expect(retireRows).toHaveBeenCalledWith(['builtin:model-c1a0de0c0de0'], 'https://claude-code.orivon.eth#claude-code')
  })

  it('goes on when the row cannot be dropped yet', () => {
    const say = vi.fn()
    expect(() => { dropEarlierConnection({ folder: undefined, retireRows: () => { throw new Error('no registry') }, say })() }).not.toThrow()
    expect(say).toHaveBeenCalledTimes(1)
  })
})
