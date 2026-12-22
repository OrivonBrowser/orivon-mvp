// test:changed reads src/main/integrations/ src/standards/ src/wallet/ src/loader/
import { secp256k1 } from '@noble/curves/secp256k1'
import { describe, expect, it } from 'vitest'
import { parseManifest } from '../../../loader/manifest/manifest.js'
import type { ConformanceDeps } from '../../../main/integrations/conformance-at-install.js'
import type { StartedNode } from '../../../main/integrations/node-hosting.js'
import { checkWalletCode } from '../../../main/integrations/wallet-code-checks.js'
import ethVectors from '../../../standards/coins/eth-0-1.vectors.json'
import { formatsOf } from '../../../standards/coins/index.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { pinOfList } from '../../../wallet/address-list.js'
import type { DerivationListInfo } from '../../../wallet/address-list.js'
import { formatText, parseFormat, taprootPartnerOf } from '../../../wallet/btc/btc-format.js'
import { PURPOSE_OF_KIND, coinOf } from '../../../wallet/btc/btc-paths.js'
import { listFits } from '../../../wallet/compatibility.js'
import { coinRequires } from '../../../wallet/crypto.js'
import { createEthCrypto } from '../eth/crypto.js'
import { derivePrivateKey } from '../../../wallet/keys/hd.js'
import { seedFromPhrase } from '../../../wallet/keys/mnemonic.js'
import { parseTemplate, templatesCollide } from '../../../wallet/key-list.js'
import { ACCOUNT_DESCRIPTORS, LINKS_DECLARATION_ID, walletManifest } from '../integration/declaration.js'
import { LISTS_SCRIPT_PATH, LIST_DECLARATIONS, LIST_IDS, LIST_STARTS, WALLET_LISTS, listAt, listEntry } from '../integration/lists.js'
import type { WalletList } from '../integration/lists.js'
import { listPage } from '../integration/pages.js'
import { answersOf } from '../lists/answers.js'
import { WALLET_PACKET } from '../main/index.js'
import { packet } from '../packet.js'

const info = (list: WalletList): DerivationListInfo => ({ id: list.id, code: list.code, label: list.name, kind: 'derivation', pathTemplate: list.pathTemplate, ...(list.format === undefined ? {} : { format: list.format }) })
const idsOf = (code: string): string[] => WALLET_LISTS.filter((list) => list.code === code).map((list) => list.id)
const templateOf = (list: WalletList | undefined): NonNullable<ReturnType<typeof parseTemplate>> => {
  const template = list === undefined ? null : parseTemplate(list.pathTemplate)
  if (template === null) throw new Error('not a list with a template')
  return template
}
const listById = (id: string): WalletList => {
  const found = WALLET_LISTS.find((list) => list.id === id)
  if (found === undefined) throw new Error(`no list ${id}`)
  return found
}

describe('the Address lists of the wallet package', () => {
  it('are ten, in the order the rows start in, and the first of each code is its default', () => {
    expect(LIST_IDS).toEqual(['eth-metamask', 'eth-ledger-live', 'eth-legacy', 'btc-bip84', 'btc-bip86', 'btc-bip84-testnet', 'btc-bip86-testnet', 'btc-bip84-regtest', 'btc-bip86-regtest', 'nostr-nip06'])
    expect(new Set(WALLET_LISTS.map((list) => list.name)).size).toBe(10)
    expect(WALLET_LISTS.map((list) => list.code).filter((code, at, all) => all.indexOf(code) === at)).toEqual(['ETH_0_1', 'BTC_0_1', 'NOSTR_0_1'])
    expect([idsOf('ETH_0_1')[0], idsOf('BTC_0_1')[0], idsOf('NOSTR_0_1')[0]]).toEqual(['eth-metamask', 'btc-bip84', 'nostr-nip06'])
  })

  it('declare one page-hosted list each, for its own coin, at a page of its own, and the manifest that holds them with the Account, the Ethereum Crypto and the links row is one the loader reads', () => {
    expect(LIST_DECLARATIONS).toHaveLength(10)
    for (const [at, declaration] of LIST_DECLARATIONS.entries()) {
      const list = WALLET_LISTS[at] as WalletList
      expect(declaration).toEqual({ type: 'address-list', id: list.id, name: list.name, hosting: 'page', entry: `lists/${list.id}.html`, icon: list.icon, codes: [list.code] })
    }
    const paths = ['index.html', 'panel.html', 'eth.html', 'btc.html', 'nostr.html', 'links.html', 'host.js', 'panel.js', 'eth-host.js', 'btc-host.js', 'nostr-host.js', 'links.js', 'lists.js', ...WALLET_LISTS.map((list) => listEntry(list.id))]
    const read = parseManifest(walletManifest(paths))
    expect(read.ok).toBe(true)
    expect(read.ok ? read.manifest.integrations?.map((declaration) => declaration.id) : []).toEqual(['account', 'crypto-eth', 'crypto-btc', 'crypto-nostr', 'bitcoin-links', ...LIST_IDS])
  })

  it('serve a page each from the packet, all loading the one script that finds its list from its own path', () => {
    for (const list of WALLET_LISTS) {
      const page = packet.pages[`/${listEntry(list.id)}`]
      expect(page, list.id).toBe(listPage(list.name))
      expect(page, list.id).not.toMatch(/https?:|\/\/[a-z]/i)
      expect(listAt(`/${listEntry(list.id)}`), list.id).toBe(list)
    }
    expect(packet.scripts[LISTS_SCRIPT_PATH]).toBe('src/packages/wallet/lists/host.ts')
    for (const path of ['/index.html', '/lists/nothing.html', '/lists/eth-metamask.html/x', '/lists/../index.html', '']) expect(listAt(path), path).toBeUndefined()
  })

  it('are listed in the build with the Account, the Ethereum Crypto and the links row, in the one listing of the packet', () => {
    expect(WALLET_PACKET.ids).toEqual(['account', 'crypto-eth', 'crypto-btc', 'crypto-nostr', 'bitcoin-links', ...LIST_IDS])
  })

  it('start off for the four networks that hold no value, and as any added row starts otherwise: no list is allowed in a private window from the start', () => {
    expect(LIST_STARTS).toEqual({
      'btc-bip84-testnet': { off: true }, 'btc-bip86-testnet': { off: true }, 'btc-bip84-regtest': { off: true }, 'btc-bip86-regtest': { off: true }
    })
    expect(WALLET_LISTS.filter((list) => list.startsOff === true).map((list) => list.id)).toEqual(Object.keys(LIST_STARTS))
    expect(WALLET_PACKET.starts).toEqual({ ...LIST_STARTS, [LINKS_DECLARATION_ID]: { active: true } })
  })
})

