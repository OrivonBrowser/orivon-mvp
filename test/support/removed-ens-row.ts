// The id the built-in ENS row had. Core ships no such row now: `.eth` is answered by the package `orivon.ens`, whose row is `<origin>#ens` and whose identity in a judgement is its bundle hash.
// A spec that names this id asks about a row that no longer exists and is owed a rewrite against the package's row, which needs a run of the spec to do.
export const ENS_RESOLVER_ID = 'builtin:ens'
