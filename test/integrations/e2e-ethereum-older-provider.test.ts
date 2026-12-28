// A page written for an injected provider of old: it waits with `once`, connects with `enable`, reads `selectedAddress` and signs with `sendAsync`; and a page that uses EIP-1193 alone,
// on the same provider. The Account and the Crypto are the fixtures of `e2e-ethereum-provider.test.ts`; the chain is a JSON-RPC fixture.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ethereum-older-provider.test.ts
import { getAddress, recoverMessageAddress } from 'viem'
import type { Hex } from 'viem'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import { confirmGone, pressConfirm, waitConfirm } from '../support/confirm-support.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { noNativeDialogs, questionGone, stubNativeDialogs } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { installEthCrypto } from './eth-crypto-support.js'
import { allowOnThisSite, request } from './ethereum-support.js'
import type { Dapp } from './ethereum-support.js'
import { WAIT_ORIGIN, WAIT_PRINCIPAL, allowWithAccount, installFrom, launchAccountRig } from './third-party-account-support.js'
import type { AccountRun } from './third-party-account-support.js'
import { DEVICE_ADDRESS, askedOne, deviceSignsOne, giveDeviceKey } from './third-party-account-series-support.js'
import { startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

const ADDRESS = getAddress(DEVICE_ADDRESS)

let run: AccountRun
let app: ElectronApplication
let chrome: Page
let rpc: RunningEthRpcFixture
const servers: AppServer[] = []

beforeAll(async () => {
  rpc = await startEthRpcFixture()
  run = await launchAccountRig({ ethCrypto: true, noBuildAccount: true, env: { ORIVON_TEST_ETH_RPC: rpc.url } })
  app = run.app
  chrome = run.chrome
  await stubNativeDialogs(app)
  const installed = await installFrom(app, WAIT_ORIGIN, ['keys'])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
  await giveDeviceKey(app, WAIT_PRINCIPAL)
  await installEthCrypto(app, chrome)
}, 180_000)

afterAll(async () => {
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await run?.close().catch(() => {})
  await rpc?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The page's first script, as a library of old writes it: it reads what is there before anything is asked, and listens. */
const FIRST_SCRIPT = `
const eth = window.ethereum
window.__events = []
window.__first = { selectedAddress: eth.selectedAddress, chainId: eth.chainId, isConnected: eth.isConnected() }
eth.once('connect', (info) => { window.__events.push(['connect', info.chainId]) })
eth.once('accountsChanged', (accounts) => { window.__events.push(['once', accounts.length]) })
eth.on('accountsChanged', (accounts) => { window.__events.push(['on', accounts.length]) })
eth.on('notification', () => {})
`

async function dapp (): Promise<Dapp> {
  const server = await startAppServer({
    '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>dapp</title><script src="/first.js"></script><body>dapp</body>' },
    '/first.js': { type: 'text/javascript', body: FIRST_SCRIPT }
  })
  servers.push(server)
  return { server, view: await visit(app, chrome, `${server.origin}/`) }
}

interface Read { readonly selectedAddress: string | null, readonly chainId: string | null, readonly networkVersion: string | null }
const events = async (where: Dapp): Promise<unknown[]> => await where.view.evaluate(() => (window as unknown as { __events: unknown[] }).__events)
const values = async (where: Dapp): Promise<Read> => await pageCall(where.server, where.view, () => {
  const { selectedAddress, chainId, networkVersion } = (window as unknown as { ethereum: Read }).ethereum
  return { selectedAddress, chainId, networkVersion }
})

it('[app:ethereum-provider-serves-an-old-page] is read null at first and then the chain, says connect once, and after enable the address, which sendAsync signs with', async () => {
  const where = await dapp()
  expect(await where.view.evaluate(() => (window as unknown as { __first: unknown }).__first)).toEqual({ selectedAddress: null, chainId: null, isConnected: true })

  expect(await waitFor(async () => (await values(where)).chainId === '0x1')).toBe(true)
  expect(await values(where)).toEqual({ selectedAddress: null, chainId: '0x1', networkVersion: '1' })
  expect(await events(where)).toContainEqual(['connect', '0x1'])
  expect(await questionGone(app), 'what is read at once asks nothing').toBe(true)

  const enabling = pageCall(where.server, where.view, async () => await (window as unknown as { ethereum: { enable: () => Promise<string[]> } }).ethereum.enable())
  await allowWithAccount(app)
  expect(await enabling).toEqual([ADDRESS])
  expect((await values(where)).selectedAddress).toBe(ADDRESS)
  expect(await events(where)).toContainEqual(['once', 1])
  expect(await events(where)).toContainEqual(['on', 1])

  const message = 'Sign in the old way'
  const askedBefore = (await askedOne(app, WAIT_PRINCIPAL)).length
  const signing = pageCall(where.server, where.view, async (call: { data: string, address: string }) => await new Promise((resolve) => {
    const eth = (window as unknown as { ethereum: { sendAsync: (payload: unknown, callback: (error: unknown, response: unknown) => void) => void } }).ethereum
    eth.sendAsync({ id: 9, method: 'personal_sign', params: [call.data, call.address] }, (error, response) => { resolve({ error: error === null ? null : String(error), response }) })
  }), { data: `0x${Buffer.from(message).toString('hex')}`, address: ADDRESS })
  await allowOnThisSite(app)
  await pressConfirm(await waitConfirm(app))
  await deviceSignsOne(app, WAIT_PRINCIPAL, askedBefore)
  const signed = await signing as { error: string | null, response: { id: number, jsonrpc: string, result: Hex } }
  expect(signed.error).toBeNull()
  expect(signed.response).toMatchObject({ id: 9, jsonrpc: '2.0' })
  expect(await recoverMessageAddress({ message, signature: signed.response.result })).toBe(ADDRESS)

  expect(await request(where, 'wallet_revokePermissions', [{ eth_accounts: {} }])).toEqual({ ok: true, result: null })
  expect((await values(where)).selectedAddress).toBeNull()
  expect(await events(where)).toContainEqual(['on', 0])
  expect(await events(where), 'once hears the first change only').not.toContainEqual(['once', 0])
  expect(await confirmGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:ethereum-provider-serves-an-old-page] answers a page of EIP-1193 alone as before', async () => {
  const where = await dapp()
  expect(await request(where, 'eth_accounts')).toEqual({ ok: true, result: [] })
  expect(await request(where, 'eth_chainId')).toEqual({ ok: true, result: '0x1' })
  const connecting = request(where, 'eth_requestAccounts')
  await allowWithAccount(app)
  expect(await connecting).toEqual({ ok: true, result: [ADDRESS] })
  expect(await request(where, 'eth_accounts')).toEqual({ ok: true, result: [ADDRESS] })
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