describe('the paths of the lists', () => {
  it('sit inside the keys of their coin and of the Account, and read as templates with exactly one index', () => {
    for (const list of WALLET_LISTS) {
      expect(listFits(info(list), coinRequires(list.code)), list.id).toMatchObject({ ok: true })
      for (const descriptor of ACCOUNT_DESCRIPTORS.filter((each) => each.algorithm.scheme === coinRequires(list.code).scheme)) expect(listFits(info(list), coinRequires(list.code), descriptor).ok, list.id).toBe(true)
      expect(parseTemplate(list.pathTemplate), list.id).not.toBeNull()
    }
  })

  it('give the Bitcoin lists the BIP-84 and BIP-86 account 0 of each network, spelled by a format its coin file names', () => {
    const bitcoin = WALLET_LISTS.filter((list) => list.code === 'BTC_0_1')
    expect(bitcoin.map((list) => list.format).sort()).toEqual([...formatsOf('BTC_0_1')].sort())
    for (const list of bitcoin) {
      const format = parseFormat(list.format)
      expect(format, list.id).not.toBeNull()
      if (format === null) continue
      expect(formatText(format)).toBe(list.format)
      expect(list.pathTemplate, list.id).toBe(`m/${String(PURPOSE_OF_KIND[format.kind])}'/${String(coinOf(format.network))}'/0'/0/{i}`)
      expect(list.startsOff === true, list.id).toBe(format.network !== 'mainnet')
    }
    for (const list of WALLET_LISTS.filter((each) => each.code !== 'BTC_0_1')) expect(list.format, list.id).toBeUndefined()
  })

  it('keep the receiving chain: no list is on a chain a swap refund or a change address uses', () => {
    for (const list of WALLET_LISTS.filter((each) => each.code === 'BTC_0_1')) expect(list.pathTemplate, list.id).toMatch(/\/0\/\{i\}$/)
  })

  it('give no two lists of a coin an address that another gives to another index, so every list is offered whichever are on', () => {
    for (const code of ['ETH_0_1', 'BTC_0_1', 'NOSTR_0_1']) {
      const lists = WALLET_LISTS.filter((list) => list.code === code)
      for (const [at, list] of lists.entries()) {
        for (const other of lists.slice(at + 1)) expect(templatesCollide(templateOf(list), templateOf(other)), `${list.id} and ${other.id}`).toBe(false)
      }
    }
  })

  it('give the Ethereum address the vectors name, at each path the vectors take from a list', async () => {
    const rows = ethVectors.lists.filter((row): row is typeof row & { list: string } => 'list' in row && typeof row.list === 'string')
    expect(rows.length).toBeGreaterThan(3)
    for (const row of rows) {
      const list = listById(row.list)
      const index = [0, 1, 2, 3].find((candidate) => list.pathTemplate.replace('{i}', String(candidate)) === row.path)
      expect(index, `an index of ${list.pathTemplate} gives ${row.path}`).toBeDefined()
      const seed = (seedFromPhrase(row.phrase, '') as { seed: Uint8Array }).seed
      const key = derivePrivateKey(seed, row.path) as Uint8Array
      const crypto = createEthCrypto({ net: async (fn) => { if (fn === 'chainId') return 1; throw new Error(`unexpected read ${fn}`) } })
      expect(await crypto.addressFromKey(secp256k1.getPublicKey(key, true), { path: row.path })).toBe(row.address)
    }
  })

  it('give each BIP-84 list its BIP-86 partner on the same network, a Taproot list itself, and an Ethereum or Nostr list none', () => {
    const lists = WALLET_LISTS.map(info)
    expect(taprootPartnerOf(lists, 'btc-bip84')).toBe('btc-bip86')
    expect(taprootPartnerOf(lists, 'btc-bip84-testnet')).toBe('btc-bip86-testnet')
    expect(taprootPartnerOf(lists, 'btc-bip84-regtest')).toBe('btc-bip86-regtest')
    expect(taprootPartnerOf(lists, 'btc-bip86')).toBe('btc-bip86')
    for (const id of [...idsOf('ETH_0_1'), 'nostr-nip06', 'not-a-list']) expect(taprootPartnerOf(lists, id), id).toBeNull()
    expect(taprootPartnerOf(lists.filter((list) => list.id !== 'btc-bip86'), 'btc-bip84')).toBeNull()
  })
})

