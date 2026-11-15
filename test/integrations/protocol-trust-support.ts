// What the trust spec of a claimed scheme shares: a Web3 Score provider on loopback whose verdicts the test changes between loads, the
// grant a site holds before it is visited, the identity the installed protocol is judged under, and a read of the Served by block in both
// pages of the site info.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Server } from 'node:http'
import type { ElectronApplication, Page } from 'playwright'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { readStoredGrants } from '../../src/main/integrations/grant-store.js'
import { connectionIdOf } from '../../src/trust/score-provider.js'
import { identityOfInstalled, integrationIdOf } from '../../src/trust/integration-subject.js'
import { shoot } from '../support/auth-support.js'
import { popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { findSiteInfo } from '../support/site-info-support.js'
import { bucketOf, listen } from '../web3/score-provider-support.js'

/** How long a file of the provider is kept before it is asked for again: short, so a verdict the test changes is read on the next load. */
export const FILES_KEPT_MS = 1_000
/** How long the provider holds back a file it is told to: longer than the 3 s a page's trust waits for the providers. */
export const HELD_BACK_MS = 4_500

type Subject = 'website' | 'integration' | 'connection'

interface Verdict {
  readonly subject: Subject
  readonly id: string
  readonly name: string
  readonly level: number
  readonly names?: readonly string[]
}

export interface TrustProvider {
  readonly address: string
  /** Every path the provider was asked for, in order. */
  readonly asked: string[]
  /** From now on the provider says `id` is at `level`; a website's verdict counts at the `names` it lists, and at the name its manifest binds when it lists none. */
  readonly judge: (subject: Subject, id: string, name: string, level: number, names?: readonly string[]) => void
  /** From now on the provider says nothing of `id`. */
  readonly withdraw: (subject: Subject, id: string) => void
  /** The file that holds `id` is answered `HELD_BACK_MS` late, until it is released. */
  readonly holdBack: (subject: Subject, id: string) => void
  readonly release: (subject: Subject, id: string) => void
  readonly close: () => Promise<void>
}

const pathOf = (subject: Subject, id: string): string => `/score/${subject}/${bucketOf(id)}.json`

/** A provider that serves the verdicts it holds, as the bucket files of the standard: one file per bucket, whatever the ids that fall in it. */
export async function startTrustProvider (name: string): Promise<TrustProvider> {
  const verdicts = new Map<string, Verdict>()
  const held = new Set<string>()
  const asked: string[] = []
  const { server, port } = await listen((req, res) => {
    const path = req.url ?? ''
    asked.push(path)
    const answer = (): void => {
      if (path === '/score/provider.json') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ standard: 'orivon-web3-score/1', name, bucketHexChars: 2 }))
        return
      }
      const found = /^\/score\/(website|integration|connection)\/([0-9a-f]{2})\.json$/.exec(path)
      const subject = found?.[1] as Subject | undefined
      const entries = subject === undefined ? [] : [...verdicts.values()].filter((verdict) => verdict.subject === subject && pathOf(verdict.subject, verdict.id) === path)
      if (subject === undefined || entries.length === 0) {
        res.writeHead(404).end()
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        standard: 'orivon-web3-score/1', subject, bucket: found?.[2], entries: entries.map(({ id, name: label, level, names }) => ({ id, name: label, evaluated: '2026-11-13', trustlessity: { level }, ...(names === undefined ? {} : { names }) }))
      }))
    }
    if (held.has(path)) setTimeout(answer, HELD_BACK_MS)
    else answer()
  })
  return {
    address: `http://127.0.0.1:${String(port)}/score`,
    asked,
    judge: (subject, id, label, level, names) => { verdicts.set(`${subject}:${id}`, { subject, id, name: label, level, ...(names === undefined ? {} : { names }) }) },
    withdraw: (subject, id) => { verdicts.delete(`${subject}:${id}`) },
    holdBack: (subject, id) => { held.add(pathOf(subject, id)) },
    release: (subject, id) => { held.delete(pathOf(subject, id)) },
    close: async () => { await new Promise<void>((resolve) => { (server as Server).close(() => { resolve() }); (server as Server).closeAllConnections() }) }
  }
}

