// The page's half of the one-time move of the feeds an earlier version made: the browser offers one file of records (each sealed for this page's principal, each already named by the id of the site it is for) and
// the page opens them with `orivonIntegration.secrets` and keeps them in its own vault, where the feeds of a site are kept. All or nothing: a record that cannot be kept takes back the ones this attempt kept, and
// nothing is confirmed. A record the page already holds is its own and is left as it is. Plain TypeScript for a Chromium page.
import type { PageVault } from '../publisher/page-vault.js'
import { fromBase64 } from './secret.js'
import type { SecretsApi } from './secret.js'

/** The ids a record may carry: a feed's (`fk-<site>-<label>`) and a site's count of writes (`fb-<site>`). */
const RECORD_ID = /^(?:fk|fb)-[0-9a-f]{24}(?:-[0-9a-f]{24})?$/
const MOST_RECORDS = 4096

export interface FeedCarry {
  /** Keeps what the file holds; `carried` when every record is held now, `failed` when none was kept. */
  readonly keep: (text: string) => Promise<'carried' | 'failed'>
  /** Takes back the records the last `keep` wrote. */
  readonly undo: () => Promise<void>
}

export function createFeedCarry (deps: { readonly vault: Pick<PageVault, 'put' | 'get' | 'has' | 'remove' | 'persistent' | 'ready'>, readonly secrets: SecretsApi | undefined }): FeedCarry {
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
        for (const [id, record] of opened) {
          if (deps.vault.has(id)) continue
          if (!await deps.vault.put(id, record)) throw new Error('a record could not be kept')
          written.push(id)
        }
        return 'carried'
      } catch {
        await undo()
        return 'failed'
      }
    }
  }
}
