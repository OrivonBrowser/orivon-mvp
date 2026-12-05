// Transcribed from docs/architecture/capability-api.md's "orivon.fetch" section.
//
// fetch.ts - Reading any address the way a tab loads it (ADR-TBD-orivon-fetch-reads-any-address-the-way-a-tab-loads-it)
//
// Held in its own file so capability-api.ts stays under the source-size
// limit; `Orivon.fetch` there is the only member that points here.

/**
 * What a call may say besides the address. Nothing else is read: a key this
 * type does not name rejects `'invalid'`, so a later option can be added
 * without an old page meaning something new. Only own data properties are
 * read: an accessor, in `init` or in `headers`, rejects `'invalid'` without
 * being run.
 */
export interface OrivonFetchInit {
  /**
   * `'GET'` when omitted. `'HEAD'` answers the head with a `null` body. The
   * value is exactly `'GET'` or `'HEAD'`, in capitals; any other, `'get'`
   * included, rejects `'invalid'`.
   */
  readonly method?: 'GET' | 'HEAD'
  /**
   * Aborting it before the head arrives rejects the call `'closed'`; aborting
   * it while the body is being read errors the body's stream with the same
   * `'closed'`. The browser's closed set of errors has no `AbortError`, so a
   * page that tests for one by name never matches. A value that is not an
   * `AbortSignal` rejects `'invalid'`.
   */
  readonly signal?: AbortSignal
  /**
   * A plain object whose only key is the lowercase `range`, the one request
   * header a page may choose: a single byte range in the form HTTP defines
   * (`'bytes=0-99'`, `'bytes=100-'`, `'bytes=-500'`). A `Headers` object, a
   * list of pairs, `Range` written with a capital, any other key, or a `range`
   * that is not one such range rejects `'invalid'`. A server that honours it
   * answers 206 and the part; one that does not answers 200 and the whole.
   */
  readonly headers?: { readonly range?: string }
}

/**
 * What a read answers: a web `Response`, so a page's code for `fetch()` works
 * on it unchanged, with `checked` added. The properties below are the ones
 * whose meaning is Orivon's; the rest are as the web defines them.
 *
 * - `status`, `statusText` and `headers` are as the server (or the scheme's
 *   integration) answered, except that `set-cookie` and `set-cookie2` are
 *   dropped and every header whose name starts with `x-orivon-` is removed:
 *   those are the browser's own and say nothing about the site. `statusText`
 *   is the server's reason phrase when a `Response` can carry it, else empty.
 * - `body` is a stream the page reads at its own pace; the browser sends no
 *   more than the page has taken. It is `null` for a HEAD read and for status
 *   204, 205 and 304. `type` is `'default'`: the browser never answers
 *   `'cors'` or `'opaque'`, since no cross-origin check was made. The
 *   browser sends at most `LIMITS.readWindowBytes` ahead of what the page has
 *   read, so a body it still holds bytes of keeps its place among
 *   `LIMITS.concurrentFetches` until the page reads it to its end, cancels
 *   it, or drops it and it is collected; one the browser has sent whole
 *   frees its place unread.
 * - A path the content does not hold, under a name or a content address
 *   whose content was found, is an answer, not a failure: a `Response` with
 *   status 404, no body, and `checked` true when the content was checked as
 *   `checked` below says. A Web2 server's own 404 is
 *   answered as the server sent it, body included, with `checked` false.
 * - `clone()` is the web's: it keeps `status`, `statusText`, `headers` and the
 *   body, and loses `url`, `redirected` and `checked`, because those are
 *   properties of this object alone. Read them before cloning.
 */
export interface OrivonFetchResponse extends Response {
  /**
   * The address the read ended at, written as a page writes it, never as the
   * browser reached it: `ipfs://<cid>/p`, `https://vitalik.eth/x`, an
   * integration's own `fixproto://hello/`. After redirects it is the last
   * address.
   */
  readonly url: string
  /**
   * True only when the read followed a redirect the server (or the scheme's
   * integration) made. A scheme endpoint's own canonicalising redirect, which
   * only rewrites the address into the form pages write, does not count.
   */
  readonly redirected: boolean
  /**
   * True only when the bytes were checked against the content address the
   * name or the scheme named (an `ipfs://` or `bzz://` reference, or a name's
   * content record), by Orivon or by the reader that serves that kind of
   * address, and no Web3 Score provider the person has on rates that reader
   * Level 1. Orivon checks what its own sources read. For a kind of address
   * whose reader is an integration (the one that serves `ipfs://` is one),
   * the reader's own check of the bytes is the check: it counts when nobody
   * has rated the reader, or a provider rated it Level 2 or above, and never
   * when a provider rated it Level 1. Either way every byte the body delivers
   * was checked before it was delivered. A check that fails before the head
   * rejects the call. A file
   * too large for the browser to hold is checked block by block as it
   * streams, after the head, so a block that fails its check, or cannot be
   * fetched, ends the body's stream with `'reset'`, never a short body that
   * reads as whole. False for an integration's own scheme and for any Web2
   * site, which nothing names a content address for: `false` says nothing
   * was checked, never that something failed.
   */
  readonly checked: boolean
}

