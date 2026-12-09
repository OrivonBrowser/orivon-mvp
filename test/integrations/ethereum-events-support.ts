// What a spec of `window.ethereum`'s events needs from a real page: listeners the page registers as a dApp's library would, and what
// they heard.
import type { ElectronApplication } from 'playwright'
import { expect } from 'vitest'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { allowOnThisSite, request } from './ethereum-support.js'
import type { Dapp } from './ethereum-support.js'
import { allowWithAccount } from './third-party-account-support.js'

export interface Heard {
  readonly name: string
  readonly value: unknown
}

/** The page registers a listener for each event of EIP-1193 and keeps what it hears; an error value is kept as its code. */
export async function listen (where: Dapp): Promise<void> {
  await pageCall(where.server, where.view, () => {
    const page = window as unknown as { __heard: Array<{ name: string, value: unknown }>, ethereum: { on: (name: string, listener: (value: unknown) => void) => void } }
    page.__heard = []
    for (const name of ['accountsChanged', 'chainChanged', 'connect', 'disconnect']) {
      page.ethereum.on(name, (value) => { page.__heard.push({ name, value: value instanceof Error ? { code: (value as Error & { code?: number }).code } : value }) })
    }
  })
}

export const heard = async (where: Dapp): Promise<Heard[]> => await where.view.evaluate(() => (window as unknown as { __heard: Heard[] }).__heard)

/** Waits until the page has heard an accountsChanged with exactly `accounts` after the event at index `after`, and returns where in what it heard that one was. */
export async function heardAccounts (where: Dapp, accounts: readonly string[], after = -1): Promise<number> {
  const at = async (): Promise<number> => (await heard(where)).findLastIndex((event) => event.name === 'accountsChanged' && JSON.stringify(event.value) === JSON.stringify(accounts))
  expect(await waitFor(async () => (await at()) > after)).toBe(true)
  return await at()
}

/** Connects the page through the ordinary question, answered as a person who wants the site to use the wallet does: with the Account named `account` when the question offers several. */
export async function connectDapp (app: ElectronApplication, where: Dapp, address: string, account?: string): Promise<void> {
  const pending = request(where, 'eth_requestAccounts')
  if (account === undefined) await allowOnThisSite(app)
  else await allowWithAccount(app, account)
  expect(await pending).toEqual({ ok: true, result: [address] })
}
