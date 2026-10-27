// The options of the fetch that loads a record's web server. It has no cap of its own: Chromium's per-profile connection limit already bounds the pages of a session, so a cap here would only let one site's slow streams queue another name's record loads.
export const RECORD_FETCH_OPTIONS = { allowHttp: true, allowRedirect: true, maxSocketsPerOrigin: Infinity } as const
