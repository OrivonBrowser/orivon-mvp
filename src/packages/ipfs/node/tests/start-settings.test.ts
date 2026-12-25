import { describe, expect, it } from 'vitest'
import { featureOptions } from '../protocol.js'
import { nodeArguments } from '../config.js'
import { startSecretOf } from '../secret.js'
import { createStartSettings } from '../start-settings.js'
import type { NodeValues } from '../../node-values.js'

const RELAY = '/dns4/relay.example.org/tcp/443/p2p/12D3KooWGzBc2e7JqfTbGtXBvHNkHUfnhfkVHFxJXrpZHYFyzLqb'
const CAN = featureOptions(['add', 'pin', 'car', 'publish', 'sealed-keys'])

function page (start: Partial<NodeValues> = {}) {
  const held: { view: NodeValues } = { view: { lookupService: false, publishRelay: '', keepAnnounced: true, ...start } }
  let restarts = 0
  const settings = createStartSettings(() => held.view)
  return { held, settings, restarts: () => restarts, change: (to: Partial<NodeValues>) => { held.view = { ...held.view, ...to }; settings.changed(async () => { restarts += 1 }) } }
}

const argsOf = (options: Readonly<Record<string, string>>): string[] => nodeArguments({ apiPort: 24_242, options: { ...CAN, ...options }, secret: { value: 'ab'.repeat(32), kept: true } })

describe('what the person\'s settings put in a start of the node', () => {
  it('names the relay, so a node with no port publishes through it', () => {
    const args = argsOf(page({ publishRelay: RELAY }).settings.take())
    expect(args.slice(args.indexOf('--publish'), args.indexOf('--publish') + 3)).toEqual(['--publish', '--relay', RELAY])
  })

  it('leaves publishing and the keys out while announcing is off, the relay set or not, and asks the keyring for nothing', async () => {
    const options = page({ publishRelay: RELAY, keepAnnounced: false }).settings.take()
    const args = argsOf(options)
    for (const argument of ['--publish', '--relay', '--key-secret', '--keys-in-memory']) expect(args).not.toContain(argument)
    const asked = { available: async () => { throw new Error('the keyring is not asked') } } as unknown as Parameters<typeof startSecretOf>[1]
    expect(await startSecretOf({ ...CAN, ...options }, asked, { get: () => null, set: () => {} })).toBeUndefined()
  })

  it('starts a node again when announcing is turned off or on, and when the relay changes', () => {
    const run = page()
    run.settings.take()
    run.change({ keepAnnounced: false })
    expect(run.restarts()).toBe(1)
    run.settings.take()
    run.change({ keepAnnounced: true })
    expect(run.restarts()).toBe(2)
    run.settings.take()
    run.change({ publishRelay: RELAY })
    expect(run.restarts()).toBe(3)
  })

  it('starts nothing again for a setting that is no argument of it, or before any start', () => {
    const run = page()
    run.change({ keepAnnounced: false })
    expect(run.restarts()).toBe(0)
    run.settings.take()
    run.change({ lookupService: true })
    expect(run.restarts()).toBe(0)
  })
})
