import { describe, expect, it } from 'vitest'
import { STOP_WAIT_MS, createFatalExit } from '../fatal-exit.js'

function rig (): { end: ReturnType<typeof createFatalExit>, exits: number[], timers: Array<{ run: () => void, ms: number }> } {
  const exits: number[] = []
  const timers: Array<{ run: () => void, ms: number }> = []
  const end = createFatalExit({ exit: () => exits.push(exits.length), later: (run, ms) => { timers.push({ run, ms }) } })
  return { end, exits, timers }
}

describe('the exit at an error nothing caught', () => {
  it('exits at once when nothing is stopped first', () => {
    const { end, exits, timers } = rig()
    end()
    expect(exits).toHaveLength(1)
    expect(timers).toEqual([])
  })

  it('exits once what is stopped first has settled, and waits no longer than the bound for it', async () => {
    const { end, exits, timers } = rig()
    let settle: () => void = () => {}
    end(new Promise<void>((resolve) => { settle = resolve }))
    expect(exits).toHaveLength(0)
    expect(timers.map((timer) => timer.ms)).toEqual([STOP_WAIT_MS])
    settle()
    await Promise.resolve()
    expect(exits).toHaveLength(1)
    timers[0]?.run()
    expect(exits).toHaveLength(1)
  })

  it('exits when what is stopped first fails, and when it never settles', async () => {
    const failing = rig()
    failing.end(Promise.reject(new Error('could not stop')))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(failing.exits).toHaveLength(1)
    const stuck = rig()
    stuck.end(new Promise<void>(() => {}))
    expect(stuck.exits).toHaveLength(0)
    stuck.timers[0]?.run()
    expect(stuck.exits).toHaveLength(1)
  })

  it('goes once however many errors arrive', () => {
    const { end, exits, timers } = rig()
    end(new Promise<void>(() => {}))
    end()
    end(new Promise<void>(() => {}))
    expect(exits).toHaveLength(0)
    expect(timers).toHaveLength(1)
    timers[0]?.run()
    timers[0]?.run()
    expect(exits).toHaveLength(1)
  })
})
