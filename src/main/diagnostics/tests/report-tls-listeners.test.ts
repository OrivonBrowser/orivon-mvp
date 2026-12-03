// What a report says of the TLS listeners apps hold (orivon.net.listenSecure), end to end: a real listener opened
// by the broker with real key material, read back as the report reads it, and written out as the text a person
// copies and the payload they send. The one property that matters is a negative: no key, passphrase, PEM or bundle
// ever appears, however the credentials were given.

import { afterAll, describe, expect, it } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import type { Broker } from '../../../broker/broker-contracts.js'
import { listenSecureTcp } from '../../../broker/adapters/tls-listen-adapter.js'
import { baseDeps, manifestWith } from '../../../broker/tests/index.test-helpers.js'
import { generateClientCertFixture } from '../../../broker/adapters/tests/tls-adapter.test-helpers.js'
import { buildDiagnostics } from '../diagnostics-facts.js'
import { tlsListenerReadings } from '../metered-readings.js'
import { buildPayload } from '../report-payload.js'
import { reportMarkdown } from '../report-text.js'
import { FACTS, sources } from './report-fixtures.js'

const APP = 'https://app.example'
const fixture = generateClientCertFixture()

/** Distinctive middle lines of each secret, so a leak of any slice is found without matching on the armour alone. */
const body = (pem: string): string => pem.split('\n').filter((line) => line !== '' && !line.startsWith('-----'))[1] ?? ''
const SECRETS = [body(fixture.key), body(fixture.encryptedKey), body(fixture.cert), fixture.passphrase, Buffer.from(fixture.pfx).toString('base64').slice(0, 40)]

const listeners: Array<{ close: () => Promise<void> }> = []
afterAll(async () => { for (const listener of listeners) await listener.close() })

async function brokerListening (): Promise<Broker> {
  const broker = createBroker(baseDeps({ listenSecure: listenSecureTcp }))
  broker.registerApp(APP, manifestWith({ net: { tcp: { listen: { local: ['40000-49999'] } } } }))
  await broker.grant(APP, 'tcp.listen.local', ['40000-49999'])
  const open = async (options: Record<string, unknown>): Promise<void> => {
    listeners.push(await broker.net.listenSecure(APP, { port: 0, ...options } as never))
  }
  await open({ cert: fixture.cert, key: fixture.key })
  await open({ cert: fixture.cert, key: fixture.encryptedKey, passphrase: fixture.passphrase })
  await open({ pfx: fixture.pfx, passphrase: fixture.passphrase })
  return broker
}

describe('the report of TLS listeners an app holds', () => {
  it('states each listener, and never a key, a passphrase, a certificate or a bundle, in the text or the payload', async () => {
    const broker = await brokerListening()
    const readings = tlsListenerReadings(broker.app.tlsListenersSync(APP))
    const facts = { ...FACTS, browser: { ...FACTS.browser, tlsListeners: readings } }

    const payload = buildPayload(sources({ diagnostics: buildDiagnostics(facts) }))
    const text = reportMarkdown(payload)
    const sent = JSON.stringify(payload)

    expect(readings).toHaveLength(3)
    expect(text).toContain('"handshakesFailed": 0')
    expect(sent).toContain('"handshakesFailed":0')
    for (const out of [text, sent]) {
      expect(out).toContain(`CN=${fixture.commonName}`)
      expect(out).not.toMatch(/-----(BEGIN|END)/)
      for (const secret of SECRETS) expect(out).not.toContain(secret)
    }
  })

  it('says "not read yet" for the certificate of the pfx bundle, whose subject only a handshake reads', async () => {
    const broker = await brokerListening()

    const readings = tlsListenerReadings(broker.app.tlsListenersSync(APP))

    expect(readings.filter((reading) => reading.subject === 'not read yet')).toHaveLength(1)
    expect(readings.filter((reading) => reading.subject === `CN=${fixture.commonName}`)).toHaveLength(2)
    expect(readings.every((reading) => reading.scope === 'local' && reading.handshakesFailed === 0 && reading.lastErrorCode === 'none')).toBe(true)
  })
})
