// The page's half of the one-time move of the feeds an earlier version made: the browser offers one file of records (each sealed for this page's principal, each already named by the id of the site it is for) and
// the page opens them with `orivonIntegration.secrets` and keeps them in its own vault, where the feeds of a site are kept. All or nothing: a record that cannot be kept takes back the ones this attempt kept, and
// nothing is confirmed. A feed the page already holds under that id and label with another key is the page's own and is left as it is, and then the file is not confirmed either: the browser keeps its record,
// which is the earlier address of that site's feed, and offers the file again. A record the page holds with the same contents is held already. Plain TypeScript for a Chromium page.
import type { PageVault } from '../publisher/page-vault.js'
import { fromBase64 } from './secret.js'
import type { SecretsApi } from './secret.js'

/** The ids a record may carry: a feed's (`fk-<site>-<label>`) and a site's count of writes (`fb-<site>`). */
const RECORD_ID = /^(?:fk|fb)-[0-9a-f]{24}(?:-[0-9a-f]{24})?$/
const MOST_RECORDS = 4096

export interface FeedCarry {
  /**
   * Keeps what the file holds. `carried`: every record is held now, as the file has it. `collided`: the others are held, and a feed the page held with another key (or one it could not be asked about just now) is
   * left as it is, so the file is not to be confirmed. `failed`: none was kept.
   */
  readonly keep: (text: string) => Promise<'carried' | 'collided' | 'failed'>
  /** Takes back the records the last `keep` wrote. */
  readonly undo: () => Promise<void>
}

/** What the carry is given: where the feeds are kept, what opens them, and who is told how many feeds were left in the earlier file because the page held another under the same id and label. */
export interface FeedCarryDeps {
  readonly vault: Pick<PageVault, 'put' | 'read' | 'has' | 'remove' | 'persistent' | 'ready'>
  readonly secrets: SecretsApi | undefined
  readonly left?: (count: number) => void
}

/** A site's count of writes is the page's own once it holds one: the day's count of an earlier version never replaces it, and nothing is left behind for it. */
const isCount = (id: string): boolean => id.startsWith('fb-')

export function createFeedCarry (deps: FeedCarryDeps): FeedCarry {
  let written: string[] = []
  const undo = async (): Promise<void> => {
    for (const id of written.splice(0)) await deps.vault.remove(id).catch(() => undefined)
  }
  return {
    undo,
    keep: async (text) => {
      written = []
      try {
        const { secrets } = deps
        // Records kept for this run only would be lost at the next start, while the browser forgot its own: a page that cannot seal keeps none.
        if (secrets === undefined || !(await secrets.available()) || !(await deps.vault.persistent())) return 'failed'
        const { v, entries } = JSON.parse(text) as { v?: unknown, entries?: unknown }
        if (v !== 1 || typeof entries !== 'object' || entries === null || Array.isArray(entries)) return 'failed'
        const listed = Object.entries(entries as Record<string, unknown>)
        if (listed.length > MOST_RECORDS || !listed.every(([id, sealed]) => RECORD_ID.test(id) && typeof sealed === 'string')) return 'failed'
        await deps.vault.ready()
        const opened: Array<[string, string]> = []
        for (const [id, sealed] of listed) opened.push([id, new TextDecoder('utf-8', { fatal: true }).decode(await secrets.decrypt(fromBase64(sealed as string)))])
        let left = 0
        let unsure = false
        for (const [id, record] of opened) {
          if (deps.vault.has(id)) {
            if (isCount(id)) continue
            const held = await deps.vault.read(id)
            // A read nobody answered tells nothing of what the page holds: it is not a feed left, and the file is not confirmed, so the browser keeps its record and offers it again.
            if (held.state === 'refused') unsure = true
            else if (held.state !== 'ok' || held.secret !== record) left += 1
            continue
          }
          if (!await deps.vault.put(id, record)) throw new Error('a record could not be kept')
          written.push(id)
        }
        if (left > 0) deps.left?.(left)
        return left > 0 || unsure ? 'collided' : 'carried'
      } catch {
        await undo()
        return 'failed'
      }
    }
  }
}
