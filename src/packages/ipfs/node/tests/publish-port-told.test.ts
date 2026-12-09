import { describe, expect, it } from 'vitest'
import { PUBLISH_HELD, PUBLISH_HELD_VALUE, PUBLISH_YES_VALUE } from '../../node-report.js'
import { NODE_DEFAULTS } from '../../node-values.js'
import { createPublishPort, YES_GRACE_MS } from '../publish-port.js'
import { createReporter } from '../report.js'
import { createToldOfPublishing } from '../told.js'
import { LISTEN, LISTENING, world } from './publish-port-rig.test-helpers.js'

/**
 * The node page's publish port with what the browser's announcer says of publishing in front of it: the router is asked for the port only once the person has said yes to
 * publishing or the node holds something it announces, and let go of when that is over.
 */
function page () {
  const w = world()
  const told = createToldOfPublishing()
  w.settings.held = false
  const publishing = createPublishPort({ ...w.deps, held: told.held })
  let lent: Record<string, string> = {}
  const reporter = createReporter({
    settings: { view: () => NODE_DEFAULTS },
    publishing,
    told,
    portChoice: { pending: () => false, delivered: () => {} },
    post: async () => true,
    values: async () => lent,
    setTimer: () => 0,
    clearTimer: () => {},
    log: () => {}
  })
  const lend = (values: Record<string, string>): void => { lent = values }
  const say = async (values: Record<string, string>): Promise<void> => { lend(values); await reporter.tick() }
  return { ...w, publishing, reporter, lend, say }
}

const HELD = { [PUBLISH_HELD_VALUE]: PUBLISH_HELD }

describe('the port of a page the browser has told nothing of publishing', () => {
  it('is not asked of the router at a start while nothing is held and no yes was said', async () => {
    const w = page()
    w.reporter.watch()
    await w.reporter.hear()
    await w.say({})
    await w.publishing.settle()
    expect(w.publishing.options()).toEqual({})
    expect(w.router.opened).toEqual([])
    expect(w.publishing.port()).toBeUndefined()
  })

  it('is not asked of the router for a yes that was said before the page first looked', async () => {
    const w = page()
    w.reporter.watch()
    await w.say({ [PUBLISH_YES_VALUE]: '4' })
    await w.publishing.settle()
    expect(w.publishing.options()).toEqual({})
    expect(w.router.opened).toEqual([])
  })
})

describe('the port of a page the browser tells of a yes', () => {
  it('is asked of the router and the node is started with it once the router has answered', async () => {
    const w = page()
    w.reporter.watch()
    await w.say({})
    await w.say({ [PUBLISH_YES_VALUE]: '1' })
    expect(w.router.opened).toEqual([LISTEN])
    w.router.answer({ state: 'mapped', port: LISTEN })
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(w.node.restarts).toBe(1)
    expect(w.publishing.options()).toEqual(LISTENING)
  })

  it('is let go of when the yes has run out and the node holds nothing', async () => {
    const w = page()
    w.reporter.watch()
    await w.say({})
    await w.say({ [PUBLISH_YES_VALUE]: '1' })
    w.router.answer({ state: 'mapped', port: LISTEN })
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(w.router.current()).toEqual({ state: 'mapped', port: LISTEN })
    w.clock.advance(YES_GRACE_MS + 2)
    expect(w.router.current()).toEqual({ state: 'off' })
  })
})

describe('the port of a page the browser tells the node holds something', () => {
  it('is asked of the router and handed to a node that starts after it was told, with no yes in this run', async () => {
    const w = page()
    w.reporter.watch()
    await w.say(HELD)
    expect(w.router.opened).toEqual([LISTEN])
    const settled = w.publishing.settle()
    w.router.answer({ state: 'mapped', port: LISTEN })
    await settled
    expect(w.publishing.options()).toEqual(LISTENING)
  })

  it('is handed to a node that starts before the page has looked, because the start hears it first', async () => {
    const w = page()
    w.lend(HELD)
    await w.reporter.hear()
    const settled = w.publishing.settle()
    w.router.answer({ state: 'mapped', port: LISTEN })
    await settled
    expect(w.router.opened).toEqual([LISTEN])
    expect(w.publishing.options()).toEqual(LISTENING)
  })

  it('is let go of when the last announce is withdrawn, and a node that starts afterwards is given none', async () => {
    const w = page()
    w.reporter.watch()
    await w.say(HELD)
    w.router.answer({ state: 'mapped', port: LISTEN })
    expect(w.router.current()).toEqual({ state: 'mapped', port: LISTEN })
    await w.say({})
    expect(w.router.current()).toEqual({ state: 'off' })
    expect(w.publishing.options()).toEqual({})
  })
})
