import { describe, expect, it } from 'vitest'
import { LARGE_AT_ONCE, createFileTurns } from '../file-turns.js'

const settled = async (): Promise<void> => { await new Promise<void>((resolve) => { setImmediate(resolve) }) }

describe('a large call that cannot wait', () => {
  it('takes a large turn past the bound and says how many are ahead of it', () => {
    const line = createFileTurns()
    for (let at = 0; at < LARGE_AT_ONCE; at += 1) line.tryEnter('fs.writeFile')
    expect(line.enterNow('fs.writeFile')?.ahead).toBe(LARGE_AT_ONCE)
    expect(line.enterNow('fs.writeFile')?.ahead).toBe(LARGE_AT_ONCE + 1)
  })

  it('keeps a later large call waiting until the turns past the bound are back', async () => {
    const line = createFileTurns({ largeAtOnce: 1 })
    const first = line.tryEnter('fs.writeFile') as () => void
    const extra = line.enterNow('fs.writeFile') as { leave: () => void }
    let read = false
    void line.enter('fs.readFile').then((leave) => { read = true; leave() })
    first()
    await settled()
    expect(read).toBe(false)
    extra.leave()
    await settled()
    expect(read).toBe(true)
    expect(line.idle()).toBe(true)
  })

  it('does not overtake a call of its line that is waiting, and is only for large calls', () => {
    const line = createFileTurns({ largeAtOnce: 1 })
    expect(line.enterNow('fs.stat')).toBeNull()
    line.tryEnter('fs.readFile')
    void line.enter('fs.readFile')
    expect(line.enterNow('fs.writeFile')).toBeNull()
    expect(line.enterNow('fs.dirWriteFile')).not.toBeNull()
  })
})
