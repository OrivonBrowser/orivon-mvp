// What a bridge does with a host, which is the only thing it decides: a host on the integration path goes to the name chain's opener, any other
// goes to the road the computer's own setting gives it, a name under a found domain and a name Orivon opens itself are refused, and a proxy that asks for a
// sign-in is told to the one that switches the sessions back.

import type { Socket } from 'node:net'
import { describe, expect, it } from 'vitest'
import type { NamePath } from '../../../../protocols/name-router.js'
import { FrontRefusal } from '../../front.js'
import { FOUND_NAME_REFUSED } from '../../found-names.js'
import type { ForwardJudge, FrontTarget } from '../../front.js'
import { RelayRefusal } from '../../name-relay/relay-failures.js'
import type { RefusalWord } from '../../name-relay/relay-failures.js'
import { BRIDGE_PRIMING_HOST, BRIDGE_SIGN_IN, createBridgeOpener } from '../bridge-opener.js'
import type { BridgeCounting } from '../bridge-opener.js'

const INTEGRATION_HOST = 'site.orv'
const ORDINARY_HOST = 'shop.example'

function targetOf (host: string, port = 443, url?: string): FrontTarget {
  return { host, port, url: url ?? `https://${host.includes(':') ? `[${host}]` : host}${port === 443 ? '' : `:${String(port)}`}/`, signal: new AbortController().signal }
}

const SOCKET = { carried: true } as unknown as Socket

function rig (options: { ordinary?: (target: FrontTarget, forwarded: ForwardJudge) => Promise<Socket>, integration?: (target: FrontTarget) => Promise<Socket> } = {}) {
  const calls: Array<{ road: 'integration' | 'ordinary', host: string }> = []
  const signedIn: boolean[] = []
  const counted: string[] = []
  const counts: BridgeCounting = {
    ordinary: () => { counted.push('ordinary') },
    refused: (word) => { counted.push(`refused ${word}`) },
    signIn: () => { counted.push('sign-in') }
  }
  const open = createBridgeOpener({
    pathOf: (host): NamePath => host.endsWith('.orv') || host.endsWith('.tunnelled') ? 'integration' : 'engine',
    found: (host) => host.toLowerCase().replace(/\.$/, '').endsWith('.tunnelled'),
    integration: async (target) => { calls.push({ road: 'integration', host: target.host }); return await (options.integration ?? (async () => SOCKET))(target) },
    ordinary: async (target, forwarded) => { calls.push({ road: 'ordinary', host: target.host }); return await (options.ordinary ?? (async () => SOCKET))(target, forwarded) },
    onSignIn: (connectionBased) => { signedIn.push(connectionBased) },
    counts
  })
  return { open, calls, signedIn, counted }
}

async function refusalOf (attempt: Promise<unknown>): Promise<FrontRefusal> {
  const error = await attempt.then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(FrontRefusal)
  return error as FrontRefusal
}

describe('the road a bridge gives each host', () => {
  it('hands a host on the integration path to the name chain\'s opener and to nothing else', async () => {
    const { open, calls } = rig()
    expect(await open(targetOf(INTEGRATION_HOST))).toBe(SOCKET)
    expect(calls).toEqual([{ road: 'integration', host: INTEGRATION_HOST }])
  })

  it('hands every other host to the road the computer\'s own setting gives it, whatever its port', async () => {
    const { open, calls, counted } = rig()
    await open(targetOf(ORDINARY_HOST))
    await open(targetOf(ORDINARY_HOST, 8443))
    expect(calls).toEqual([{ road: 'ordinary', host: ORDINARY_HOST }, { road: 'ordinary', host: ORDINARY_HOST }])
    expect(counted).toEqual(['ordinary', 'ordinary'])
  })

  it('decides on the host as Chromium reads the URL, not on the text of the request line', async () => {
    const { open, calls } = rig()
    await open(targetOf('0x7f.1', 443, 'https://0x7f.1/'))
    await open(targetOf('Site.Orv', 443, 'https://Site.Orv/'))
    await open(targetOf('[::1]', 80, 'http://[::1]/'))
    expect(calls).toEqual([{ road: 'ordinary', host: '127.0.0.1' }, { road: 'integration', host: 'site.orv' }, { road: 'ordinary', host: '::1' }])
  })

  it('refuses the host a session is primed with, asking no road and counting nothing', async () => {
    const { open, calls, counted, signedIn } = rig()
    expect((await refusalOf(open(targetOf(BRIDGE_PRIMING_HOST, 80, `http://${BRIDGE_PRIMING_HOST}/`)))).status).toBe(403)
    expect({ calls, counted, signedIn }).toEqual({ calls: [], counted: [], signedIn: [] })
  })

  it('refuses a name under a found domain before the table or the road is asked, even where the table puts it on the integration path', async () => {
    const { open, calls, counted } = rig()
    for (const host of ['hidden.tunnelled', 'HIDDEN.Tunnelled.']) {
      const refusal = await refusalOf(open(targetOf(host)))
      expect(refusal.status).toBe(403)
      expect(refusal.reason).toBe(FOUND_NAME_REFUSED)
    }
    expect(calls).toEqual([])
    expect(counted).toEqual(['refused refused', 'refused refused'])
  })

  it('refuses a target whose URL names no host', async () => {
    const { open, calls } = rig()
    const refusal = await refusalOf(open(targetOf('x', 443, 'https:///')))
    expect(refusal.status).toBe(403)
    expect(calls).toEqual([])
  })
})

