import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { ORIGIN, resolverDeclaration } from '../../integrations/tests/support.js'
import { PRINCIPAL, setup } from './hosted-fakes.js'
import type { SetupOptions } from './hosted-fakes.js'

const NAMES = 'NAMES_0_1'
const ETH = 'ETH_NET_0_1'
const transaction = { to: '0xeeeeeeee14d718c2b47d9923deab1335e144eeee' }
const resolver: NonNullable<SetupOptions['mine']> = { declaration: { ...resolverDeclaration('mine', ['.eth']), uses: [{ code: ETH, why: 'it reads the chain a name is kept on' }] }, key: '.eth' }

/** The options a host following a lookup asks the broker to authorize: once while it answers a name's call, and once asking on its own behalf. */
async function asked (options: SetupOptions): Promise<unknown[]> {
  const authorizedArgs: unknown[][] = []
  const { hosted, doc, observers } = setup({ ...options, authorized: true, authorizedArgs, mine: resolver })
  observers[0]?.(PRINCIPAL, doc.adapter)
  doc.deliver({ type: 'ready', provides: [NAMES] })
  const channel = await hosted.hub.channelFor(PRINCIPAL)
  const deadlineAt = Date.now() + 10_000
  const serving = channel.call({ code: NAMES, fn: 'resolve', args: ['a.eth'], depth: 1, deadlineAt, signal: new AbortController().signal, serves: { caller: 'https://asker.test', depth: 1, deadlineAt } })
  serving.catch(() => {})
  await new Promise((resolve) => setTimeout(resolve, 0))
  const id = (doc.sent.find((message) => (message as { type?: string }).type === 'call') as { id: number } | undefined)?.id
  doc.deliver({ type: 'call-code', id: 90, code: ETH, fn: 'call', args: [transaction, '0x10', { ccipRead: true }], serving: id })
  doc.deliver({ type: 'call-code', id: 91, code: ETH, fn: 'call', args: [transaction, '0x10', { ccipRead: true }] })
  await new Promise((resolve) => setTimeout(resolve, 0))
  return authorizedArgs.map((args) => (args[2] as { ccipRead: boolean }).ccipRead)
}

describe('which hosted name resolver may ask a node to follow an offchain lookup', () => {
  it('is the one whose origin the build\'s own list pairs with a package, while it answers a call; its call on its own behalf is handed false', async () => {
    expect(await asked({ listed: ORIGIN })).toEqual([true, false])
  })

  it('is no installed resolver, however it names the option and whatever it provides', async () => {
    expect(await asked({})).toEqual([false, false])
    expect(await asked({ listed: 'https://other.example' })).toEqual([false, false])
    expect(PRINCIPAL).toBe(integrationPrincipal(ORIGIN, 'mine'))
  })
})