/** The grant of a site that was visited before: the origin may reach any server, as a person gave it while the site's files were checked. */
export function seedBroadGrant (userData: string, origin: string): void {
  const directory = join(userData, 'grants', originHash(origin))
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, 'grants.json'), JSON.stringify({
    origin, appName: 'A page of a claimed scheme', grants: { 'tcp.connect': { patterns: ['*:*'], grantedAt: Date.UTC(2026, 10, 13) } }
  }))
}

/** The identifier a provider files the installed integration `declarationId` under, from the record its install left; `origin` tells it from the browser's own record of the same declaration. */
export function installedIntegrationId (userData: string, declarationId: string, origin?: string): string | undefined {
  const record = readStoredGrants(userData).find((grant) => grant.declarationId === declarationId && (origin === undefined || grant.origin === origin))
  if (record === undefined) return undefined
  const identity = identityOfInstalled({ type: record.type, declarationId, declarationHash: record.declarationHash, bundleHash: record.bundleHash, fileHash: undefined, codeless: false })
  return identity === undefined ? undefined : integrationIdOf(identity)
}

/** The identifier a provider files the installed integration `declarationId` under in its `connection` bucket, which is how an installed source or name resolver is rated: the bundle its install pinned, as the record holds it. */
export function installedConnectionId (userData: string, declarationId: string): string | undefined {
  const bundleHash = readStoredGrants(userData).find((grant) => grant.declarationId === declarationId)?.bundleHash
  return bundleHash === undefined ? undefined : connectionIdOf(bundleHash)
}

/** What the Served by block of a site info page says, and the level its mark was drawn at (null for one that has none). */
export interface ServedBy {
  readonly text: string
  readonly mark: string | null
  readonly count: number
}

const SERVED_BY = '.served-by'

async function readBlock (popup: Page, page: string): Promise<ServedBy> {
  return await popup.evaluate(([scope, selector]) => {
    const blocks = Array.from(document.querySelectorAll(`${scope} ${selector}`))
    return {
      text: blocks[0]?.textContent ?? '',
      mark: blocks[0]?.querySelector('.served-mark')?.getAttribute('data-level') ?? null,
      count: blocks.length
    }
  }, [page, SERVED_BY] as const)
}

/** The Served by block of the Web3 Score page and of the main page of the site info, read after a real click on the shield and on Back (photographed under `shot` when it is named); a popover the shell closes as the page settles is opened again. */
export async function readServedBy (app: ElectronApplication, chrome: Page, shot?: string): Promise<{ readonly score: ServedBy, readonly main: ServedBy }> {
  for (let attempt = 0; ; attempt++) {
    try {
      await chrome.waitForTimeout(600)
      await chrome.click('#web3-score-btn')
      if (!await waitFor(async () => await popoverShown(app, '/site-info/'), 8_000)) throw new Error('the site info popover did not open')
      const popup = findSiteInfo(app) as Page
      await popup.locator(`#web3-page ${SERVED_BY}`).waitFor({ timeout: 15_000 })
      const score = await readBlock(popup, '#web3-page')
      if (shot !== undefined) await shoot(app, chrome, popup, `${shot}-score`)
      await popup.locator('#web3-page .back-row').click({ timeout: 8_000 })
      await popup.locator(`#main-page ${SERVED_BY}`).waitFor({ timeout: 15_000 })
      const main = await readBlock(popup, '#main-page')
      if (shot !== undefined) await shoot(app, chrome, popup, `${shot}-main`)
      await chrome.click('#web3-score-btn')
      await waitFor(() => findSiteInfo(app) === undefined, 5_000)
      await chrome.waitForTimeout(400)
      return { score, main }
    } catch (error) {
      if (attempt >= 3) throw error
      await waitFor(async () => !(await popoverShown(app, '/site-info/')), 3_000)
    }
  }
}

/** The toolbar shield now: the level it is painted at and what its label says. */
export async function shieldNow (chrome: Page): Promise<{ level: string | null, label: string }> {
  return await chrome.evaluate(() => ({
    level: document.querySelector('#web3-score-btn .web3-shield')?.getAttribute('data-level') ?? null,
    label: document.querySelector('#web3-score-btn')?.getAttribute('aria-label') ?? ''
  }))
}