/**
 * `orivon.fetch`: reads an address through the browser's own pipeline, the
 * way a tab of the calling page would load it, and answers a `Response`.
 * Needs the `fetch` grant; ungranted, the call rejects `'denied'` and asks
 * nothing. It is a call of the page's own: in a Worker, in a child process the
 * page forked and in the child host, `orivon.fetch` is present but always
 * rejects `'unavailable'` at once, reads nothing and carries no `platformCode`.
 *
 * `input` is a string, at most 2,048 characters (a `URL` or a `Request` is not
 * one and rejects `'invalid'`), and one of:
 * - a bare domain, `vitalik.eth` or `example.com`;
 * - an `https:` or `http:` address on a name;
 * - an address on a scheme an installed integration serves, such as
 *   `ipfs://`, `bzz://` or `web3://`: which schemes exist is decided by the
 *   integrations the person has, never by a list here.
 *
 * Writing a scheme asks that protocol. A domain written without one is
 * decided the way the address bar decides it, by the person's Name
 * resolution priority: the read goes where a tab typing the same text would
 * go, so a name an integration answers is read through it, and a name the
 * built-in engine answers is read there. Text the address bar would search
 * for rejects `'invalid'`; the read never searches.
 *
 * How it is read: as a tab of the calling page would load it, with the same
 * route, tunnel and resolvers, the same checks of the bytes and the same
 * refusals of a name the person's settings hold back. What a tab carries and
 * this does not: cookies, credentials, a referrer, the page's origin and a
 * protocol scope, so a scheme an integration serves only to the pages of its
 * own scheme answers `'unavailable'` with `platformCode` `'opens-only'`, from
 * a page of that scheme as well. No CORS check is made, so a site that does
 * not allow other sites to read it is read all the same. It never asks the
 * person and never shows a sheet.
 *
 * What it never reaches: this computer and the person's local network, by
 * any spelling or by any name that resolves there. A refusal gives the page
 * no reason, so a page cannot map a network by what is refused. What a page
 * can learn: whether the person's resolvers answer a name, since one that
 * does and one that does not end differently; the grant's prompt says so.
 *
 * Rejects, with the closed codes of `errors.ts`:
 * - `'denied'`: no live `fetch` grant. Never carries a `platformCode`.
 * - `'invalid'`: `input` is not a string or is longer than 2,048
 *   characters; text the address bar would search; a value that is not an
 *   address; `file:`, `data:`, `blob:`, `javascript:`, `about:` or one of the
 *   shell's own schemes; credentials in the address; a written `localhost` or
 *   an address literal that is not public; on a name the built-in engine
 *   decides, a port other than the scheme's default; a bad `init` (method,
 *   key, `range`, `signal`); or a name the browser's verifier called not a
 *   valid name.
 * - `'unavailable'`: a scheme-shaped input no installed integration serves
 *   (installing one may make it work); a page the browser's verifier answered
 *   in place of the content, whose `platformCode` is the kind of page
 *   (`'not-synced'`, `'unavailable'`, `'unverifiable'`, `'unsupported'`, a
 *   `'held'` kind, `'no-integration'`, `'opens-only'`, or `'not-found'` for a
 *   name with no content to read); a name that resolves to nothing or to an
 *   address inside, and every refusal of the fences above, which carry no
 *   `platformCode`; a name on the integration path whose connection its
 *   front refused or could not make, with no `platformCode`; more than 20
 *   redirects; a redirect to a scheme no installed integration serves; a call
 *   made by a caller that has a route of its own (an installed app that is
 *   routed, or a website with a tunnel entry of its own; a website routed only
 *   because the whole browser is has none); a read of an installed app's
 *   address while that app's session is not yet on its route, with no
 *   `platformCode`; and any call made in a Worker, a forked child or the
 *   child host, which reads nothing.
 * - `'unreachable'`: the connection, the TLS handshake or the name lookup
 *   failed for a public address other than such a name; `platformCode` is
 *   the network error.
 * - `'reset'`: the peer reset the connection after the head arrived, or the
 *   body ended before its length: a block of a streamed file failed its check
 *   or could not be fetched after the head.
 * - `'timeout'`: no head within `LIMITS.fetchHeadMs`, or a body that sent
 *   nothing for `LIMITS.fetchBodyIdleMs`.
 * - `'closed'`: `init.signal` aborted (see `OrivonFetchInit.signal`).
 * - `'limit'`: more than `LIMITS.concurrentFetches` reads of this origin hold
 *   an open head or body, or the control channel refused for rate.
 * - `'revoked'`: the grant was withdrawn while the head was pending, which
 *   rejects the call, or while a body was open, which errors the body's
 *   stream with it.
 */
export type OrivonFetch = (input: string, init?: OrivonFetchInit) => Promise<OrivonFetchResponse>
