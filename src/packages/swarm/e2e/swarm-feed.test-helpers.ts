// What the specs of the feeds the Swarm node's page keeps share: the page's vault read as counts (what it holds never leaves the page), the chunk of a feed's update as a reader checks it, and a call a site makes
// through the browser's gate, which asks the person about every update of a feed before the page is.
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { feedUpdateAddress, verifySoc } from '../library/chunk.js'
import { runCode } from '../../../../test/integrations/code-support.js'
import type { AppServer, StepOutcome } from '../../../../test/integrations/code-support.js'
import type { PublishNode } from '../../../../test/integrations/swarm-publish-support.js'
import { answerQuestion, questionGone } from '../../../../test/support/question-support.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { inNodePage, nodePageRuns } from './swarm-node-page.test-helpers.js'

/**
 * What the node's page keeps of the feeds, counted in the page: the feeds and the counts of writes its vault holds, how many feeds are readable as they are stored (kept unsealed), and how many hold a secret that
 * appears in what the node stand-in was sent. The page opens its own records to answer, so what it keeps never leaves it: only these counts do.
 */
export interface FeedStorage { readonly feeds: number, readonly counts: number, readonly unsealed: number, readonly sentToNode: number }

export async function feedStorageOf (target: ElectronApplication, node: PublishNode): Promise<FeedStorage> {
  const seen = node.seen.map((each) => `${each.path}?${each.query.toString()} ${each.body.toString('hex')}`)
  // The storage is made by the page as it starts: read before that, it would be opened with no store in it.
  await nodePageRuns(target)
  const found = await inNodePage<FeedStorage>(target, `(async (seen) => {
    const request = (made) => new Promise((resolve, reject) => { made.onsuccess = () => resolve(made.result); made.onerror = () => reject(made.error) })
    const db = await request(indexedDB.open('swarm-node'))
    const files = db.transaction('files', 'readonly').objectStore('files')
    const names = (await request(files.getAllKeys())).map(String)
    // Every record is read before any is opened: opening one waits on the page's secrets, and a transaction that has nothing queued by then is over.
    const stored = new Map(await Promise.all(names.map(async (name) => [name, new Uint8Array(await request(files.get(name)))])))
    const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
    const out = { feeds: 0, counts: 0, unsealed: 0, sentToNode: 0 }
    for (const name of names) {
      if (name.startsWith('vault/fb-')) out.counts++
      if (!name.startsWith('vault/fk-')) continue
      out.feeds++
      const bytes = stored.get(name)
      const record = JSON.parse(new TextDecoder().decode(await window.orivonIntegration.secrets.decrypt(bytes)))
      const asText = new TextDecoder().decode(bytes)
      if (asText.includes(record.key) || hex(bytes).includes(record.key) || asText.includes('"key"')) out.unsealed++
      if (seen.some((sent) => sent.includes(record.key))) out.sentToNode++
    }
    db.close()
    return out
  })(${JSON.stringify(seen)})`)
  if (found === undefined) throw new Error('the Swarm node page is not running')
  return found
}

/** The feed update chunk the node was given for update `index` of (owner, topic), checked as a reader would, and the reference it carries. */
export async function updateAtOn (node: PublishNode, owner: string, topic: string, index: bigint): Promise<{ reference: string } | undefined> {
  const address = feedUpdateAddress(owner, topic, index)
  const chunk = node.chunks.get(address)
  const verified = chunk === undefined ? undefined : await verifySoc(address, chunk)
  if (verified === undefined || verified.owner !== owner) return undefined
  return { reference: Buffer.from(verified.wrapped.subarray(16, 48)).toString('hex') }
}

/** How the gate's sheet names a reference: its start and its end, never the whole of it. */
export const shortened = (reference: string): string => `${reference.slice(0, 14)}...${reference.slice(-10)}`

/**
 * One call of a code's handle from a site's page, answering the gate's sheet with `label` when it draws one: the gate asks before the call reaches the page, about every marked call whose yes it does not
 * remember, so a call the page then refuses was asked about first. Returns what the page was told and whether the sheet was drawn.
 */
export async function callGated (shell: ElectronApplication, site: AppServer, view: Page, code: string, fn: string, args: unknown[], label: string): Promise<{ outcome: StepOutcome, asked: boolean }> {
  const pending = runCode(site, view, code, [{ fn, args }]).then((run) => run.steps[0] as StepOutcome)
  let finished = false
  void pending.then(() => { finished = true }, () => { finished = true })
  expect(await waitFor(async () => finished || !(await questionGone(shell)), 30_000)).toBe(true)
  const asked = !finished && !(await questionGone(shell))
  if (asked) await answerQuestion(shell, label)
  return { outcome: await pending, asked }
}
