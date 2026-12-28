// The bounds of the table of mounted sites: how long a proven name is served, how many names are kept, and how many are proven at once.

/** How long a proven name stays fresh -- served with no re-check at all. */
export const SITE_TTL_MS = 2 * 60_000
/** Past `SITE_TTL_MS` but within this age, a name that once proved keeps
 * being served (a background re-prove runs to refresh it) rather than
 * making every request past the TTL wait on one, or fail outright because
 * a single re-prove attempt hit a transient RPC blip. Real browser caching
 * already works this way (`stale-while-revalidate`); this gives `.eth` the
 * same tolerance instead of a hard cliff at `SITE_TTL_MS`. */
export const STALE_SERVE_MS = 10 * 60_000
/**
 * A name whose last proof is younger than this is served from the reads that proof would start, before the new proof answers, which then runs behind the
 * page as it does for a stale mount. 0: every load waits for its proof. Above 0 an unproved record reaches the page.
 */
export const SERVE_BEFORE_PROOF_MS: number = 0
/** A failed re-prove is not retried instantly -- this paces the retries a
 * burst of requests past the TTL would otherwise each trigger. */
export const FAILURE_TTL_MS = 5_000
/** A light client fed a lie it keeps rejecting retries for over a minute; a tab gets its answer sooner. */
export const MOUNT_TIMEOUT_MS = 45_000
/** Names kept at once, the least recently used dropped first: any page can make the host look up any number of names. */
export const MAX_SITES = 64
/** Names being proven at once. The rest wait, inside their own deadline. */
export const MAX_CONCURRENT_MOUNTS = 4
/**
 * Of `MAX_CONCURRENT_MOUNTS`, the places only the mount of a page the person asked to open may take: the names a page's own files or frames ask for
 * stop at the rest, so a page that names many slow names cannot keep the person's next page waiting behind them. Provisional: one in four is what
 * keeps the others' pace close to what it was, and a measured load of a busy page would settle it.
 */
export const PAGE_MOUNT_ROOM = 1
/**
 * How many names one principal's reads may have being proven at once, in a table that gives each partition a share: the share of a source's block fetches that one
 * partition holds (a source answers a third of the fetches its twelve slots allow one partition), so a principal that reads alone proves as many names as it has
 * fetches. The names it asks for that nobody serves fill its own share and no more. *Provisional*: the share a reader gives one partition is that reader's to say.
 */
export const MAX_MOUNTS_PER_PRINCIPAL = 4
/** The mounts a table of principals' reads proves at once: three shares, so three principals that each ask for names nobody serves fill it and no two do. */
export const MAX_CONCURRENT_CODE_MOUNTS = 3 * MAX_MOUNTS_PER_PRINCIPAL
