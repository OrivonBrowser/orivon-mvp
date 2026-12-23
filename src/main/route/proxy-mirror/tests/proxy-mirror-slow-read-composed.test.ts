// A proxy that comes during a slow read while the sessions are on Orivon's own script over "no proxy": they are not on the system's config, so nothing of the
// guard's changes, and whoever acts on a move (the connections of integrations, the sign-ins) hears of it all the same, before the read ends. On a fake clock.

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { forgetSystemProxy, noteSystemPass, onSystemProxyMoved } from '../../system-ways.js'
import { ANSWER_EVERY_MS, READ_EVERY_MS } from '../proxy-mirror.js'
import type { MirrorPass } from '../proxy-mirror.js'
import { MANUAL, PROXY, setup } from './proxy-mirror-bridge.test-helpers.js'

beforeEach(() => { vi.useFakeTimers(); forgetSystemProxy() })
afterEach(() => { vi.useRealTimers(); forgetSystemProxy() })

it('is told at once as a proxy whose settings nobody has read, and once more, as settled, when a read says what they are', async () => {
  const { mirror, world } = setup({ kind: 'none' }, { source: 'windows' })
  const passes: MirrorPass[] = []
  mirror.onPass((pass) => { passes.push(pass); noteSystemPass(pass) })
  await mirror.start()
  expect(mirror.status()).toMatchObject({ mode: 'none', state: 'mirrored', config: 'composed' })
  const composed = mirror.config()
  const told: boolean[] = []
  const stop = onSystemProxyMoved((settled) => { told.push(settled) })

  let end: () => void = () => {}
  world.readGate = new Promise<void>((resolve) => { end = resolve })
  await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
  world.settings = MANUAL
  world.answer = PROXY
  passes.length = 0
  await vi.advanceTimersByTimeAsync(ANSWER_EVERY_MS)
  expect(passes.map(({ status, answers }) => [status.mode, status.reason, status.state, answers[0]])).toEqual([['unknown', 'starting', 'mirrored', PROXY]])
  expect(told, 'what was opened without a proxy ends now').toEqual([false])
  expect(mirror.config(), 'the names Orivon serves stay with the name front').toBe(composed)

  world.readGate = undefined
  end()
  await vi.advanceTimersByTimeAsync(0)
  expect(mirror.status()).toMatchObject({ mode: 'manual', state: 'mirrored', reason: 'copied' })
  expect(told, 'the read only said what the settings of that proxy are').toEqual([false, true])
  stop()
  mirror.stop()
})
