// The shell's own read of a name the verifier serves waits for its front's decision, so the read carries the secret that keeps the verifier from handing it to the shell.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { asOwnRead } from '../../../loader/fetch/own-read.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import type { NameDecision } from '../../../protocols/name-router.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { createDecisionGate } from '../../verifier/decision-gate.js'
import { createOwnReadDecider, decideBeforeOwnRead, setOwnReadDecider } from '../own-read-decision.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing(); setOwnReadDecider(undefined) })

/** A gate whose front decides every host it is asked for as `decision`, and the hosts it was asked for. */
function frontDeciding (decision: NameDecision): { readonly gate: ReturnType<typeof createDecisionGate>, readonly asked: string[] } {
  const asked: string[] = []
  const gate = createDecisionGate({ connect: async (_session, host) => { asked.push(host); NAME_ROUTER.record(host, decision, undefined) }, refused: () => false })
  return { gate, asked }
}

const marked = (url: string): boolean => Object.keys(asOwnRead(url)).length > 0

describe('the shell\'s own read of a name nobody has decided yet', () => {
  it('has the front decide the name first, and the read that follows carries the secret once it is content', async () => {
    const { gate, asked } = frontDeciding('content')
    expect(marked('https://kept.eth/a.json')).toBe(false)
    await createOwnReadDecider(gate, () => true)({}, 'https://kept.eth/a.json')
    expect(asked).toEqual(['kept.eth'])
    expect(marked('https://kept.eth/a.json')).toBe(true)
  })

  it('is let go once a front answered an address, and the read that follows goes without the secret', async () => {
    const { gate, asked } = frontDeciding('address')
    await createOwnReadDecider(gate, () => true)({}, 'https://kept.eth/a.json')
    expect(asked).toEqual(['kept.eth'])
    expect(marked('https://kept.eth/a.json')).toBe(false)
  })

  it('opens no connection for a name a front has decided already', async () => {
    const { gate, asked } = frontDeciding('content')
    NAME_ROUTER.record('kept.eth', 'content', undefined)
    await createOwnReadDecider(gate, () => true)({}, 'https://kept.eth/a.json')
    expect(asked).toEqual([])
  })

  it.each([
    ['a host of the internet', 'https://example.com/a.json'],
    ['a plain http address', 'http://kept.eth/a.json'],
    ['a spelling no front decides', 'https://kept.eth./a.json']
  ])('is not waited for when it is %s', async (_what, url) => {
    const { gate, asked } = frontDeciding('content')
    await createOwnReadDecider(gate, () => true)({}, url)
    expect(asked).toEqual([])
  })

  it('is not waited for in a session no front files decisions for, which no decision would follow', async () => {
    const { gate, asked } = frontDeciding('content')
    await createOwnReadDecider(gate, () => false)({}, 'https://kept.eth/a.json')
    expect(asked).toEqual([])
  })

  it('goes on at once when no decider was set, as in a run with no fronts', async () => {
    await decideBeforeOwnRead({}, 'https://kept.eth/a.json')
    expect(marked('https://kept.eth/a.json')).toBe(false)
  })

  it('is decided through the decider that was set', async () => {
    const { gate } = frontDeciding('content')
    setOwnReadDecider(createOwnReadDecider(gate, () => true))
    await decideBeforeOwnRead({}, 'https://kept.eth/a.json')
    expect(marked('https://kept.eth/a.json')).toBe(true)
  })
})
