import { describe, expect, it } from 'vitest'
import { topLevel } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { confirmedModuleJson } from '../../../standards/tests/module-fixture.js'
import type { AskConfirmEachCall, ConfirmVerdict } from '../router-types.js'
import { createStandardRouter, type CodeProvider } from '../standard-router.js'

const SITE = 'https://alpha.eth'
const CODE = 'FIXTURE_PUBLISH_0_1'
const never = new AbortController().signal

/** The fixture's `announce`, with a result that says its refusals as a verdict. */
function verdictModule (): StandardModule {
  const json = confirmedModuleJson() as Record<string, any>
  json.functions.announce.result = {
    kind: 'object',
    fields: { verdict: { kind: 'enum', values: ['ok', 'exclude', 'declined'] }, paths: { kind: 'array', maxItems: 100, items: { kind: 'string', maxLength: 1024 } } },
    optional: ['paths']
  }
  return json as StandardModule
}

function node (): CodeProvider & { calls: string[] } {
  const calls: string[] = []
  return { id: 'node', name: 'node', where: 'this computer', codes: [CODE], calls, async call (_code, fn) { calls.push(fn); return { verdict: 'ok' } } }
}

function build (modules: StandardModule[], provider: CodeProvider, verdict: ConfirmVerdict) {
  const ask: AskConfirmEachCall = async () => verdict
  return createStandardRouter({ registry: createStandardRegistry(modules).asView(), providers: { providersFor: () => [provider], coreFor: () => [] }, now: Date.now, confirmEach: () => ask })
}

const call = () => ({ ...topLevel(SITE, Date.now(), 10_000, undefined, 7), code: CODE, fn: 'announce', args: ['bafy-one'] })

describe('a refusal the gate answers as a verdict', () => {
  it('ends the call with that value, and asks no provider', async () => {
    const provider = node()
    const router = build([verdictModule()], provider, { answer: { verdict: 'exclude', paths: ['.env'] } })
    await expect(router.call(call(), never)).resolves.toEqual({ verdict: 'exclude', paths: ['.env'] })
    expect(provider.calls).toEqual([])
  })

  it('refuses a verdict the standard\'s result does not allow, as unavailable and never as an answer', async () => {
    const provider = node()
    const router = build([verdictModule()], provider, { answer: { verdict: 'a word the standard does not have' } })
    await expect(router.call(call(), never)).rejects.toMatchObject({ code: 'unavailable' })
    expect(provider.calls).toEqual([])
  })

  it('still refuses a plain No as denied where the function has no verdict to say it with', async () => {
    const router = build([confirmedModuleJson() as StandardModule], node(), 'declined')
    await expect(router.call(call(), never)).rejects.toMatchObject({ code: 'denied' })
  })
})
