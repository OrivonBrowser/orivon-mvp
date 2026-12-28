// What a series is sent under: the grant of the series group the site held when the person confirmed, and what becomes of it. A grant the person removes stops the series; a
// grant that ends because the site's last page closed does not, since the person confirmed the whole series.
import { describe, expect, it } from 'vitest'
import { seriesGrantPorts, watchSeriesGrant } from '../series-grant.js'
import type { GrantBroker, SeriesGrantPorts } from '../series-grant.js'
import { seriesGrantFake } from './series-grant-fake.js'

const SITE = 'https://shop.example'
const OTHER = 'https://other.example'

function watched (duration: 'remembered' | 'this-time' | 'none' = 'this-time') {
  const fake = seriesGrantFake(duration === 'none' ? undefined : duration, SITE)
  const watch = watchSeriesGrant(fake.ports, SITE, SITE)
  return { fake, watch }
}

describe('a series that has the grant it was confirmed under', () => {
  it('stands while the grant is held, whichever way it was given', () => {
    for (const duration of ['remembered', 'this-time'] as const) {
      const { watch } = watched(duration)
      expect(watch?.stands(), duration).toBe(true)
    }
  })

  it('has no watch when the site holds no grant to begin with', () => {
    expect(watched('none').watch).toBeNull()
  })
})

describe('a grant that ends with the visit', () => {
  it('still stands after the last page of the site closed and took the this-time grant with it, however often it is asked', () => {
    const { fake, watch } = watched('this-time')
    fake.closeLastPage()
    expect(watch?.stands()).toBe(true)
    expect(watch?.stands()).toBe(true)
  })

  it('still stands when the site is opened again afterwards: the grant that ended with the visit is not one the person removed', () => {
    const { fake, watch } = watched('this-time')
    fake.closeLastPage()
    fake.openPage()
    expect(watch?.stands()).toBe(true)
  })

  it('stands when the grant is gone with a page still open and no change was told, only when the page is not open', () => {
    const { fake, watch } = watched('this-time')
    fake.silently(() => { fake.closeLastPage() })
    expect(watch?.stands()).toBe(true)
  })
})

describe('a grant the person removes', () => {
  it('stops a remembered grant at once, with the site open or not', () => {
    const open = watched('remembered')
    open.fake.remove()
    expect(open.watch?.stands()).toBe(false)
    const closed = watched('remembered')
    closed.fake.closeLastPage()
    closed.fake.remove()
    expect(closed.watch?.stands()).toBe(false)
  })

  it('stops a remembered grant that the visit ending does not take', () => {
    const { fake, watch } = watched('remembered')
    fake.closeLastPage()
    expect(watch?.stands()).toBe(true)
    fake.remove()
    expect(watch?.stands()).toBe(false)
  })

  it('stops a this-time grant removed while a page of the site is open', () => {
    const { fake, watch } = watched('this-time')
    fake.remove()
    expect(watch?.stands()).toBe(false)
  })

  it('stays stopped when the last page closes after the removal, before the next look', () => {
    const { fake, watch } = watched('this-time')
    fake.remove()
    fake.closeLastPage()
    expect(watch?.stands()).toBe(false)
  })

  it('stops a this-time grant that is gone with a page open although no change was told', () => {
    const { fake, watch } = watched('this-time')
    fake.silently(() => { fake.remove() })
    expect(watch?.stands()).toBe(false)
  })

  it('stands again when the person gives the grant again, and ends as the new grant ends', () => {
    const { fake, watch } = watched('remembered')
    fake.remove()
    expect(watch?.stands()).toBe(false)
    fake.give('this-time')
    expect(watch?.stands()).toBe(true)
    fake.closeLastPage()
    expect(watch?.stands()).toBe(true)
    fake.openPage()
    fake.give('remembered')
    fake.remove()
    expect(watch?.stands()).toBe(false)
  })
})

describe('what the watch listens to', () => {
  it('is the changes of its own site, and it stops listening when released', () => {
    const { fake, watch } = watched('this-time')
    expect(fake.listening()).toBe(1)
    fake.changed(OTHER)
    expect(watch?.stands()).toBe(true)
    watch?.release()
    watch?.release()
    expect(fake.listening()).toBe(0)
  })

  it('leaves the first look at a grant that is gone to a change of its own site or to the next step, not to a change of another site', () => {
    const { fake, watch } = watched('this-time')
    fake.silently(() => { fake.remove() })
    fake.changed(OTHER)
    fake.silently(() => { fake.closeLastPage() })
    expect(watch?.stands()).toBe(true)
  })

  it('reads the grant of the principal it was given, and the pages of the site it works for', () => {
    const asked = new Set<string>()
    let held: 'this-time' | undefined = 'this-time'
    const ports: SeriesGrantPorts = {
      durationOf: (principal) => { asked.add(`grant ${principal}`); return held },
      onChange: () => () => undefined,
      open: (root) => { asked.add(`open ${root}`); return false }
    }
    const watch = watchSeriesGrant(ports, `integration:${SITE}#d`, SITE)
    held = undefined
    expect(watch?.stands()).toBe(true)
    expect([...asked].sort()).toEqual([`grant integration:${SITE}#d`, `open ${SITE}`])
  })
})

