// A launch whose dead end cannot listen still names its port in `--proxy-server`, and nothing can move a switch after ready: the report says so.

import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../dead-end.js', () => ({ startDeadEnd: vi.fn(async () => { throw new Error('listen EADDRINUSE: address already in use 127.0.0.1:41234') }) }))

import { forgetLaunchDeadEnd, setLaunchDeadEnd } from '../launch-dead-end.js'

afterEach(() => {
  forgetLaunchDeadEnd()
  vi.restoreAllMocks()
})

describe('a dead end of the launch that could not listen', () => {
  it('is said once, without the port or the address, and the switch is still set', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const set = new Map<string, string>()
    expect(setLaunchDeadEnd({ hasSwitch: () => false, appendSwitch: (name, value) => { set.set(name, value ?? '') } }, 'linux')).toBe(true)
    await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
    expect(set.get('proxy-server')).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    expect(error).toHaveBeenCalledTimes(1)
    const line = String(error.mock.calls[0]?.[0])
    expect(line).toContain('[route]')
    expect(line).toContain('could not listen')
    expect(JSON.stringify(error.mock.calls)).not.toMatch(/41234|EADDRINUSE|127\.0\.0\.1/)
  })
})
