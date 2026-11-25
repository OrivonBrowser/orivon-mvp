// Where the wallet says the sheet of a site's transaction waits: in a tab behind another of its window or not, read each time and never guessed.
import { describe, expect, it } from 'vitest'
import type { Principal } from '../../../broker/policy/principal.js'
import type { ServedParties } from '../../standards/standard-router.js'
import type { PlaceDeps } from '../asking-place.js'
import { placingOf } from '../site-transaction.js'

const SITE = 'https://shop.example' as Principal

const tab = { alive: true, origin: SITE as string, front: false }
const parties = (contents: unknown): ServedParties => ({ caller: SITE, page: { contents: () => contents, stillOn: (key: string) => key === SITE } as unknown as NonNullable<ServedParties['page']> })
const placing = (places: PlaceDeps | undefined) => placingOf({ flow: { now: () => 0, ...places === undefined ? {} : { places } } })
const known: PlaceDeps = { contentsById: () => tab, stillOnContents: () => true, inFront: (contents) => (contents as typeof tab).front }

describe('whether the sheet of a site\'s transaction waits in a tab that is not in front', () => {
  it('is read from the tab the page is in each time it is asked, since the person moves between tabs', () => {
    const { inBackground } = placing(known)
    tab.front = false
    expect(inBackground?.(parties(tab))).toBe(true)
    tab.front = true
    expect(inBackground?.(parties(tab))).toBe(false)
  })

  it('is no for a call with no tab, and when the browser cannot say where the tab is', () => {
    expect(placing(known).inBackground?.({ caller: SITE })).toBe(false)
    tab.front = false
    expect(placing({ contentsById: () => tab, stillOnContents: () => true }).inBackground?.(parties(tab))).toBe(false)
    expect(placing(undefined).inBackground?.(parties(tab))).toBe(false)
  })
})
