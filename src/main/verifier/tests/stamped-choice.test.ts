import { describe, expect, it } from 'vitest'
import { createStampedChoice } from '../stamped-choice.js'

const inputs = (held: () => readonly ('https' | 'http' | 'node')[], settle?: (origin: string) => Promise<void>) => ({
  chosen: () => ({ crossCheck: false }),
  held,
  httpRowOn: () => false,
  siteData: () => undefined,
  ...(settle === undefined ? {} : { settle })
})

describe('what a request of a site is stamped with', () => {
  it('waits for the rating of the integration serving a page before reading what is held, for a page load', async () => {
    const events: string[] = []
    let rated = false
    const { stampedChoiceOf } = createStampedChoice(inputs(() => { events.push('held'); return rated ? [] : ['https'] }, async (origin) => { events.push(`settle ${origin}`); rated = true }))
    expect(await stampedChoiceOf('https://hello.fixproto.orivon', true)).toEqual({ crossCheck: false })
    expect(events).toEqual(['settle https://hello.fixproto.orivon', 'held'])
  })

  it('reads what is held at once for a request that is no page load', async () => {
    const events: string[] = []
    const { stampedChoiceOf } = createStampedChoice(inputs(() => ['https'], async () => { events.push('settle') }))
    expect(await stampedChoiceOf('https://hello.fixproto.orivon', false)).toEqual({ crossCheck: false, holdUnchecked: ['https'] })
    expect(events).toEqual([])
  })

  it('stamps a page load as before when nothing settles a rating', async () => {
    const { stampedChoiceOf } = createStampedChoice(inputs(() => ['http']))
    expect(await stampedChoiceOf('https://pick.eth', true)).toEqual({ crossCheck: false, holdUnchecked: ['http'] })
  })
})
