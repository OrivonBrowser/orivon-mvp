// How many live documents sit at an origin, and when the broker is told a visit ended: the wallet reads the first to tell a grant that ended with its site's last page from one the person removed.
import type { WebContents } from 'electron'
import { describe, expect, it } from 'vitest'
import type { Broker } from '../../../broker/broker-contracts.js'
import { hasOpenDocument, releaseOriginDocument, trackDocumentOrigin } from '../tab-origin-liveness.js'

const SITE = 'https://shop.example'
const OTHER = 'https://other.example'
const tab = (): WebContents => ({}) as WebContents

/** A broker that notes, for each end it is told, whether a document of the origin was still counted at that moment. */
function noting () {
  const told: Array<{ readonly call: string, readonly origin: string, readonly open: boolean }> = []
  const broker = {
    dropOrigin: async (origin: string) => { told.push({ call: 'dropOrigin', origin, open: hasOpenDocument(origin) }) },
    endVisit: async (origin: string) => { told.push({ call: 'endVisit', origin, open: hasOpenDocument(origin) }) }
  } as unknown as Broker
  return { broker, told }
}

describe('the documents open at an origin', () => {
  it('are counted across tabs: open from the first navigation to the last release', () => {
    const { broker } = noting()
    const first = tab()
    const second = tab()
    expect(hasOpenDocument(SITE)).toBe(false)
    trackDocumentOrigin(first, `${SITE}/a`, broker)
    trackDocumentOrigin(second, `${SITE}/b`, broker)
    expect(hasOpenDocument(SITE)).toBe(true)
    expect(hasOpenDocument(OTHER)).toBe(false)
    releaseOriginDocument(first, broker)
    expect(hasOpenDocument(SITE)).toBe(true)
    releaseOriginDocument(second, broker)
    expect(hasOpenDocument(SITE)).toBe(false)
  })

  it('are none by the time the broker is told the visit ended, and the broker is told once, for the last document only', () => {
    const { broker, told } = noting()
    const first = tab()
    const second = tab()
    trackDocumentOrigin(first, SITE, broker)
    trackDocumentOrigin(second, SITE, broker)
    releaseOriginDocument(first, broker)
    expect(told).toEqual([])
    releaseOriginDocument(second, broker)
    expect(told).toEqual([{ call: 'dropOrigin', origin: SITE, open: false }, { call: 'endVisit', origin: SITE, open: false }])
  })

  it('move with a navigation to another origin', () => {
    const { broker, told } = noting()
    const only = tab()
    trackDocumentOrigin(only, SITE, broker)
    trackDocumentOrigin(only, OTHER, broker)
    expect(hasOpenDocument(SITE)).toBe(false)
    expect(hasOpenDocument(OTHER)).toBe(true)
    expect(told.map((entry) => entry.origin)).toEqual([SITE, SITE])
    releaseOriginDocument(only, broker)
  })
})
