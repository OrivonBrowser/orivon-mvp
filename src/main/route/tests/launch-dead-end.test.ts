import { afterEach, describe, expect, it, vi } from 'vitest'
import { connect } from 'node:net'
import { forgetLaunchDeadEnd, launchedDeadEnd, releaseAppRequests, setLaunchDeadEnd } from '../launch-dead-end.js'

afterEach(async () => {
  const launched = launchedDeadEnd()
  forgetLaunchDeadEnd()
  await (await launched?.catch(() => undefined))?.close()
  vi.restoreAllMocks()
})

function commandLine (present: readonly string[] = []) {
  const set = new Map<string, string>()
  return { set, hasSwitch: (name: string) => present.includes(name) || set.has(name), appendSwitch: (name: string, value?: string) => { set.set(name, value ?? '') } }
}

describe('the dead end a start points Chromium at', () => {
  it('sets the proxy to a listener on this computer, and takes the loopback bypass away, on the system it was measured on', async () => {
    const line = commandLine()
    expect(setLaunchDeadEnd(line, 'linux')).toBe(true)
    const rule = line.set.get('proxy-server') ?? ''
    expect(rule).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    expect(line.set.get('proxy-bypass-list')).toBe('<-loopback>')
    const end = await launchedDeadEnd()
    expect(`http://127.0.0.1:${String(end?.port)}`).toBe(rule)
    await new Promise<void>((resolve, reject) => {
      const socket = connect(end?.port ?? 0, '127.0.0.1')
      socket.on('close', () => { resolve() })
      socket.on('error', reject)
    })
  })

  it('is not set on a system it was not measured on, and is set once', () => {
    for (const platform of ['win32', 'darwin']) {
      const line = commandLine()
      expect(setLaunchDeadEnd(line, platform)).toBe(false)
      expect(line.set.size).toBe(0)
    }
    expect(launchedDeadEnd()).toBeUndefined()
    expect(setLaunchDeadEnd(commandLine(), 'linux')).toBe(true)
    expect(setLaunchDeadEnd(commandLine(), 'linux')).toBe(false)
  })

  it.each(['proxy-server', 'no-proxy-server', 'proxy-pac-url', 'proxy-auto-detect', 'proxy-bypass-list'])('leaves a start that names its own proxy (%s) as it is', (name) => {
    const line = commandLine([name])
    expect(setLaunchDeadEnd(line, 'linux')).toBe(false)
    expect(line.set.size).toBe(0)
    expect(launchedDeadEnd()).toBeUndefined()
  })
})

describe('setting the requests made with no session off it', () => {
  it('is done once when the first set works', async () => {
    const set = vi.fn(async () => {})
    expect(await releaseAppRequests(set)).toBe(true)
    expect(set).toHaveBeenCalledTimes(1)
  })

  it('is tried three times, saying why each time, and never rejects', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const set = vi.fn(async () => { throw new Error('no') })
    expect(await releaseAppRequests(set)).toBe(false)
    expect(set).toHaveBeenCalledTimes(3)
    expect(error).toHaveBeenCalledTimes(3)
  })

  it('works on a later try', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let calls = 0
    expect(await releaseAppRequests(async () => { calls += 1; if (calls < 2) throw new Error('no') })).toBe(true)
    expect(calls).toBe(2)
  })
})
