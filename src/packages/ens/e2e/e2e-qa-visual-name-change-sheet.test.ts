// Visual QA of the confirmation sheet for a change of where a person's name points: the facts the wallet's decoder writes for the transaction,
// with the new address one this browser published for the site, with one it did not (a warning line, never a block), and for a name on ENSv2 whose
// other records would stop applying (the change made with the name written out, and the warning that says so). The same two states for a call a name system's declaration describes (a made-up contract, so the browser words it itself). Each over the page the
// wash dims, in light and in dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader
// (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { hexToBytes } from '@noble/hashes/utils.js'
import { encodeAbiParameters, encodeFunctionData, parseAbi, serializeTransaction, toHex } from 'viem'
import type { Hex, TransactionSerializable } from 'viem'
import { namehash, packetToBytes } from 'viem/ens'
import { afterAll, expect, it } from 'vitest'
import { encodeContenthash } from '../../../protocols/ens/contenthash-encode.js'
import type { ConfirmSpec } from '../../../main/shell/confirm-sheet/confirm-spec.js'
import { factsFromLine, withNotes, withRows } from '../../../main/wallet/confirm-facts.js'
import type { NameCallContract } from '../../../contracts/index.js'
import { createEthDecoder } from '../../../wallet/eth/eth-decoder.js'
import { ethPayload } from '../../../wallet/sign-payloads/eth.js'
import { askConfirm, finishConfirm, readConfirm, waitConfirm } from '../../../../test/support/confirm-support.js'
import { closeElectron, assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit } from '../../../../test/support/qa-helpers.js'
import type { FixtureServer } from '../../../../test/support/qa-helpers.js'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { captureState, checkState, prepareWindow, type Rect } from '../../../../test/support/qa-visual.js'
import { popoverShown, waitFor } from '../../../../test/support/smoke-helpers.mjs'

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

const PAGE = `<!doctype html><meta charset="utf-8"><title>Garden notes</title>
<body style="margin:0;font:16px sans-serif;background:#f4f1ea;color:#222"><h1 style="padding:24px">Garden notes</h1><p style="padding:0 24px">Your site is published.</p>
<div style="margin:24px;padding:24px;background:#fff;border:1px solid #ccc;width:420px">Point garden.eth at it</div></body>`

const RESOLVER = '0xF29100983E058B709F3D539b0c765937B804AC15'
const NAME = 'garden.eth'
const KEY = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
const OLD = 'ipfs://QmRAQB6YaCyidP37UdDnjFY5vQuiBrcqdyoW1CuDgwxkD4'
const abi = parseAbi(['function setContenthash(bytes32 node, bytes hash)'])

const hashOf = (address: string): Hex => {
  const encoded = encodeContenthash(address)
  if (!encoded.ok) throw new Error(address)
  return `0x${Buffer.from(encoded.bytes).toString('hex')}`
}

/** The three ENS resolvers' declaration, as the ENS package makes it: `setContenthash` takes the name as its hash, and what the name holds is read by the browser. */
const ENS_ENTRY: NameCallContract = {
  chainId: 1, address: RESOLVER.toLowerCase(), codeHash: `0x${'c0'.repeat(32)}`, namespace: '.eth',
  functions: [{ signature: 'setContenthash(bytes32,bytes)', shape: 'set-record', args: [{ role: 'name', as: 'namehash' }, { role: 'value', as: 'contenthash' }], now: { signature: 'contenthash(bytes32)', args: ['name'], returns: 'contenthash' } }]
}
const INHERITED = 'Its inherited address and records stop applying once sent'

/**
 * The sheet of the transaction that makes `garden.eth` point at the IPNS name `KEY`, as the generic reader of a declared contract draws it. With `otherRecords` the resolver's word on the
 * name's other records is a line of the request's box, captioned with the resolver's name.
 */
function sheetFor (published: boolean, otherRecords?: 'inherited'): ConfirmSpec {
  const data = encodeFunctionData({ abi, functionName: 'setContenthash', args: [namehash(NAME), hashOf(`ipns://${KEY}`)] })
  const tx = { type: 'eip1559', chainId: 1, nonce: 3, gas: 80_000n, maxFeePerGas: 20_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n, to: RESOLVER as Hex, data, value: 0n } as TransactionSerializable
  const payload = ethPayload('eth-transaction', hexToBytes(serializeTransaction(tx).slice(2)))
  const now = { value: hexToBytes(encodeAbiParameters([{ type: 'bytes' }], [hashOf(OLD)]).slice(2)), proven: true }
  const nameCall = { entry: ENS_ENTRY, siblings: [], integration: "Orivon's ENS resolver", providers: ['Attila'], signer: `0x${'5e'.repeat(20)}`, code: 'proven' as const, now, names: [NAME], published: published ? [`ipns://${KEY}`] : [] }
  const line = createEthDecoder({ nameCall })(payload)
  if (line === null) throw new Error('the decoder read nothing')
  const facts = factsFromLine(line, 'parts')
  return {
    asker: { kind: 'site', origin: 'https://garden.example', scoreLevel: 3, provider: 'Attila' },
    verb: 'sign a transaction',
    code: 'ETH_0_1',
    facts: otherRecords === undefined ? facts : withNotes(facts, [{ label: 'Other records', value: INHERITED }]),
    ...(otherRecords === undefined ? {} : { saidBy: "Orivon's ENS resolver" }),
    operationScore: 'not rated',
    risk: 'high',
    body: { kind: 'shell' }
  }
}

