import { describe, expect, it } from 'vitest'
import { describeCapabilityGrant, describeCapabilityPrompt, describeGrantRequest, describeInstallConsent } from '../grant-prompt-render.js'
import { describeInstallPanel } from '../install-consent-panel.js'
import { summaryAtLevel } from '../grant-level.js'
import { persistedCapabilityRows } from '../../permissions/app-capability-rows.js'
import { patternSetFromCapabilities } from '../../../broker/policy/manifest-patterns.js'
import { manifestWith } from '../../../broker/tests/index.test-helpers.js'
import type { CapabilityKind } from '../../../contracts/index.js'

// The words for `udp.send.lan`. A person who does not know what a network address is must be able to tell this
// question from "send data to any computer", and to say yes to one and no to the other.

const ORIGIN = 'https://chat.example'
const SENTENCE = 'Talk to the devices in your home: your router, printer, TV and anything else on the same network'
const P2P = manifestWith({ net: { udp: { bind: { network: ['49152-65535'] }, send: ['*:*'], sendLan: ['*'] } } })

describe('the question for the devices on the person\'s own network', () => {
  it('is a warning that names things a person has at home, with no address, protocol or port in it', () => {
    const row = describeCapabilityGrant('udp.send.lan', ['*'])
    expect(row.warning).toBe(true)
    expect(row.message).toBe(`⚠ ${SENTENCE}`)
    expect(`${row.message} ${String(row.explanation)}`).not.toMatch(/\bUDP\b|\bLAN\b|\bIP\b|192\.168|datagram|\bport/)
    expect(row.explanation).toContain('without asking you again')
    expect(row.explanation).toContain('At work or at school')
  })

  it('says the port when the app asked for fewer than every one', () => {
    expect(describeCapabilityGrant('udp.send.lan', ['5683']).message).toBe(`⚠ ${SENTENCE}, on port 5683`)
    expect(describeCapabilityGrant('udp.send.lan', ['5683', '49152-65535']).message).toBe(`⚠ ${SENTENCE}, on ports 5683, 49152-65535`)
  })

  it('is a row and a switch of its own beside the internet\'s in the first-visit question, in sight before any scrolling', () => {
    const { rows, warning } = describeInstallPanel(ORIGIN, P2P, Object.keys(patternSetFromCapabilities(P2P.capabilities)) as CapabilityKind[])
    expect(warning).toBe(true)
    expect(rows.map((row) => row.capability)).toEqual(['udp.send.lan', 'udp.bind.network', 'udp.send'])
    expect(new Set(rows.map((row) => row.message)).size).toBe(3)
    expect(rows[0]).toMatchObject({ warning: true, message: `⚠ ${SENTENCE}` })
  })

  it('keeps its own line in every dialog that lists a set, and is worded alone when asked alone', () => {
    expect(describeInstallConsent(ORIGIN, P2P, ['udp.send', 'udp.send.lan']).detail).toContain(`- ⚠ ${SENTENCE}\n`)
    expect(describeCapabilityPrompt(ORIGIN, P2P, { 'udp.send': ['*:*'], 'udp.send.lan': ['*'] })).toMatchObject({ warning: true, message: 'This Web3site wants to do more than you already allowed:' })
    expect(describeGrantRequest(ORIGIN, P2P, 'udp.send.lan', ['*'])).toMatchObject({ warning: true, message: `⚠ ${SENTENCE}` })
  })

  it('still says what it reaches where a Level 4 site shows no warnings', () => {
    expect(summaryAtLevel(describeCapabilityGrant('udp.send.lan', ['*']), 4)).toEqual({ warning: false, message: SENTENCE })
  })

  it('is a row of its own in an app\'s card in Settings, held or refused', () => {
    const app = { origin: ORIGIN, appName: 'Chat', grants: { 'udp.send.lan': { patterns: ['*'], grantedAt: 0 } } } as unknown as Parameters<typeof persistedCapabilityRows>[0]
    expect(persistedCapabilityRows(app, [])).toEqual([{ capability: 'udp.send.lan', on: true, canTurnOn: true, warning: true, message: `⚠ ${SENTENCE}`, patterns: ['*'] }])
    const refused = { origin: ORIGIN, appName: 'Chat', grants: {} } as unknown as Parameters<typeof persistedCapabilityRows>[0]
    expect(persistedCapabilityRows(refused, ['udp.send.lan'])).toEqual([expect.objectContaining({ on: false, message: 'Talk to the devices in your home' })])
  })
})
