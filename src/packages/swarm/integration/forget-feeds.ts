// What a Delete of a site does to the feeds the page keeps for it: each id the Delete ended loses every feed kept under it. A Clear tells no id, so the feeds stay.
import type { FeedKeys } from '../publisher/feed-keys.js'

/** Drops the feeds kept under each of `siteIds`. Every id is tried even when one fails, and the first failure is thrown after the last. An empty list drops nothing. */
export async function forgetFeeds (feeds: Pick<FeedKeys, 'dropCaller'>, siteIds: readonly string[]): Promise<void> {
  let failed: unknown
  for (const id of siteIds) await feeds.dropCaller(id).catch((error: unknown) => { failed ??= error })
  if (failed !== undefined) throw failed instanceof Error ? failed : new Error('a feed could not be removed')
}