/** The change as a name system's declaration describes it: a function of a made-up contract (a declaration may not claim a resolver's own `setContenthash`) that takes the name written out. */
const declaredAbi = parseAbi(['function setContent(bytes dnsName, bytes hash)'])
const ENTRY: NameCallContract = {
  chainId: 1, address: RESOLVER.toLowerCase(), codeHash: `0x${'c0'.repeat(32)}`, namespace: '.eth',
  functions: [{ signature: 'setContent(bytes,bytes)', shape: 'set-record', args: [{ role: 'name', as: 'dns-name' }, { role: 'value', as: 'contenthash' }], now: { signature: 'contentOf(bytes)', args: ['name'], returns: 'contenthash' } }]
}

function declaredSheetFor (published: boolean): ConfirmSpec {
  const data = encodeFunctionData({ abi: declaredAbi, functionName: 'setContent', args: [toHex(packetToBytes(NAME)), hashOf(`ipns://${KEY}`)] })
  const tx = { type: 'eip1559', chainId: 1, nonce: 3, gas: 80_000n, maxFeePerGas: 20_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n, to: RESOLVER as Hex, data, value: 0n } as TransactionSerializable
  const payload = ethPayload('eth-transaction', hexToBytes(serializeTransaction(tx).slice(2)))
  const now = { value: hexToBytes(encodeAbiParameters([{ type: 'bytes' }], [hashOf(OLD)]).slice(2)), proven: true }
  const nameCall = { entry: ENTRY, siblings: [], integration: 'Garden names', providers: ['Attila'], signer: `0x${'5e'.repeat(20)}`, code: 'proven' as const, now, published: published ? [`ipns://${KEY}`] : [] }
  const line = createEthDecoder({ nameCall })(payload)
  if (line === null) throw new Error('the decoder read nothing')
  return {
    asker: { kind: 'site', origin: 'https://garden.example', scoreLevel: 3, provider: 'Attila' },
    verb: 'sign a transaction',
    code: 'ETH_0_1',
    facts: withRows(factsFromLine(line, 'parts'), [{ label: 'Described by', value: 'Garden names, checked by Attila' }]),
    operationScore: 'not rated',
    risk: 'high',
    body: { kind: 'shell' }
  }
}

const COMMON = 'The page "Garden notes" is dimmed under a translucent wash that covers the whole tab area and stops at the address bar and the tab strip, which stay clear. On it, one sheet centred in the tab area. Header: a round grey letter mark "G", the bold origin "https://garden.example", an amber shield badge "L3 · Attila", the line "asks you to change where one of your names points" and, at the right, "Operation not rated". Under it the framed facts strip with a dark-red stripe on its left edge: the bold headline "Change where garden.eth points" with a red pill "High risk" at its right, '
const ROWS = 'then the plain rows "Network  Ethereum (1)", "Contract  0xF29100983E058B709F3D539b0c765937B804AC15" and "Fee  up to 0.0016 ETH", then a dashed box "FROM THE REQUEST" with the monospace rows "Name  garden.eth", "Now  ipfs://bafybeibj6..." (a long content id on one line), "New  ipns://k51qzi5u..." (a long key on one line), '
const DECLARED_COMMON = 'The page "Garden notes" is dimmed under a translucent wash that covers the whole tab area and stops at the address bar and the tab strip, which stay clear. On it, one sheet centred in the tab area. Header: a round grey letter mark "G", the bold origin "https://garden.example", an amber shield badge "L3 · Attila", the line "asks you to sign a transaction" and, at the right, "Operation not rated". Under it the framed facts strip with a dark-red stripe on its left edge: the bold headline "Change where garden.eth points" with a red pill "High risk" at its right, '
const DECLARED_ROWS = 'then the plain rows "Network  Ethereum (1)", "Contract  0xF29100983E058B709F3D539b0c765937B804AC15", "Fee  up to 0.0016 ETH" and "Described by  Garden names, checked by Attila", then a dashed box "FROM THE REQUEST" with the monospace rows "Name  garden.eth", "Now  ipfs://bafybeibj6..." (a long content id on one line) and "New  ipns://k51qzi5u..." (a long key on one line)'
const DECLARED_PUBLISHED = `${DECLARED_COMMON}and nothing between the headline and the plain rows: no chip. ${DECLARED_ROWS} and, last in the box, "Published here  Yes, for this site".`
const DECLARED_UNPUBLISHED = `${DECLARED_COMMON}and under the headline one amber chip "Not published here for this site: make sure you control it", whole, with nothing red but the stripe and the pill. ${DECLARED_ROWS}; there is no "Published here" row.`
const FOOT = ' Under the strip a "DETAILS" block with "Asked by  https://garden.example" and "Through  ETH_0_1", then the footer "Only Reject and Sign here answer" with an outlined "Reject" and an accent-coloured "Sign (press twice)" at the right. Text is sharp, nothing overlaps, is cut off or sits outside the sheet, and the sheet fits in the tab area without a scrollbar.'

