// The two doors that give a page the `fetch` grant: the first-visit question (grantChangedCapabilities) and
// `orivon.app.requestGrant('fetch')`. Each runs against a real broker, so the grant is the one the check reads.

import { describe, expect, it, vi } from 'vitest'
import { grantChangedCapabilities } from '../grant-changed-capabilities.js'
import { requestGrant } from '../request-grant.js'
import { createBroker } from '../../../broker/index.js'
import { baseDeps, manifestWith } from '../../../broker/tests/index.test-helpers.js'

const APP = 'https://app.example'

describe('the first-visit question and fetch', () => {
  it('grants fetch, with no patterns, when the manifest declares it, and the broker then lets a read start', async () => {
    const broker = createBroker(baseDeps())
    const manifest = manifestWith({ fetch: {} })
    await broker.registerApp(APP, manifest)

    await grantChangedCapabilities(broker, APP, manifest, ['fetch'])

    expect((await broker.app.grants(APP)).find((grant) => grant.capability === 'fetch')?.patterns).toEqual([])
    expect(() => { broker.fetch.requireFetchGrant(APP) }).not.toThrow()
  })

  it('grants nothing when the manifest does not declare it', async () => {
    const broker = createBroker(baseDeps())
    const manifest = manifestWith({ secrets: {} })
    await broker.registerApp(APP, manifest)

    await grantChangedCapabilities(broker, APP, manifest, ['fetch'])

    expect((await broker.app.grants(APP)).some((grant) => grant.capability === 'fetch')).toBe(false)
  })
})

describe('orivon.app.requestGrant("fetch")', () => {
  it('asks the person, and grants on a yes, for a declared kind', async () => {
    const broker = createBroker(baseDeps())
    await broker.registerApp(APP, manifestWith({ fetch: {} }))
    const consent = vi.fn(async () => true)

    expect(await requestGrant(broker, consent, APP, { capability: 'fetch' })).toBe(true)

    expect(consent).toHaveBeenCalledWith(APP, 'fetch', [])
    expect(() => { broker.fetch.requireFetchGrant(APP) }).not.toThrow()
  })

  it('grants nothing on a no', async () => {
    const broker = createBroker(baseDeps())
    await broker.registerApp(APP, manifestWith({ fetch: {} }))

    expect(await requestGrant(broker, async () => false, APP, { capability: 'fetch' })).toBe(false)

    expect(() => { broker.fetch.requireFetchGrant(APP) }).toThrow(expect.objectContaining({ code: 'denied' }))
  })

  it('never asks for a kind the manifest did not declare', async () => {
    const broker = createBroker(baseDeps())
    await broker.registerApp(APP, manifestWith({ secrets: {} }))
    const consent = vi.fn(async () => true)

    expect(await requestGrant(broker, consent, APP, { capability: 'fetch' })).toBe(false)

    expect(consent).not.toHaveBeenCalled()
  })
})