describe('the ports over the broker', () => {
  const row = (code: string, group: string, duration: 'this-time' | 'remembered') => ({ code, group, duration })
  function broker (rows: Record<string, ReturnType<typeof row>[]>, unreadable = false) {
    const listeners = new Set<(origin: string) => void>()
    const asked: string[] = []
    const fake: GrantBroker = {
      use: {
        // The broker's site door refuses a principal, as the real one does.
        granted: (principal) => {
          if (principal.startsWith('integration:')) throw new Error('broker method called with a string that is not an origin')
          asked.push(principal)
          return rows[principal] ?? []
        },
        grantedPrincipal: (principal) => {
          if (unreadable) throw new Error('the stored code grants could not be read')
          asked.push(principal)
          return rows[principal] ?? []
        }
      },
      onGrantsChanged: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }
    }
    return { fake, listeners, asked }
  }

  it('read the series group of ETH_0_1 of the principal, and no other row', () => {
    const { fake } = broker({
      [SITE]: [row('ETH_NET_0_1', 'series', 'remembered'), row('ETH_0_1', 'sign', 'remembered'), row('ETH_0_1', 'series', 'this-time')],
      [OTHER]: [row('ETH_0_1', 'sign', 'remembered')]
    })
    const ports = seriesGrantPorts(fake, () => true)
    expect(ports.durationOf(SITE)).toBe('this-time')
    expect(ports.durationOf(OTHER)).toBeUndefined()
    expect(ports.durationOf('https://nobody.example')).toBeUndefined()
  })

  it('read the group they are made for: the plan group of ETH_0_1 for a storage plan, never the series group', () => {
    const { fake } = broker({
      [SITE]: [row('ETH_0_1', 'series', 'remembered'), row('ETH_0_1', 'plan', 'this-time')],
      [OTHER]: [row('ETH_0_1', 'series', 'remembered')]
    })
    const ports = seriesGrantPorts(fake, () => true, 'plan')
    expect(ports.durationOf(SITE)).toBe('this-time')
    expect(ports.durationOf(OTHER)).toBeUndefined()
    expect(seriesGrantPorts(fake, () => true).durationOf(OTHER)).toBe('remembered')
  })

  it('read an integration principal at the door that takes it, and hold nothing when its grants cannot be read', () => {
    const NODE = 'integration:https://store.example#store'
    const { fake } = broker({ [NODE]: [row('ETH_0_1', 'plan', 'remembered')], [SITE]: [row('ETH_0_1', 'plan', 'this-time')] })
    const ports = seriesGrantPorts(fake, () => true, 'plan')
    expect(ports.durationOf(NODE)).toBe('remembered')
    expect(ports.durationOf(SITE)).toBe('this-time')
    expect(seriesGrantPorts(fake, () => true).durationOf(NODE)).toBeUndefined()
    expect(seriesGrantPorts(broker({ [NODE]: [row('ETH_0_1', 'plan', 'remembered')] }, true).fake, () => true, 'plan').durationOf(NODE)).toBeUndefined()
  })

  it('read the plan group an integration holds through the PLAN profile, which the broker records under ETH_0_1_PLAN, and no profile row of another module', () => {
    const NODE = 'integration:https://store.example#store'
    const { fake } = broker({
      [NODE]: [row('ETH_0_1_PLAN', 'plan', 'remembered')],
      [SITE]: [row('ETH_0_1_PLAN', 'plan', 'this-time'), row('ETH_0_1', 'plan', 'remembered')],
      [OTHER]: [row('ETH_NET_0_1', 'plan', 'remembered'), row('ETH_0_2_PLAN', 'plan', 'remembered')]
    })
    const ports = seriesGrantPorts(fake, () => true, 'plan')
    expect(ports.durationOf(NODE)).toBe('remembered')
    expect(ports.durationOf(SITE)).toBe('remembered')
    expect(ports.durationOf(OTHER)).toBeUndefined()
    expect(seriesGrantPorts(fake, () => true).durationOf(NODE)).toBeUndefined()
    // A plan the node sends for the site is watched, and so is not stopped at its first step as a plan with no grant is.
    expect(watchSeriesGrant(ports, NODE, SITE)?.stands()).toBe(true)
  })

  it('tell the changes of the broker and give the listener back, and ask the shell for the open pages', () => {
    const { fake, listeners } = broker({})
    const opened: string[] = []
    const ports = seriesGrantPorts(fake, (root) => { opened.push(root); return root === SITE })
    const told: string[] = []
    const off = ports.onChange((origin) => { told.push(origin) })
    for (const listener of listeners) listener(SITE)
    expect(told).toEqual([SITE])
    off()
    expect(listeners.size).toBe(0)
    expect([ports.open(SITE), ports.open(OTHER)]).toEqual([true, false])
    expect(opened).toEqual([SITE, OTHER])
  })

  it('hold nothing without a broker: no grant, no change, and a series that stops at its first step', () => {
    const ports = seriesGrantPorts(undefined, () => false)
    expect(ports.durationOf(SITE)).toBeUndefined()
    expect(ports.onChange(() => undefined)()).toBeUndefined()
    expect(watchSeriesGrant(ports, SITE, SITE)).toBeNull()
  })
})