for (const scheme of SCHEMES) {
  it(`the confirmation sheet for a change of where a name points says whether this browser published the new address, over the dimmed page (${scheme})`, async () => {
    const server = await startServer((_request, response) => { html(response, PAGE) })
    servers.push(server)
    const { app, chrome } = await launchShell({ scheme })
    try {
      await visit(app, chrome, `${server.origin}/`)
      await runPhase('visual states of the confirmation sheet for a name change', async (check) => {
        const shapes: Array<{ name: string, spec: ConfirmSpec, expected: string, action: string }> = [
          {
            name: `name-change-sheet-published-${scheme}`,
            spec: sheetFor(true),
            action: 'Opened a page and put to it the confirmation the wallet raises for a change of where garden.eth points, to an IPNS name this browser made for that site, then waited out the sheet\'s guard.',
            expected: `${COMMON}and nothing between the headline and the fee rows: no chip. ${ROWS}"Published here  Yes, for this site" and "Resolver  0xF29100983E058B709F3D539b0c765937B804AC15".${FOOT}`
          },
          {
            name: `name-change-sheet-unpublished-${scheme}`,
            spec: sheetFor(false),
            action: 'Opened a page and put to it the confirmation the wallet raises for a change of where garden.eth points, to an IPNS name this browser did not make for that site, then waited out the sheet\'s guard.',
            expected: `${COMMON}and under the headline one amber chip "Not published here for this site: make sure you control it", whole, with nothing red but the stripe and the pill. ${ROWS}and "Resolver  0xF29100983E058B709F3D539b0c765937B804AC15"; there is no "Published here" row.${FOOT}`
          },
          {
            name: `name-call-sheet-published-${scheme}`,
            spec: declaredSheetFor(true),
            action: 'Opened a page and put to it the confirmation the wallet raises for a call a name system declared that points garden.eth at an IPNS name this browser made for that site, then waited out the sheet\'s guard.',
            expected: `${DECLARED_PUBLISHED}${FOOT}`
          },
          {
            name: `name-call-sheet-unpublished-${scheme}`,
            spec: declaredSheetFor(false),
            action: 'Opened a page and put to it the confirmation the wallet raises for a call a name system declared that points garden.eth at an IPNS name this browser did not make for that site, then waited out the sheet\'s guard.',
            expected: `${DECLARED_UNPUBLISHED}${FOOT}`
          },
          {
            name: `name-change-sheet-inherited-${scheme}`,
            spec: sheetFor(true, 'inherited'),
            action: 'Opened a page and put to it the confirmation the wallet raises for a change of where garden.eth points, made with the name written out, to an IPNS name this browser made for that site, for a name whose resolver serves its other records from a shared record, then waited out the sheet\'s guard.',
            expected: `${COMMON}and under the headline one amber chip "Its inherited address and records stop applying once sent", whole and not cut, with nothing red but the stripe and the pill. ${ROWS}"Published here  Yes, for this site" and "Resolver  0xF29100983E058B709F3D539b0c765937B804AC15".${FOOT}`
          }
        ]
        for (const shape of shapes) {
          const n = await askConfirm(app, shape.spec)
          const sheet = await waitConfirm(app)
          check(`${shape.name}: the sheet and its wash are on screen`, await waitFor(async () => await popoverShown(app, 'overlay=confirm-cover')) && (await readConfirm(sheet)).headline.length > 0)
          await prepareWindow(app)
          checkState(check, await captureState(app, shape.name, {
            expected: shape.expected,
            action: shape.action,
            audit: { pages: [sheet], verticalScroll: 'forbid' },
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
