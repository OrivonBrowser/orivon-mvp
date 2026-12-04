import { describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { OFFCHAIN_NOT_FOLLOWED } from '../../../protocols/resolution/offchain-words.js'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import type { BuiltinEnvironment, BuiltinVerifier } from '../builtin-providers/environment.js'
import type { NameLookupEnding } from '../builtin-providers/name-lookups.js'
import { createEnsNamesProvider } from '../builtin-providers/names.js'
import type { ProviderContext } from '../standard-router.js'

const SITE = 'https://bisq.eth'
const AGENT = integrationPrincipal('https://agent.example', 'agent') as string
const OTHER = integrationPrincipal('https://other.example', 'helper') as string
const PROTOCOL = integrationPrincipal('https://protocol.example', 'scheme') as string
const NOW = 1_000_000
const ctx: ProviderContext = { depth: 1, deadlineAt: NOW + 20_000, signal: new AbortController().signal }

const answer: HostReplies['name-records'] = { ok: true, ownerDefault: null, records: [], provenance: { by: 'Helios', proven: true, block: 21 } }
const paid: HostReplies['name-pay-to'] = { ok: true, recipient: null, provenance: { by: 'Helios', proven: true, block: 21 } }

function verifierOf (reply: HostReplies['name-records'] = answer): BuiltinVerifier & { readonly verifierNameRecords: ReturnType<typeof vi.fn> } {
  const unused = (): never => { throw new Error('unexpected request') }
  return { verifierEthRpc: unused, verifierNameRecords: vi.fn(async () => reply), verifierIpfsGet: unused, verifierIpfsAdd: unused, verifierIpfsPin: unused, verifierIpfsPins: unused, verifierSwarmGet: unused } as never
}

/** An environment whose call serves `parties`, in which only `AGENT` is the principal of an AI agent and only `PROTOCOL` that of a protocol integration. */
function envFor (parties: { readonly caller: string, readonly onBehalfOf?: string }, noted: NameLookupEnding[] = []): BuiltinEnvironment {
  return {
    now: () => NOW,
    partiesOf: (context) => context === ctx ? parties : undefined,
    routedApp: () => false,
    isAgent: (principal) => principal === AGENT,
    isProtocol: (principal) => principal === PROTOCOL,
    noteNameLookup: (ending) => { noted.push(ending) }
  }
}

function payVerifierOf (reply: HostReplies['name-pay-to'] = paid): BuiltinVerifier & { readonly verifierNamePayTo: ReturnType<typeof vi.fn> } {
  const unused = (): never => { throw new Error('unexpected request') }
  return { verifierEthRpc: unused, verifierNameRecords: unused, verifierNamePayTo: vi.fn(async () => reply), verifierIpfsGet: unused, verifierIpfsAdd: unused, verifierIpfsPin: unused, verifierIpfsPins: unused, verifierSwarmGet: unused } as never
}

const resolve = async (verifier: BuiltinVerifier, env: BuiltinEnvironment, code = 'NAMES_0_2'): Promise<unknown> => await createEnsNamesProvider(verifier, env).call(code, 'resolve', ['bisq.eth'], ctx)
const payTo = async (verifier: BuiltinVerifier, env: BuiltinEnvironment): Promise<unknown> => await createEnsNamesProvider(verifier, env).call('NAMES_PAY_0_1', 'payTo', ['bisq.eth', 60], ctx)

async function failure (promise: Promise<unknown>): Promise<{ code: string, message: string }> {
  try {
    await promise
  } catch (error) {
    const { code, message } = error as { code: string, message: string }
    return { code, message }
  }
  throw new Error('the call was answered')
}

describe('a name lookup of an AI agent follows no offchain gateway', () => {
  it('tells the host so when the caller is an AI agent', async () => {
    const verifier = verifierOf()
    await resolve(verifier, envFor({ caller: AGENT }))
    expect(verifier.verifierNameRecords).toHaveBeenCalledExactlyOnceWith('https://agent.example', 'bisq.eth', 20_000, ctx.signal, undefined, false)
  })

  it('tells the host so for either code that resolves', async () => {
    for (const code of ['NAMES_0_1', 'NAMES_0_2']) {
      const verifier = verifierOf()
      await resolve(verifier, envFor({ caller: AGENT }), code)
      expect(verifier.verifierNameRecords.mock.calls[0]?.[5], code).toBe(false)
    }
  })

  it('tells the host so when the chain serves an AI agent, whichever integration made the call', async () => {
    const verifier = verifierOf()
    await resolve(verifier, envFor({ caller: OTHER, onBehalfOf: AGENT }))
    expect(verifier.verifierNameRecords.mock.calls[0]?.[5]).toBe(false)
  })

  it('tells the host so when the caller is an AI agent whatever the chain serves', async () => {
    const verifier = verifierOf()
    await resolve(verifier, envFor({ caller: AGENT, onBehalfOf: SITE }))
    expect(verifier.verifierNameRecords.mock.calls[0]?.[5]).toBe(false)
  })

  it('does not ask for it for a site, for an integration that is no agent, or for the browser itself', async () => {
    for (const parties of [{ caller: SITE }, { caller: OTHER }, { caller: OTHER, onBehalfOf: SITE }, { caller: 'internal:browser' }]) {
      const verifier = verifierOf()
      await resolve(verifier, envFor(parties))
      expect(verifier.verifierNameRecords.mock.calls[0], JSON.stringify(parties)).toHaveLength(5)
    }
  })

  it('does not ask for it in an environment that knows no agent', async () => {
    const verifier = verifierOf()
    const { isAgent: _isAgent, ...plain } = envFor({ caller: AGENT })
    await resolve(verifier, plain)
    expect(verifier.verifierNameRecords.mock.calls[0]).toHaveLength(5)
  })
})

describe('a name lookup of a protocol integration follows no offchain gateway either', () => {
  it('tells the host so when the caller is a protocol integration, for either code that resolves', async () => {
    for (const code of ['NAMES_0_1', 'NAMES_0_2']) {
      const verifier = verifierOf()
      await resolve(verifier, envFor({ caller: PROTOCOL }), code)
      expect(verifier.verifierNameRecords.mock.calls[0]?.[5], code).toBe(false)
    }
  })

  it('tells the host so when the chain serves a protocol integration, whichever integration made the call', async () => {
    const verifier = verifierOf()
    await resolve(verifier, envFor({ caller: OTHER, onBehalfOf: PROTOCOL }))
    expect(verifier.verifierNameRecords.mock.calls[0]?.[5]).toBe(false)
  })

  it('does not ask for it in an environment that knows no protocol integration', async () => {
    const verifier = verifierOf()
    const { isProtocol: _isProtocol, ...plain } = envFor({ caller: PROTOCOL })
    await resolve(verifier, plain)
    expect(verifier.verifierNameRecords.mock.calls[0]).toHaveLength(5)
  })

  it('is unavailable in the words that say so when the name is answered off the chain', async () => {
    const refused: HostReplies['name-records'] = { ok: false, failure: 'unavailable', reason: OFFCHAIN_NOT_FOLLOWED }
    expect(await failure(resolve(verifierOf(refused), envFor({ caller: PROTOCOL })))).toEqual({ code: 'unavailable', message: OFFCHAIN_NOT_FOLLOWED })
  })
})

describe('what the agent is told when the name is answered off the chain', () => {
  const refused: HostReplies['name-records'] = { ok: false, failure: 'unavailable', reason: OFFCHAIN_NOT_FOLLOWED }

  it('is unavailable in the words that say so', async () => {
    expect(await failure(resolve(verifierOf(refused), envFor({ caller: AGENT })))).toEqual({ code: 'unavailable', message: OFFCHAIN_NOT_FOLLOWED })
  })

  it('is the router\'s one wording of unavailable for any other reason the host gave', async () => {
    const other: HostReplies['name-records'] = { ok: false, failure: 'unavailable', reason: `${OFFCHAIN_NOT_FOLLOWED} and the address https://gateway.example/0xabc` }
    const told = await failure(resolve(verifierOf(other), envFor({ caller: AGENT })))
    expect(told).toEqual({ code: 'unavailable', message: 'no provider can answer this call now' })
  })

  it('is not the words under another failure', async () => {
    const wrong: HostReplies['name-records'] = { ok: false, failure: 'refused', reason: OFFCHAIN_NOT_FOLLOWED }
    expect(await failure(resolve(verifierOf(wrong), envFor({ caller: AGENT })))).toMatchObject({ code: 'invalid' })
  })
})

describe('the report counts the name lookups by how they ended', () => {
  it('counts an answer, a lookup refused for being offchain, and any other failure, and never the name', async () => {
    const noted: NameLookupEnding[] = []
    const env = envFor({ caller: AGENT }, noted)
    await resolve(verifierOf(), env)
    await failure(resolve(verifierOf({ ok: false, failure: 'unavailable', reason: OFFCHAIN_NOT_FOLLOWED }), env))
    await failure(resolve(verifierOf({ ok: false, failure: 'unavailable', reason: 'a node said no' }), env))
    await failure(resolve(verifierOf({ ok: false, failure: 'refused', reason: 'not a name' }), env))
    expect(noted).toEqual(['answered', 'refusedOffchain', 'failed', 'failed'])
  })

  it('counts nothing when the call serves no one, since the host is not asked', async () => {
    const noted: NameLookupEnding[] = []
    const env: BuiltinEnvironment = { ...envFor({ caller: AGENT }, noted), partiesOf: () => undefined }
    await failure(resolve(verifierOf(), env))
    expect(noted).toEqual([])
  })
})

describe('the account a name is paid to follows no offchain gateway for an AI agent or a protocol integration either', () => {
  const refused: HostReplies['name-pay-to'] = { ok: false, failure: 'unavailable', reason: OFFCHAIN_NOT_FOLLOWED }

  it('tells the host so when the caller is an AI agent, and when the chain serves one', async () => {
    for (const parties of [{ caller: AGENT }, { caller: OTHER, onBehalfOf: AGENT }, { caller: AGENT, onBehalfOf: SITE }]) {
      const verifier = payVerifierOf()
      await payTo(verifier, envFor(parties))
      expect(verifier.verifierNamePayTo, JSON.stringify(parties)).toHaveBeenCalledExactlyOnceWith(expect.any(String), 'bisq.eth', 60, 20_000, ctx.signal, undefined, false)
    }
  })

  it('tells the host so when the caller is a protocol integration, and when the chain serves one', async () => {
    for (const parties of [{ caller: PROTOCOL }, { caller: OTHER, onBehalfOf: PROTOCOL }]) {
      const verifier = payVerifierOf()
      await payTo(verifier, envFor(parties))
      expect(verifier.verifierNamePayTo.mock.calls[0]?.[6], JSON.stringify(parties)).toBe(false)
    }
  })

  it('does not ask for it for a site, for an integration that is no agent, or for the browser itself, nor in an environment that knows none', async () => {
    for (const parties of [{ caller: SITE }, { caller: OTHER }, { caller: OTHER, onBehalfOf: SITE }, { caller: 'internal:browser' }]) {
      const verifier = payVerifierOf()
      await payTo(verifier, envFor(parties))
      expect(verifier.verifierNamePayTo.mock.calls[0], JSON.stringify(parties)).toHaveLength(6)
    }
    const verifier = payVerifierOf()
    const { isAgent: _isAgent, isProtocol: _isProtocol, ...plain } = envFor({ caller: AGENT })
    await payTo(verifier, plain)
    expect(verifier.verifierNamePayTo.mock.calls[0]).toHaveLength(6)
  })

  it('is unavailable in the words that say so when the name is answered off the chain', async () => {
    for (const caller of [AGENT, PROTOCOL]) expect(await failure(payTo(payVerifierOf(refused), envFor({ caller })))).toEqual({ code: 'unavailable', message: OFFCHAIN_NOT_FOLLOWED })
  })

  it('is the router\'s one wording of unavailable for any other reason the host gave, and not the words under another failure', async () => {
    const other: HostReplies['name-pay-to'] = { ok: false, failure: 'unavailable', reason: `${OFFCHAIN_NOT_FOLLOWED} and the address https://gateway.example/0xabc` }
    expect(await failure(payTo(payVerifierOf(other), envFor({ caller: AGENT })))).toEqual({ code: 'unavailable', message: 'no provider can answer this call now' })
    const wrong: HostReplies['name-pay-to'] = { ok: false, failure: 'refused', reason: OFFCHAIN_NOT_FOLLOWED }
    expect(await failure(payTo(payVerifierOf(wrong), envFor({ caller: AGENT })))).toMatchObject({ code: 'invalid' })
  })

  it('counts an account lookup an agent made that was refused for being offchain as a lookup of records is counted', async () => {
    const noted: NameLookupEnding[] = []
    const env: BuiltinEnvironment = { ...envFor({ caller: AGENT }), noteNameLookup: (ending) => { noted.push(ending) } }
    await failure(payTo(payVerifierOf(refused), env))
    await payTo(payVerifierOf(), env)
    expect(noted).toEqual(['refusedOffchain', 'answered'])
  })
})