describe('a proxy that asks for a sign-in', () => {
  it('is told once to whoever switches the sessions back, and the refusal says what Orivon does about it', async () => {
    const { open, signedIn, counted } = rig({ ordinary: async () => { throw new RelayRefusal('sign-in') } })
    const refusal = await refusalOf(open(targetOf(ORDINARY_HOST)))
    expect(refusal).toBeInstanceOf(RelayRefusal)
    expect((refusal as RelayRefusal).word).toBe('sign-in')
    expect(refusal.reason).toBe(BRIDGE_SIGN_IN)
    expect(signedIn).toHaveLength(1)
    expect(counted).toEqual(['sign-in', 'refused sign-in'])
  })

  it('is told whether the proxy\'s challenge is one only a connection can answer, from the refusal of the road or the status of a plain request', async () => {
    const ordinary = rig({ ordinary: async () => { throw new RelayRefusal('sign-in', 502, undefined, true) } })
    await refusalOf(ordinary.open(targetOf(ORDINARY_HOST)))
    const integration = rig({ integration: async () => { throw new RelayRefusal('sign-in', 502, undefined, true) } })
    await refusalOf(integration.open(targetOf(INTEGRATION_HOST)))
    const basic = rig({ ordinary: async () => { throw new RelayRefusal('sign-in') } })
    await refusalOf(basic.open(targetOf(ORDINARY_HOST)))
    expect([ordinary.signedIn, integration.signedIn, basic.signedIn]).toEqual([[true], [true], [false]])
  })

  it('judges the status of a plain request to a proxy by the schemes in its challenge, and lets any other status through', async () => {
    let judge: ForwardJudge | undefined
    const { open, signedIn } = rig({ ordinary: async (_target, forwarded) => { judge = forwarded; return SOCKET } })
    await open(targetOf(ORDINARY_HOST))
    expect(judge?.(407, ['NTLM'])).toBeInstanceOf(RelayRefusal)
    expect(judge?.(407, ['Basic realm="corp"'])).toBeInstanceOf(RelayRefusal)
    expect(judge?.(407, [])).toBeInstanceOf(RelayRefusal)
    expect(judge?.(403, ['NTLM'])).toBeUndefined()
    expect(judge?.(200, [])).toBeUndefined()
    expect(signedIn).toEqual([true, false, false])
  })

  it('is told when the road of a name on the integration path meets it too', async () => {
    const { open, signedIn } = rig({ integration: async () => { throw new RelayRefusal('sign-in') } })
    await refusalOf(open(targetOf(INTEGRATION_HOST)))
    expect(signedIn).toHaveLength(1)
  })

  it.each<RefusalWord>(['unreachable', 'refused', 'not-found', 'inside', 'unsure'])('is not told of a refusal that is %s', async (word) => {
    const { open, signedIn, counted } = rig({ ordinary: async () => { throw new RelayRefusal(word) } })
    const refusal = await refusalOf(open(targetOf(ORDINARY_HOST)))
    expect((refusal as RelayRefusal).word).toBe(word)
    expect(signedIn).toEqual([])
    expect(counted).toEqual([`refused ${word}`])
  })

  it('passes on a refusal of the name chain\'s own as it is, and wraps any other failure as one that did not reach the site', async () => {
    const own = new FrontRefusal(504, 'a name of its own')
    expect(await refusalOf(rig({ integration: async () => { throw own } }).open(targetOf(INTEGRATION_HOST)))).toBe(own)
    const wrapped = await refusalOf(rig({ ordinary: async () => { throw new Error('socket') } }).open(targetOf(ORDINARY_HOST)))
    expect(wrapped.status).toBe(502)
  })
})
