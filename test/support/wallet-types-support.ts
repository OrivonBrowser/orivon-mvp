// What a spec of the wallet's three types in orivon://settings/integrations starts a profile with: an Account a site offers and a rival for the wallet package's Bitcoin and Nostr rules,
// installed after the rows the browser's first start adds, and a private session on a profile that first start added the wallet package to.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import type { Integration } from '../../src/contracts/index.js'
import { createIntegrationsService } from '../../src/main/integrations/integrations-service.js'
import { passwordsSource, VAULT_ENTRY_ID } from '../../src/main/integrations/builtins/passwords.js'
import { ACCOUNT_DECLARATION_ID, WALLET_ADDRESS } from '../../src/packages/wallet/integration/declaration.js'
import { WALLET_LISTS, listDeclaration } from '../../src/packages/wallet/integration/lists.js'
import { WALLET_PACKET } from '../../src/packages/wallet/main/index.js'
import { installedRow, seedInstalled } from './integrations-page-support.js'
import { closeElectron, profileDirOf } from './launch-electron.mjs'
import { packetRowId } from './preinstalled-packets.js'
import { launchShell } from './qa-helpers.js'
import { waitFor } from './smoke-helpers.mjs'

/** An Account a site offers, whose keys sit on a device. */
export const LEDGER: Integration = {
  type: 'account', id: 'ledger', name: 'Ledger Nano',
  descriptors: [{ algorithm: { mode: 'asymmetric', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ["m/44'/60'/0'/0/{0-*}"], held: 'device' }, context: { maxPayloadSize: 1024 } }]
}

/** Rivals for the wallet package's Bitcoin and Nostr rules, installed beside them. */
export const OTHER_BITCOIN: Integration = { type: 'crypto', id: 'other-bitcoin', name: 'Other Bitcoin', codes: ['BTC_0_1'] }
export const OTHER_NOSTR: Integration = { type: 'crypto', id: 'other-nostr', name: 'Other Nostr', codes: ['NOSTR_0_1'] }

/** The id of the row the build's wallet packet adds for its Account, read from the packet's listing. */
export const WALLET_ACCOUNT_ROW = packetRowId(WALLET_PACKET, ACCOUNT_DECLARATION_ID)

/** The wallet's Address lists as a normal start adds them: installed from the wallet's site, not allowed in private windows, as any added integration starts. */
const listRows = WALLET_LISTS.map((list) => installedRow(listDeclaration(list), list.code, `https://${WALLET_ADDRESS}`))

/** The id of every row the build's wallet packet adds at a profile's first start. */
const WALLET_ROW_IDS: readonly string[] = WALLET_PACKET.ids.map((id) => packetRowId(WALLET_PACKET, id))
const installedFileOf = (dir: string): string => join(dir, 'integrations', 'installed.json')
const holdsWalletRows = (dir: string): boolean => {
  if (!existsSync(installedFileOf(dir))) return false
  const held = new Set((JSON.parse(readFileSync(installedFileOf(dir), 'utf8')) as { entries: Array<{ id: string }> }).entries.map((entry) => entry.id))
  return WALLET_ROW_IDS.every((id) => held.has(id))
}

/** Turns 'Allow in private windows' on for the wallet package's Account in a profile that is not running, as the person does it in a normal window. */
function allowAccountInPrivate (dir: string): void {
  const record = JSON.parse(readFileSync(installedFileOf(dir), 'utf8')) as { entries: Array<{ id: string, privateWindows?: boolean }> }
  for (const entry of record.entries) if (entry.id === WALLET_ACCOUNT_ROW) entry.privateWindows = true
  writeFileSync(installedFileOf(dir), JSON.stringify(record))
}

/** The environment of a launch, as `launchShell` takes it. */
type Launch = Pick<NonNullable<Parameters<typeof launchShell>[0]>, 'env' | 'scheme'>

/** Starts a profile as a person's first start does, closes it once the wallet package's rows are in the registry, and keeps the profile. */
async function startedProfile (env: Launch['env']): Promise<string> {
  const first = await launchShell(env === undefined ? {} : { env })
  const kept = profileDirOf(first.app) as string
  let added = false
  try {
    added = await waitFor(() => holdsWalletRows(kept), 90_000)
  } finally {
    await closeElectron(first.app, { keepProfile: added })
  }
  expect(added, 'the first start added the wallet package').toBe(true)
  return kept
}

/**
 * A private session on a profile whose wallet package was added the way a person's profile gets it. A private session adds no packet, so a normal session starts the profile first; the Account is then
 * allowed in private windows (`privateWindows`) or left as an added row starts, and the profile is started again private, with the options given and nothing seeded.
 */
export async function launchPrivateWithWallet (privateWindows: boolean, options: Launch = {}): Promise<{ app: ElectronApplication, chrome: Page }> {
  const kept = await startedProfile(options.env)
  if (privateWindows) allowAccountInPrivate(kept)
  return await launchShell({ ...options, args: ['--orivon-private'], reuseProfile: kept })
}

/** An Account a site offers and rivals for the wallet package's Bitcoin and Nostr rules, installed into a profile that is not running, after the rows its first start added, as a person installs them. */
function installRivals (dir: string): void {
  const service = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
  for (const row of [installedRow(LEDGER, 'account'), installedRow(OTHER_BITCOIN, 'BTC_0_1'), installedRow(OTHER_NOSTR, 'NOSTR_0_1')]) expect(service.install(row).ok).toBe(true)
}

/** The registry of a person who installed an Account and rivals for the wallet package's Bitcoin and Nostr rules before the build's first start, which adds the package's rows below them. */
export const seedRivals = (dir: string): void => {
  seedInstalled(dir, [installedRow(LEDGER, 'account'), installedRow(OTHER_BITCOIN, 'BTC_0_1'), installedRow(OTHER_NOSTR, 'NOSTR_0_1')], [], [])
}

/** A start of a profile whose first start added the wallet package and which then had `LEDGER`, `OTHER_BITCOIN` and `OTHER_NOSTR` installed, so the package's rows stand first in their groups. */
export async function launchWithRivals (options: Launch = {}): Promise<{ app: ElectronApplication, chrome: Page }> {
  const kept = await startedProfile(options.env)
  installRivals(kept)
  return await launchShell({ ...options, reuseProfile: kept })
}

/** The profile of a person whose registry holds the saved-passwords Account, the one Account built in, with its private-windows answer as given, and whose Address lists were added by an earlier start. */
export const seedVaultRow = (privateWindows: boolean) => (dir: string): void => {
  seedInstalled(dir, listRows, privateWindows ? [VAULT_ENTRY_ID] : [], passwordsSource())
}
