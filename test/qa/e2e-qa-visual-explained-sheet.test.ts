// Visual QA of the confirmation sheet of a contract call a Web3 Score provider explains: the provider's words in a frame of their
// own under its name, and for a call that makes others the sentence of each, in a window with room and in a tight one, in light and in dark, audited, compared with a machine-local pixel
// baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). The sheet is made by the
// Wallet System's own pure readers from the bytes of a real transaction, so what is drawn is what a person would be shown.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { hexToBytes } from '@noble/hashes/utils.js'
import { encodeFunctionData, getAddress, parseAbi, serializeTransaction, toFunctionSelector } from 'viem'
import type { ScoreFunction } from '../../src/trust/operation-functions.js'
import { afterAll, expect, it } from 'vitest'
import type { ConfirmSpec } from '../../src/main/shell/confirm-sheet/confirm-spec.js'
import { factsFromLine, withWarnings } from '../../src/main/wallet/confirm-facts.js'
import { applyWords, wordsFor } from '../../src/packages/wallet/eth/told/call-words.js'
import { decodeEth } from '../../src/packages/coin-lib/eth/eth-decoder.js'
import { shortAddress } from '../../src/packages/coin-lib/eth/eth-facts.js'
import { ethPayload } from '../../src/packages/coin-lib/sign-payloads/eth.js'
import { screenEth } from '../../src/packages/wallet/eth/risk.js'
import { askConfirm, finishConfirm, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { runPhase } from '../support/e2e-helpers.js'
import { captureState, checkState, prepareWindow, type Rect } from '../support/qa-visual.js'
import { popoverShown, waitFor } from '../support/smoke-helpers.mjs'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

const servers: FixtureServer[] = []
afterAll(async () => {
  for (const server of servers) await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The address text of the fixture page: its port changes on every run. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }

const PAGE = `<!doctype html><meta charset="utf-8"><title>Fixture registry</title>
<body style="margin:0;font:16px sans-serif;background:#f4f1ea;color:#222"><h1 style="padding:24px">Fixture registry</h1><p style="padding:0 24px">Pick a name to register.</p>
<div style="margin:24px;padding:24px;background:#fff;border:1px solid #ccc;width:420px">qaregister.v1.example.eth</div></body>`

const PROVIDER = 'Fixture provider'
const SIGNER = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const REGISTRAR = getAddress('0x27264c6ae4ec65fd14c0fb55c2dc71eaa8956cb4')
const RESOLVER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const HEADLINE = `Contract call to ${shortAddress(REGISTRAR)}`
const SECRET = `0x8c1f${'00'.repeat(28)}02de`
const SIGNATURE = 'register(string,address,address,bytes32)'
const ASKING = 'https://registry.example'

const COPY = getAddress('0x6666666666666666666666666666666666666666')
const MULTICALL_SIGNATURE = 'multicall(bytes[])'
const SET_ADDRESS_SIGNATURE = 'setAddress(bytes,address)'
const SET_TEXT_SIGNATURE = 'setText(bytes,string,string)'

const REGISTER: ScoreFunction = {
  selector: toFunctionSelector(SIGNATURE),
  signature: SIGNATURE,
  params: ['label', 'owner', 'resolver', 'secret'],
  does: 'Buy {label}.v1.example.eth for good for {owner}, paying its fixed price',
  note: 'Takes the price from the allowance you gave.',
  movesValue: true,
  grantsPower: false
}
const MULTICALL: ScoreFunction = { selector: toFunctionSelector(MULTICALL_SIGNATURE), signature: MULTICALL_SIGNATURE, params: ['data'], does: 'Runs several calls in one', movesValue: false, grantsPower: false, calls: 'data' }
const SET_ADDRESS: ScoreFunction = { selector: toFunctionSelector(SET_ADDRESS_SIGNATURE), signature: SET_ADDRESS_SIGNATURE, params: ['name', 'to'], does: 'Points {name} at {to}', movesValue: false, grantsPower: false, show: { name: 'dns-name' } }
const SET_TEXT: ScoreFunction = { selector: toFunctionSelector(SET_TEXT_SIGNATURE), signature: SET_TEXT_SIGNATURE, params: ['name', 'key', 'value'], does: 'Sets {key} of {name} to {value}', movesValue: false, grantsPower: true, show: { name: 'dns-name' } }

const wire = (name: string): string => `0x${[...name.split('.').flatMap((label) => [label.length.toString(16).padStart(2, '0'), Buffer.from(label).toString('hex')]), '00'].join('')}`
const REGISTER_DATA = encodeFunctionData({ abi: parseAbi([`function ${SIGNATURE}`]), args: ['qaregister', SIGNER, RESOLVER, SECRET] } as never)
const MULTICALL_DATA = encodeFunctionData({
  abi: parseAbi([`function ${MULTICALL_SIGNATURE}`]),
  args: [[
    encodeFunctionData({ abi: parseAbi([`function ${SET_ADDRESS_SIGNATURE}`]), args: [wire('qaregister.v1.example.eth'), SIGNER] } as never),
    encodeFunctionData({ abi: parseAbi([`function ${SET_TEXT_SIGNATURE}`]), args: [wire('qaregister.v1.example.eth'), 'url', 'https://qaregister.example'] } as never)
  ]]
} as never)

/** The sheet the Wallet System draws for a call to a contract none of its readers claimed, whose function the provider explains: made by its own readers from the transaction's bytes. */
function explainedSpec (to: string, data: string, functions: readonly ScoreFunction[]): ConfirmSpec {
  const transaction = serializeTransaction({ type: 'eip1559', chainId: 1, nonce: 11_626, maxFeePerGas: 4_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n, gas: 106_000n, to: to as `0x${string}`, data: data as `0x${string}` })
  const payload = ethPayload('eth-transaction', hexToBytes(transaction.slice(2)))
  const screening = screenEth('eth-transaction', payload, ASKING)
  if (screening === null) throw new Error('the request was not read')
  if (screening.contract === undefined || screening.call === undefined) throw new Error('the transaction was not read as a call to an unclaimed contract')
  const words = wordsFor({ functions: [{ by: PROVIDER, functions }], contract: screening.contract.address, chainId: 1, data: screening.call.data, signer: SIGNER })
  if (words.kind !== 'explained') throw new Error(`the provider's words were not used (${words.why})`)
  return {
    asker: { kind: 'site', origin: ASKING, scoreLevel: 2, provider: PROVIDER },
    verb: 'sign a transaction',
    code: 'ETH_0_1',
    facts: applyWords(withWarnings(factsFromLine(decodeEth(payload) ?? '', 'parts'), screening.warnings), words),
    operationScore: { level: 3, provider: PROVIDER },
    risk: screening.risk,
    body: { kind: 'shell' },
    explained: words.explained
  }
}

const ROOMY = (ground: string, pill: string, tag: string): string => `The page "Fixture registry" is dimmed under a translucent wash that stops at the address bar and the tab strip. On it, one sheet centred in the tab area${ground}. Header: a round grey letter mark "R", the bold origin "https://registry.example", an orange shield badge "L2 · Fixture provider", the line "asks you to sign a transaction" and, at the right, "Operation L3 (Fixture provider)". Under it the facts strip with a red stripe on its left edge: the bold headline "Contract call to 0x2726...6Cb4" with ${pill} "High risk" at its right, then the rows Network "Ethereum (1)", To (the whole address) and Fee "up to 0.000424 ETH". Then one framed block with a thin solid border and the small grey capitals "FIXTURE PROVIDER EXPLAINS", the function "register(label, owner, resolver, secret)" in a monospace face, the sentence "Buy qaregister.v1.example.eth for good for 0x9858...da94 (you), paying its fixed price" with its two values in monospace on a faintly tinted ground, the four parameters wrapped onto a few rows (label qaregister, owner the whole address 0x9858EfFD232B4033E47d90003D41EC34EcaEda94 (you), resolver the whole address 0x70997970C51812dc3A010C7d01b50e0d17dc79C8, secret all 64 hex digits from 0x8c1f to 02de, each name dim and monospace) and ${tag} "Moves value". Under the block a dashed box "FROM THE REQUEST" holds "Nonce 11626", and no row says Data. Below the strip DETAILS lists Asked by, Through and "What Fixture provider says  Takes the price from the allowance you gave."; the footer says "Only Reject and Sign here answer" beside the buttons Reject and "Sign (press twice)". Nothing is cut or overlaps.`
const TIGHT = (dark: boolean): string => `The same page and wash in a 500 by 400 window${dark ? ', in the dark scheme' : ''}. The sheet fills the tab area and scrolls as one (a thin scrollbar at its right edge): the header shows the origin, the badge on a line of its own and the operation line wrapped, then "asks you to sign a transaction", then the facts strip with its stripe, the headline "Contract call to 0x2726...6Cb4" and the "High risk" pill, the rows Network, To (the address wraps onto a second line) and Fee, and the top of the framed block "FIXTURE PROVIDER EXPLAINS" with the function and the first lines of the sentence. The block has no row of parameters: they are rows of the request's box lower in the scroll, past the fold. Text is ${dark ? 'light on a dark ground' : 'dark on a light ground'} and nothing overlaps.`

const CALLS = (ground: string, pill: string, tag: string): string => `The page "Fixture registry" is dimmed under a translucent wash that stops at the address bar and the tab strip. On it, one sheet centred in the tab area${ground}. Header: a round grey letter mark "R", the bold origin "https://registry.example", an orange shield badge "L2 · Fixture provider", the line "asks you to sign a transaction" and, at the right, "Operation L3 (Fixture provider)". Under it the facts strip with a red stripe on its left edge: the bold headline "Contract call to 0x6666...6666" with ${pill} "High risk" at its right, then the rows Network "Ethereum (1)", To (the whole address) and Fee. Then one framed block with a thin solid border and the small grey capitals "FIXTURE PROVIDER EXPLAINS", the function "multicall(data)" in a monospace face, the sentence "Runs several calls in one", a bulleted list of two lines inside the same frame, "Points qaregister.v1.example.eth at 0x9858EfFD232B4033E47d90003D41EC34EcaEda94 (you)" (the address whole) and "Sets url of qaregister.v1.example.eth to https://qaregister.example" (the name, the address, the key and the text are values in monospace on a faintly tinted ground), one row with the parameter "data 2 items" and ${tag} "Grants power". Nothing is cut or overlaps.`

const EXPECTED: Record<'light' | 'dark', { roomy: string, tight: string, calls: string }> = {
  light: { roomy: ROOMY('', 'a pink pill', 'an amber pill'), tight: TIGHT(false), calls: CALLS('', 'a pink pill', 'an amber pill') },
  dark: { roomy: ROOMY(' in the dark scheme, a dark grey card with light text', 'a dark red pill', 'a dark amber pill'), tight: TIGHT(true), calls: CALLS(' in the dark scheme, a dark grey card with light text', 'a dark red pill', 'a dark amber pill') }
}

for (const scheme of SCHEMES) {
  it(`the confirmation sheet frames a provider's explanation of a contract call, with room and in a tight window (${scheme})`, async () => {
    const server = await startServer((_request, response) => { html(response, PAGE) })
    servers.push(server)
    const { app, chrome } = await launchShell({ scheme })
    try {
      await visit(app, chrome, `${server.origin}/`)
      await runPhase('visual states of the confirmation sheet of an explained call', async (check) => {
        const registers = (): ConfirmSpec => explainedSpec(REGISTRAR, REGISTER_DATA, [REGISTER])
        const multicall = (): ConfirmSpec => explainedSpec(COPY, MULTICALL_DATA, [MULTICALL, SET_ADDRESS, SET_TEXT])
        const shapes: Array<{ name: string, size: { width: number, height: number }, expected: string, scroll: 'forbid' | 'allow', spec: () => ConfirmSpec, headline: string, framed: (read: Awaited<ReturnType<typeof readConfirm>>) => boolean }> = [
          { name: `confirm-sheet-explained-${scheme}`, size: { width: 1280, height: 800 }, expected: EXPECTED[scheme].roomy, scroll: 'forbid', spec: registers, headline: HEADLINE, framed: (read) => read.explain?.does.includes('(you)') === true && read.explain.tags.join() === 'Moves value' },
          { name: `confirm-sheet-explained-tight-${scheme}`, size: { width: 500, height: 400 }, expected: EXPECTED[scheme].tight, scroll: 'allow', spec: registers, headline: HEADLINE, framed: (read) => read.explain?.does.includes('(you)') === true && read.explain.tags.join() === 'Moves value' },
          { name: `confirm-sheet-explained-calls-${scheme}`, size: { width: 1280, height: 800 }, expected: EXPECTED[scheme].calls, scroll: 'forbid', spec: multicall, headline: `Contract call to ${shortAddress(COPY)}`, framed: (read) => read.explain?.items.length === 2 && read.explain.items.join(' | ').includes('qaregister.v1.example.eth') && read.explain.tags.join() === 'Grants power' }
        ]
        for (const shape of shapes) {
          await prepareWindow(app, shape.size)
          const n = await askConfirm(app, shape.spec())
          const sheet = await waitConfirm(app)
          const read = await readConfirm(sheet)
          check(`${shape.name}: the sheet and its wash are on screen`, await waitFor(async () => await popoverShown(app, 'overlay=confirm-cover')) && read.headline === shape.headline)
          check(`${shape.name}: the provider's words are framed under its name`, read.explain?.caption === `${PROVIDER} explains` && shape.framed(read))
          check(`${shape.name}: the parameters are in the block, or in the request's box when the room is tight`, shape.scroll === 'forbid' ? read.explain?.shown === true && read.explain.folded.length === 0 : read.explain?.shown === false && read.explain.folded.length === 4)
          checkState(check, await captureState(app, shape.name, {
            expected: shape.expected,
            action: `Opened a page and put to it the confirmation of a call to a contract whose function the provider explains, in a ${shape.size.width.toString()} by ${shape.size.height.toString()} window, then waited out the sheet's guard.`,
            audit: { pages: [sheet], verticalScroll: shape.scroll },
            ignore: [FIXTURE_ADDRESS]
          }))
          await finishConfirm(app, n)
          check(`${shape.name}: the sheet and its wash are gone`, await waitFor(async () => !(await popoverShown(app, 'overlay=confirm-sheet')) && !(await popoverShown(app, 'overlay=confirm-cover'))))
        }
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