describe('the host of a list', () => {
  it('describes the path of its own coin and shows no address; for any other coin it only shows', () => {
    for (const list of WALLET_LISTS) {
      const answers = answersOf(list)
      expect(answers['describe']?.({}, list.code), list.id).toEqual({ kind: 'derivation', pathTemplate: list.pathTemplate, ...(list.format === undefined ? {} : { format: list.format }) })
      expect(answers['describe']?.({}, 'XMR_0_1'), list.id).toEqual({ kind: 'fixed' })
      expect(answers['addresses']?.({}, list.code, 0, 5), list.id).toEqual([])
    }
  })

  const registry = createStandardRegistry(OFFICIAL_MODULES as readonly StandardModule[])
  const hosted = (list: WalletList): StartedNode => ({
    ok: true,
    invokeFor: () => async (fn, args) => await (answersOf(list)[fn] as (context: unknown, ...rest: readonly unknown[]) => unknown)({}, ...args),
    end: async () => undefined
  })
  const checked = async (list: WalletList, extra: Partial<ConformanceDeps> = {}): Promise<Awaited<ReturnType<typeof checkWalletCode>>> => {
    const declaration = LIST_DECLARATIONS[LIST_IDS.indexOf(list.id)]
    if (declaration === undefined) throw new Error(`no declaration for ${list.id}`)
    return await checkWalletCode(declaration, { files: { origin: 'https://wallet.orivon.eth', read: async () => undefined }, registry, startNode: async () => hosted(list), ...extra })
  }

  it('passes the install checks of an Address list: it follows the standard, fits its coin and names a format its coin file lists', async () => {
    for (const list of WALLET_LISTS) {
      const outcome = await checked(list)
      expect(outcome, list.id).not.toHaveProperty('refusal')
      expect(outcome, list.id).toMatchObject({ lists: { [list.code]: pinOfList(info(list)) } })
    }
  })

  it('is refused at install for a path another list that is on already gives to another index, as any Address list is', async () => {
    const ledger = listById('eth-ledger-live')
    const gives = (pathTemplate: string): Partial<ConformanceDeps> => ({ offeredLists: () => [{ label: 'Another list', pathTemplate }] })
    expect(await checked(ledger, gives("m/44'/60'/1'/0/{i}"))).toHaveProperty('refusal')
    expect(await checked(ledger, gives(listById('eth-metamask').pathTemplate))).not.toHaveProperty('refusal')
    expect(await checked(ledger, { offeredLists: () => [] })).not.toHaveProperty('refusal')
  })
})

describe('what the packet\'s listing declares of each list, which the first start pins it under', () => {
  it('is what the page of the list answers to describe, for its own coin and for any other', () => {
    for (const list of WALLET_LISTS) {
      const page = answersOf(list)['describe']
      for (const coin of ['ETH_0_1', 'BTC_0_1', 'NOSTR_0_1']) expect(WALLET_PACKET.describes?.(list.id, coin as never), `${list.id} for ${coin}`).toEqual(page?.(undefined, coin))
    }
  })

  it('names no description for an id the packet has no list of', () => {
    expect(WALLET_PACKET.describes?.('no-such-list', 'ETH_0_1')).toBeUndefined()
  })

  it('pins every list under a description that fits its coin\'s keys', () => {
    for (const list of WALLET_LISTS) {
      const answer = WALLET_PACKET.describes?.(list.id, list.code as never)
      if (answer?.kind !== 'derivation') throw new Error(`${list.id} has no derivation`)
      expect(pinOfList({ id: list.id, code: list.code as never, label: list.name, ...answer })).toBe(pinOfList(info(list)))
    }
  })
})
