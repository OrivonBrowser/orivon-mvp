// What a page gets from the three wallet codes through orivon.use, from a real page in the real shell: ETH_0_1, BTC_0_1 and NOSTR_0_1
// answer from the browser's own Account. Addresses and keys need the group the person allowed; every signature and every
// encryption is asked again on the tab that asked, with the facts decoded from the bytes, and signs only when the person confirms.
// The operation score on a sheet comes from a Web3 Score provider on loopback; the chain is a JSON-RPC fixture; the Account holds the
// published BIP-39 test phrase, so every address and signature below is one a wallet vector knows.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/wallet/e2e/e2e-wallet-codes.test.ts
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Server } from 'node:http'
import { recoverMessageAddress } from 'viem'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { schnorr } from '@noble/curves/secp256k1'
import { hex } from '@scure/base'
import { SigHash, Transaction } from '@scure/btc-signer'
import { verifySimple } from '../../coin-lib/btc/bip322.js'
import { PHRASE, BIP84, BIP86, buildPsbt, MASTER_FINGERPRINT, ownAddress, ownScript } from '../../coin-lib/btc/tests/psbt-fixtures.js'
import { confirmGone, pressConfirm, pressReject, readConfirm, waitConfirm } from '../../../../test/support/confirm-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { runCommand } from '../../../../test/support/auth-support.js'
import { activeTabInfo, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { siteCard } from '../../../../test/support/wallet-page-lists-support.js'
import { startEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import { bucketOf, listen, operationBucketFile } from '../../../../test/web3/score-provider-support.js'
import { askUseTracked, bytesOf, grantCode, hexOf, openSite, runCode, useAnswersOnce, verifierListening } from '../../../../test/integrations/code-support.js'
import { asked as accountAsked } from '../../../../test/integrations/wallet-package-support.js'
import type { AppServer, CodeRun, CodeStep } from '../../../../test/integrations/code-support.js'
import { leaveBitcoinUnprovided, registerBareSite, startAppServer } from '../../../../test/integrations/use-support.js'

const PROVIDER_NAME = 'Fixture provider'
const ETH_ADDRESS_0 = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const BTC_ADDRESS_0 = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'
const TOKEN = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
const RATED_SPENDER = '0x3333333333333333333333333333333333333333'
const UNRATED_SPENDER = '0x4444444444444444444444444444444444444444'
const OUTSIDE = hex.decode('0014' + '11'.repeat(20))

const subject = (address: string): string => `caip10:eip155:1:${address}`
const word = (value: string): string => value.replace(/^0x/, '').padStart(64, '0')
const approve = (spender: string, amount: bigint): string => `095ea7b3${word(spender)}${word(amount.toString(16))}`

let app: ElectronApplication
let chrome: Page
let rpc: RunningEthRpcFixture
let provider: { server: Server, port: number }
const servers: AppServer[] = []

beforeAll(async () => {
  rpc = await startEthRpcFixture()
  const rated = new Map([[subject(TOKEN), 3], [subject(RATED_SPENDER), 3]])
  const files = new Map<string, string>([['/score/provider.json', JSON.stringify({ standard: 'orivon-web3-score/1', name: PROVIDER_NAME, bucketHexChars: 2 })]])
  for (const [id, level] of rated) files.set(`/score/operation/${bucketOf(id)}.json`, operationBucketFile(id, level))
  provider = await listen((req, res) => {
    const body = files.get(req.url ?? '')
    if (body === undefined) res.writeHead(404).end()
    else res.writeHead(200, { 'content-type': 'application/json' }).end(body)
  })
  const launched = await launchShell({
    env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: rpc.url },
    seedProfile: async (dir: string) => {
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': `http://127.0.0.1:${String(provider.port)}/score` } }))
    }
  })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
  await leaveBitcoinUnprovided(app)
}, 120_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await new Promise<void>((resolve) => { provider.server.close(() => { resolve() }); provider.server.closeAllConnections() })
  await rpc.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/**
 * A site holding `groups` of `code`, which asks for exactly those: asking for a group it was not given would draw the question. Its first ask is the wallet's answer (`useAnswersOnce`):
 * a page that asks while the browser reads its Accounts' first lists waits for that read and is given its handle.
 */
async function site (id: string, code: string, groups: readonly string[]): Promise<{ origin: string, server: AppServer, view: Page, groups: readonly string[] }> {
  const opened = await openSite(app, chrome, id, [{ code, groups }])
  servers.push(opened.site)
  expect(await useAnswersOnce(opened.site, opened.view, code, groups), `the wallet answers ${code}`).toBe(true)
  return { origin: opened.site.origin, server: opened.site, view: opened.view, groups }
}

type Sheet = Awaited<ReturnType<typeof readConfirm>>
type Where = Awaited<ReturnType<typeof site>>

/** Waits until the sheet is gone. A sheet that says the Account could not sign is read, then closed with its own button. */
async function leave (sheet: Page): Promise<string | undefined> {
  let failure: string | undefined
  const gone = await waitFor(async () => {
    if (await confirmGone(app)) return true
    const said = await sheet.locator('.cs-failure').textContent({ timeout: 500 }).catch(() => null)
    if (said !== null) {
      failure = said
      await sheet.locator('.cs-close').click({ timeout: 2_000 }).catch(() => {})
    }
    return false
  }, 20_000)
  expect(gone, 'the sheet is gone').toBe(true)
  return failure
}

/** Starts the page's calls, answers the sheet each of them draws as `answers` says, and returns what the page came to with the sheets as read. */
async function ask (where: Where, code: string, steps: readonly CodeStep[], answers: ReadonlyArray<'confirm' | 'reject'>): Promise<{ run: CodeRun, sheets: Sheet[], failures: Array<string | undefined> }> {
  const pending = runCode(where.server, where.view, code, steps, { groups: where.groups })
  const sheets: Sheet[] = []
  const failures: Array<string | undefined> = []
  for (const answer of answers) {
    const sheet = await waitConfirm(app)
    sheets.push(await readConfirm(sheet))
    if (answer === 'confirm') await pressConfirm(sheet)
    else await pressReject(sheet)
    failures.push(await leave(sheet))
  }
  return { run: await pending, sheets, failures }
}

const text = (value: string): { $hex: string } => bytesOf(value)

it('[app:eth-0-1-addresses-need-the-grant] hands a site only the functions of the groups it was given, and answers its own address with no question', async () => {
  const first = await site('eth-addresses', 'ETH_0_1', ['addresses'])
  const run = await runCode(first.server, first.view, 'ETH_0_1', [{ fn: 'getAddresses' }, { fn: 'chainId' }, { fn: 'signMessage', args: [text('hi')] }], { groups: first.groups })
  expect(run.functions).toEqual(['getAddresses', 'chainId'])
  expect(run.steps).toEqual([{ ok: true, value: [ETH_ADDRESS_0] }, { ok: true, value: 1 }, { ok: false, code: 'absent' }])
  expect(await confirmGone(app)).toBe(true)

  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:eth-0-1-sign-message-asks-every-time] draws a sheet on the asking tab for each message, signs after Confirm with the Account\'s key and signs nothing after Reject', async () => {
  const where = await site('eth-message', 'ETH_0_1', ['addresses', 'sign'])
  const message = 'Log in to the exchange at 14:02'
  const confirmed = await ask(where, 'ETH_0_1', [{ fn: 'signMessage', args: [text(message)] }], ['confirm'])
  const [sheet] = confirmed.sheets
  expect(sheet?.asker).toContain(where.origin.replace('http://', ''))
  expect(sheet?.headline).toBe('Sign a message')
  expect(sheet?.payloadRows.join(' ')).toContain(message)
  expect(sheet?.risk).toBe('Medium risk')
  const [signed] = confirmed.run.steps
  expect(signed?.ok).toBe(true)
  const recovered = await recoverMessageAddress({ message, signature: `0x${hexOf((signed as { value: unknown }).value)}` })
  const address = await runCode(where.server, where.view, 'ETH_0_1', [{ fn: 'getAddresses' }], { groups: where.groups })
  expect([recovered]).toEqual((address.steps[0] as { value: string[] }).value)

  const refused = await ask(where, 'ETH_0_1', [{ fn: 'signMessage', args: [text(message)] }], ['reject'])
  expect(refused.run.steps).toEqual([{ ok: false, code: 'denied' }])
  expect(refused.sheets).toHaveLength(1)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

const transaction = (data: string, to = TOKEN): Record<string, unknown> => ({ to, data: { $hex: data }, value: '0x0', nonce: 0, gas: 70_000, maxFeePerGas: '0x77359400', maxPriorityFeePerGas: '0x3b9aca00', chainId: 1 })

it('[app:eth-0-1-sign-transaction-shows-decoded-facts] shows a token approval as who may spend what, and an unlimited one as severe on a sheet that wants two presses', async () => {
  const where = await site('eth-transaction', 'ETH_0_1', ['addresses', 'sign'])
  const limited = await ask(where, 'ETH_0_1', [{ fn: 'signTransaction', args: [transaction(approve(RATED_SPENDER, 1_000_000n))] }], ['confirm'])
  expect(limited.sheets[0]?.risk).toBe('High risk')
  expect(limited.sheets[0]?.headline).toMatch(/spend/i)
  expect(limited.sheets[0]?.payloadRows.join(' ')).toContain('Limit: 1 USDC')
  expect(limited.run.steps[0]).toMatchObject({ ok: true })

  const unlimited = await ask(where, 'ETH_0_1', [{ fn: 'signTransaction', args: [transaction(approve(RATED_SPENDER, (1n << 256n) - 1n))] }], ['reject'])
  expect(unlimited.sheets[0]?.risk).toBe('Severe')
  expect(unlimited.sheets[0]?.confirm).toMatch(/twice/)
  expect(unlimited.run.steps).toEqual([{ ok: false, code: 'denied' }])
}, QA_TEST_TIMEOUT_MS)

it('[app:eth-0-1-sign-shows-the-operation-score] shows the contract\'s level from the chosen provider, and not rated for an approval to a spender, or at a contract, nobody has judged', async () => {
  const where = await site('eth-operation', 'ETH_0_1', ['addresses', 'sign'])
  const rated = await ask(where, 'ETH_0_1', [{ fn: 'signTransaction', args: [transaction(approve(RATED_SPENDER, 5n))] }], ['reject'])
  expect(rated.sheets[0]?.operation).toBe(`Operation L3 (${PROVIDER_NAME})`)
  const unrated = await ask(where, 'ETH_0_1', [{ fn: 'signTransaction', args: [transaction(approve(UNRATED_SPENDER, 5n))] }], ['reject'])
  expect(unrated.sheets[0]?.operation).toBe('Operation not rated')
  const unratedContract = await ask(where, 'ETH_0_1', [{ fn: 'signTransaction', args: [transaction(approve(RATED_SPENDER, 5n), UNRATED_SPENDER)] }], ['reject'])
  expect(unratedContract.sheets[0]?.operation).toBe('Operation not rated')
}, QA_TEST_TIMEOUT_MS)

const spend = { script: ownScript(BIP84(0), 'p2wpkh'), amount: 100_000n, path: BIP84(0), fingerprint: MASTER_FINGERPRINT }
const payment = (proof: boolean): string => hex.encode(buildPsbt([{ ...spend, proof }], [{ script: OUTSIDE, amount: 90_000n }, { script: ownScript(BIP84(0, 1), 'p2wpkh'), amount: 9_000n, path: BIP84(0, 1) }]).bytes)

it('[app:btc-0-1-builds-and-signs-a-psbt] signs a payment whose input carries the transaction that proves its amount, and refuses the same input without one', async () => {
  const where = await site('btc-psbt', 'BTC_0_1', ['addresses', 'sign'])
  const listed = await runCode(where.server, where.view, 'BTC_0_1', [{ fn: 'getAddresses' }], { groups: where.groups })
  expect(listed.steps).toEqual([{ ok: true, value: [BTC_ADDRESS_0] }])

  const proven = await ask(where, 'BTC_0_1', [{ fn: 'signTransaction', args: [{ $hex: payment(true) }] }], ['confirm'])
  const shown = `${proven.sheets[0]?.headline ?? ''} ${proven.sheets[0]?.payloadRows.join(' ') ?? ''}`
  expect(shown).toContain('0.0009 BTC')
  expect(shown).toContain('0.00009 BTC comes back to you')
  const signed = (proven.run.steps[0] as { value: { txHex: string | null } }).value
  expect(signed.txHex).toMatch(/^[0-9a-f]+$/)

  const unproven = await ask(where, 'BTC_0_1', [{ fn: 'signTransaction', args: [{ $hex: payment(false) }] }], ['confirm'])
  expect(unproven.sheets[0]?.risk).toBe('Severe')
  expect(unproven.failures[0]).toMatch(/could not sign/)
  expect(unproven.run.steps).toEqual([{ ok: false, code: 'unavailable' }])
}, QA_TEST_TIMEOUT_MS)

const TAPROOT_ADDRESS = ownAddress(BIP86(0), 'p2tr')
const TAPROOT_SCRIPT = ownScript(BIP86(0), 'p2tr')
const taprootPayment = buildPsbt(
  [{ script: TAPROOT_SCRIPT, amount: 100_000n, path: BIP86(0), kind: 'p2tr', fingerprint: MASTER_FINGERPRINT, proof: true }],
  [{ script: OUTSIDE, amount: 90_000n }, { script: ownScript(BIP86(0, 1), 'p2tr'), amount: 9_000n }]
).bytes

/** Moves the site to the Taproot list as the person does it, on its card in the wallet page's Connections, and goes back to the site's tab. */
async function moveToTaproot (where: Where): Promise<void> {
  const back = (await activeTabInfo(chrome)).activeId
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('wallet', '/connections') })
  const shown = (): Page | undefined => app.windows().find((window) => window.url() === 'orivon://wallet/connections' && !window.isClosed())
  expect(await waitFor(() => shown() !== undefined), 'the wallet page opened').toBe(true)
  const card = siteCard(shown() as Page, where.origin)
  await card.locator('select').selectOption({ label: 'Bitcoin Taproot (bc1p)' })
  expect(await waitFor(async () => (await card.locator('.addr').textContent())?.startsWith('bc1p') === true), 'the site was moved to its Taproot address').toBe(true)
  await runCommand(chrome, 'tab.close')
  expect(await waitFor(async () => (await activeTabInfo(chrome)).activeId === back), 'the site is in front again').toBe(true)
}

it('[app:btc-0-1-signs-from-a-taproot-address] has a payment and a message signed for a site the person moved to a Taproot address, each by the key of that address', async () => {
  const where = await site('btc-taproot', 'BTC_0_1', ['addresses', 'sign'])
  await moveToTaproot(where)
  const listed = await runCode(where.server, where.view, 'BTC_0_1', [{ fn: 'getAddresses' }], { groups: where.groups })
  expect(listed.steps).toEqual([{ ok: true, value: [TAPROOT_ADDRESS] }])

  const paid = await ask(where, 'BTC_0_1', [{ fn: 'signTransaction', args: [{ $hex: hex.encode(taprootPayment) }] }], ['confirm'])
  expect(`${paid.sheets[0]?.headline ?? ''} ${paid.sheets[0]?.payloadRows.join(' ') ?? ''}`).toContain('0.00009 BTC comes back to you')
  expect(paid.failures).toEqual([undefined])
  const { txHex } = (paid.run.steps[0] as { value: { txHex: string } }).value
  const [signature] = Transaction.fromRaw(hex.decode(txHex), { allowUnknownOutputs: true }).getInput(0).finalScriptWitness ?? []
  // What the network checks: a BIP-340 signature of the whole payment by the key the output script names.
  const digest = Transaction.fromPSBT(taprootPayment, { allowUnknownOutputs: true }).preimageWitnessV1(0, [TAPROOT_SCRIPT], SigHash.DEFAULT, [100_000n])
  expect(schnorr.verify(signature as Uint8Array, digest, TAPROOT_SCRIPT.subarray(2))).toBe(true)

  const words = 'Prove that you hold this address'
  const proved = await ask(where, 'BTC_0_1', [{ fn: 'signMessage', args: [words] }], ['confirm'])
  expect(proved.sheets[0]?.payloadRows.join(' ')).toContain(words)
  const proof = (proved.run.steps[0] as { value: string }).value
  const holds = (said: string): boolean => verifySimple(TAPROOT_ADDRESS, new TextEncoder().encode(said), proof)
  expect([holds(words), holds(`${words}.`)]).toEqual([true, false])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

const event = (content: string) => ({ createdAt: 1_700_000_000, kind: 1, tags: [], content })

it('[app:nostr-0-1-signs-an-event-after-confirm] answers a public key derived for the site and signs an event only after Confirm', async () => {
  const where = await site('nostr-event', 'NOSTR_0_1', ['public-key', 'sign'])
  const key = await runCode(where.server, where.view, 'NOSTR_0_1', [{ fn: 'getPublicKey' }], { groups: where.groups })
  const own = (key.steps[0] as { value: { hex: string, npub: string } }).value
  expect(own.hex).toMatch(/^[0-9a-f]{64}$/)
  expect(own.npub).toMatch(/^npub1/)

  const signed = await ask(where, 'NOSTR_0_1', [{ fn: 'signEvent', args: [event('hello nostr')] }], ['confirm'])
  expect(signed.sheets[0]?.risk).toBe('Low risk')
  expect(`${signed.sheets[0]?.headline ?? ''} ${signed.sheets[0]?.payloadRows.join(' ') ?? ''}`).toContain('hello nostr')
  expect(signed.run.steps[0]).toMatchObject({ ok: true, value: { pubkey: own.hex, content: 'hello nostr' } })

  const refused = await ask(where, 'NOSTR_0_1', [{ fn: 'signEvent', args: [event('hello nostr')] }], ['reject'])
  expect(refused.run.steps).toEqual([{ ok: false, code: 'denied' }])
}, QA_TEST_TIMEOUT_MS)

it('[app:nostr-0-1-encrypts-with-nip44] encrypts and decrypts only after Confirm on a high-risk sheet that names the recipient and never shows the plaintext it is about to reveal', async () => {
  const where = await site('nostr-cipher', 'NOSTR_0_1', ['public-key', 'encrypt'])
  const key = await runCode(where.server, where.view, 'NOSTR_0_1', [{ fn: 'getPublicKey' }], { groups: where.groups })
  const own = (key.steps[0] as { value: { hex: string } }).value.hex
  const secret = 'a note only I can read'

  const sealed = await ask(where, 'NOSTR_0_1', [{ fn: 'nip44Encrypt', args: [own, secret] }], ['confirm'])
  expect(sealed.sheets[0]?.risk).toBe('High risk')
  expect(sealed.sheets[0]?.headline).not.toContain(secret)
  expect(sealed.sheets[0]?.payloadRows.join(' ')).toContain(secret)
  expect(sealed.sheets[0]?.headline).toContain('npub1')
  const payload = (sealed.run.steps[0] as { value: string }).value
  expect(payload).not.toContain(secret)

  const opened = await ask(where, 'NOSTR_0_1', [{ fn: 'nip44Decrypt', args: [own, payload] }], ['confirm'])
  expect(opened.run.steps).toEqual([{ ok: true, value: secret }])
  expect(JSON.stringify(opened.sheets[0])).not.toContain(secret)
}, QA_TEST_TIMEOUT_MS)

/**
 * Launches a browser that holds no Account, as `launch` says (the wallet package's Account is listed and has nothing to seal a phrase under: a launch that gave it a phrase, or a keyring to seal
 * one under, would have its first run make an account), checks that it holds nothing, and asks for the three wallet codes: each is answered `null` once the person allows them, and nothing is
 * drawn to sign.
 */
async function askWalletCodesWithNoAccount (launch: Parameters<typeof launchShell>[0], id: string): Promise<void> {
  await closeElectron(app).catch(() => {})
  const bare = await launchShell(launch)
  app = bare.app
  chrome = bare.chrome
  try {
    let listed: unknown
    const none = await waitFor(async () => {
      listed = await accountAsked(app, 'accountList')
      return !Array.isArray(listed) || listed.length === 0
    })
    expect(none, `the browser holds no account (accountList answered ${JSON.stringify(listed)})`).toBe(true)
    await stubNativeDialogs(app)
    const server = await startAppServer()
    servers.push(server)
    await registerBareSite(app, server.origin, id)
    const view = await visit(app, chrome, `${server.origin}/`)
    const asked = askUseTracked(server, view, ['ETH_0_1', 'BTC_0_1', 'NOSTR_0_1'])
    await waitQuestion(app)
    await answerQuestion(app, 'Allow on this site')
    expect(await asked.outcome).toEqual({ handles: [null, null, null] })
    expect(await confirmGone(app)).toBe(true)
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await closeElectron(app).catch(() => {})
  }
}

it('[app:wallet-code-null-without-an-account] a browser with no Account answers null for the wallet codes after Allow, and asks nothing to sign', async () => {
  await askWalletCodesWithNoAccount({ env: { ORIVON_TEST_WALLET_MNEMONIC: '' }}, 'wallet-null')
}, QA_TEST_TIMEOUT_MS * 2)

/** What a page that asks for the three wallet codes as its own script loads is given, each as the names on its handle, or `null`, kept in `__askedAtLoad` for the spec to read. */
const ASKS_AT_LOAD = `(async () => {
  const asked = [['ETH_0_1', ['addresses']], ['BTC_0_1', ['addresses']], ['NOSTR_0_1', ['public-key']]]
  window.__askedAtLoad = await Promise.all(asked.map(async ([code, groups]) => {
    try {
      const handle = await window.orivon.use(code, { groups })
      return handle === null ? null : Object.keys(handle).filter((name) => name !== 'code')
    } catch (error) {
      return { error: String(error && error.code ? error.code : error) }
    }
  }))
})()`

it('[app:wallet-code-asked-at-start-waits-for-the-first-read] hands a page that asks for each wallet code as its script loads, right after the browser started, its handle and not null, with no second ask', async () => {
  await closeElectron(app).catch(() => {})
  const fresh = await launchShell({ env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: rpc.url } })
  app = fresh.app
  chrome = fresh.chrome
  await stubNativeDialogs(app)
  const server = await startAppServer({
    '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>asks at load</title><script src="/asks-at-load.js"></script>' },
    '/asks-at-load.js': { type: 'text/javascript', body: ASKS_AT_LOAD }
  })
  servers.push(server)
  await registerBareSite(app, server.origin, 'wallet-at-start')
  await grantCode(app, server.origin, 'ETH_0_1', ['addresses'])
  await grantCode(app, server.origin, 'BTC_0_1', ['addresses'])
  await grantCode(app, server.origin, 'NOSTR_0_1', ['public-key'])
  const view = await visit(app, chrome, `${server.origin}/`)
  await view.waitForFunction(() => (window as unknown as Record<string, unknown>)['__askedAtLoad'] !== undefined, undefined, { timeout: 60_000, polling: 50 })
  const [eth, btc, nostr] = await view.evaluate(() => (window as unknown as Record<string, unknown>)['__askedAtLoad']) as Array<readonly string[] | null | { readonly error: string }>
  expect(eth, 'ETH_0_1 asked at load').toEqual(expect.arrayContaining(['getAddresses']))
  expect(btc, 'BTC_0_1 asked at load').toEqual(expect.arrayContaining(['getAddresses']))
  expect(nostr, 'NOSTR_0_1 asked at load').toEqual(expect.arrayContaining(['getPublicKey']))
  expect(await confirmGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
