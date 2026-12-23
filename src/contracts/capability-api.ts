// Transcribed from docs/architecture/capability-api.md's "v0 surface" section.
//
// capability-api.ts - What an app can ask for
//
// THIS IS THE DURABLE ASSET (ADR-0002). Apps call orivon.net.connect; beneath
// it that is a Node net.Socket in the main process today. The engine beneath
// may change, and no such change may be visible to an app already written:
// that property, not Electron, is what this file protects.
//
// DESIGN RULES THIS FILE OBEYS:
//   2. Network is async, full stop; fs gets one narrow synchronous exception
//      (ADR-0016, narrowing this rule from "everything is async" on
//      2026-09-10 -- see docs/architecture/capability-api.md's own rule 2 for
//      the reasoning). Node constructs sockets synchronously; across an IPC
//      boundary net cannot, so every orivon.net.* entry point still returns a
//      Promise, no exception. orivon.fs.readFileSync is the one call in this
//      file that does not: a local file read is sub-millisecond, and an
//      async-only fs does not slow a ported app's startup config read down,
//      it makes the call absent (the dependency calling it has no await to
//      offer). The mechanism -- ipcRenderer.sendSync on the page, a
//      shared-memory channel in a Worker of a cross-origin isolated app --
//      is invisible to the app either way.
//   3. Handles, not ambient authority. connect() returns a handle; later
//      operations reference it. Capability is checked ONCE, at acquisition,
//      which avoids TOCTOU and avoids re-authorising on every call.
//   4. Declare statically, grant dynamically.
//   5. No capability is implicit.

import type {
  DirectoryEntry,
  DirectoryHandle,
  FileHandle,
  FileStat,
  IdentityHandle,
  LookupAddress,
  SecureTcpSocket,
  TcpServer,
  TcpSocket,
  UdpSocket,
  WebContext
} from './handles.js'
import type { OrivonApp } from './app.js'
import type { ConnectOptions, IpFamily, SecureConnectOptions, SecureListenOptions } from './net-options.js'
import type { SecureTcpServer } from './secure-listen.js'
import type { OrivonTrust } from './trust.js'

export type { ConnectOptions, IpFamily, SecureConnectOptions, SecureListenOptions }

/** The root object injected into an app's page as `orivon`. */
export interface Orivon {
  readonly version: 0
  readonly app: OrivonApp
  readonly net: OrivonNet
  readonly fs: OrivonFs
  readonly id: OrivonId
  readonly web: OrivonWeb
  readonly secrets: OrivonSecrets
  readonly trust: OrivonTrust
}

/**
 * Which programs may reach a listening TCP port or a bound UDP socket
 * (ADR-0034, `manifest.js`'s `BindScopes`). `'local'` is reachable only by
 * other programs on this same device; `'network'` is reachable from the
 * local network, and the internet if the port is forwarded. Each is a
 * separately declared and granted capability -- `'network'` covers
 * `'local'`, never the reverse.
 */
export type BindScope = 'local' | 'network'

export interface OrivonNet {
  /**
   * Opens an outbound TCP connection. `host` may be a hostname or an address
   * literal; it is checked against the app's granted `tcp.connect` patterns
   * by the RESOLVED address, never by this string (security-model.md T12).
   * Rejects with `'denied'` if no granted pattern authorises the result, and
   * with `'closed'` if `opts.signal` is aborted first.
   */
  connect(opts: ConnectOptions): Promise<TcpSocket>
  /**
   * Opens an outbound TCP connection and performs the TLS handshake IN THE
   * BROKER, on the trusted side, using the encryption stack already in the
   * shipped runtime (ADR-0017) -- no new dependency, so Rule 8 is
   * unaffected. The app never handles ciphertext: the returned handle
   * carries plaintext bytes on `readable`/`writable`, exactly as
   * `connect()`'s does, plus what the handshake established
   * (`SecureTcpSocket`, ./handles.js).
   *
   * BY DEFAULT the broker validates the certificate chain against the
   * runtime's built-in roots and the certificate against `host`, and a
   * failure rejects the call. `SecureConnectOptions` below carries Node's
   * own `tls.connect` options for changing that -- trust anchors, skipping
   * verification, a client certificate, SNI, ALPN -- and each is honoured
   * as Node honours it: that choice is the app's own, made in its own code.
   *
   * `host` is checked against the app's granted `https.connect` patterns
   * BY THE HOSTNAME ITSELF, not the resolved address -- the one deliberate
   * departure from `connect()`'s matching rule, and safe rather than a
   * regression of T12 ONLY WHILE the handshake verifies the peer's
   * certificate for `host` against the built-in roots: that verification is
   * what binds the name to whoever answered, cryptographically, which is
   * exactly the binding a resolved-address match exists to approximate for
   * plain TCP. An option that removes that binding (`rejectUnauthorized:
   * false`, the app's own `ca`, or a `servername` other than `host`) makes
   * the broker ALSO resolve `host` once, require every address to pass the
   * rule `connect()` applies (security-model.md T12), and dial the address
   * it checked. So an option can only ever narrow what a grant reaches,
   * never widen it, and `servername` never takes part in the grant check.
   *
   * This is a capability distinct from `tcp.connect` (`manifest.js`'s
   * `HttpsCapability`) -- granting one never grants the other, and the raw
   * `connect()` path above is unchanged by this method's existence.
   *
   * Rejects with `'denied'` if no granted pattern authorises `host`, and
   * with `'invalid'` for an option of the wrong type, an oversized one, or
   * credentials the runtime cannot load. A failed handshake or a
   * certificate/hostname mismatch rejects with `'unreachable'` and a real
   * `platformCode` -- the attempt was one the app was permitted to make, so
   * it gets the true, specific reason (handle-contracts.md's Errors-section
   * owner decision, 2026-08-26), not a generic denial. `opts.signal` abandons
   * the attempt, handshake included, exactly as `ConnectOptions.signal`
   * says: the call rejects with `'closed'`.
   */
  connectSecure(opts: SecureConnectOptions): Promise<SecureTcpSocket>
  /**
   * Opens a TCP listening socket on `port`, checked against the app's
   * granted `tcp.listen.local` or `tcp.listen.network` patterns depending
   * on `scope` (ADR-0034). Omitted `scope` means `'local'`: reachable only
   * by other programs on this device. `'network'` binds every interface,
   * reachable from the local network and the internet if forwarded, and
   * needs the `network` grant specifically -- a `local` grant does not
   * cover it. `port: 0` asks the OS to pick; the real port is on the
   * returned `TcpServer.localPort` before this promise resolves (Handle
   * rule 3, ./handles.js). `TcpServer.localAddress` reports which
   * interface was actually bound (`127.0.0.1` for `'local'`, `0.0.0.0` for
   * `'network'`; the IPv6 forms under `family`, ./net-options.js).
   *
   * An IPv6 listener, `family: 'ipv6'`, is not one a page's own media or a
   * `web.embed` local pattern may load from: those reach IPv4 loopback only.
   */
  listen(opts: { port: number, scope?: BindScope, family?: IpFamily }): Promise<TcpServer>
  /**
   * Opens a listener exactly as `listen` does and serves TLS on it: the
   * handshake runs IN THE BROKER with the encryption stack already in the
   * shipped runtime (ADR-0017, ADR-0120), and the app reads and writes
   * plaintext. The app supplies its own certificate and key
   * (`SecureListenOptions`, ./net-options.js).
   *
   * The grant is `listen`'s own, `tcp.listen.local` or `tcp.listen.network`
   * by `scope`, and there is no capability of its own: what a grant shows a
   * person is who can reach the port, and TLS on top changes nothing about
   * that. (`connectSecure` has its own grant because its matching rule
   * differs from `connect`'s.)
   *
   * Rejects as `listen` does, and with `'invalid'` for an option of the wrong
   * type, an oversized or unknown one, missing credentials, or credentials
   * the runtime cannot load (a key that does not match its certificate, a
   * wrong passphrase). Not offered: several certificates chosen by SNI,
   * replacing a running listener's certificate, session-ticket and
   * resumption options.
   */
  listenSecure(opts: SecureListenOptions): Promise<SecureTcpServer>
  /**
   * Binds a UDP socket on `port`, checked against `udp.bind.local` or
   * `udp.bind.network` depending on `scope` (ADR-0034). Same `scope`
   * default, grant relationship, `family` and `port: 0` behaviour as `listen`.
   */
  udpBind(opts: { port: number, scope?: BindScope, family?: IpFamily }): Promise<UdpSocket>
  /**
   * Resolves `hostname` on the app's behalf -- DNS resolution happens IN
   * THE BROKER (D-0006), because a sandboxed renderer has no resolver of
   * its own and no pure-JS polyfill can answer one (A107): a ported
   * dependency that calls `dns.lookup` directly is a real, confirmed case
   * (`k-rpc-socket`, resolving a DHT bootstrap peer named by hostname), not
   * a hypothetical one.
   *
   * BOUNDED BY THE APP'S OWN NETWORK GRANT, NOT A SEPARATE CAPABILITY
   * (d-0030) -- there is no `dns` grant to request or revoke; this rides
   * whatever `tcp.connect`, `https.connect` and `udp.send` patterns
   * (manifest.js) the app already holds. Resolving a name is an
   * exfiltration channel in its own right: `what-i-stole.attacker.example`
   * carries data out through the resolution itself, even for a host the
   * app could never actually connect to. An unbounded resolver would hand
   * every network-capable app a covert channel to anywhere, so `hostname`
   * is checked against the HOST portion of the app's held outbound
   * patterns -- the same patterns `connect`, `connectSecure` and a
   * `UdpSocket`'s own `writable` (./handles.js) already check their own
   * resolved or requested addresses against. An
   * app holding a `"*:*"` pattern on any of those (unlimited network) gets
   * unlimited lookups, because it can already reach anywhere this opens
   * nothing new; an app holding only specific hosts may resolve only
   * those. Rejects with 'denied', uniform and detail-free like every other
   * 'denied' in this file (errors.ts), when no held pattern's host
   * authorises `hostname`.
   *
   * Rejects with 'unreachable' -- errors.ts already lists a DNS failure
   * under that code -- and a real `platformCode` (e.g. Node's own
   * `ENOTFOUND`) when `hostname` was one the app was permitted to resolve
   * but resolution itself found nothing, the same "true reason for a
   * permitted attempt" rule `connect`'s own errors already follow.
   *
   * Returns every address the resolver gave, IN THE ORDER IT GAVE THEM --
   * never re-sorted, never reduced to one, so `orivon-node-shim`'s own
   * `dns.lookup` can present Node's `{ all: true }` shape directly and its
   * default single-result shape by taking this array's first entry, with
   * no second round trip either way.
   */
  lookup(opts: { hostname: string }): Promise<readonly LookupAddress[]>
  /**
   * This computer's own addresses on the networks it is on, for a site that
   * tells a peer where to reach it. Requires a `tcp.listen.network` or
   * `udp.bind.network` grant; rejects with `'denied'` otherwise.
   *
   * Answers addresses only: no interface names and no hardware addresses.
   * Left out: loopback, link-local, an IPv6 address built from the card's
   * hardware address, and the addresses of tunnels, VPNs and virtual cards,
   * as far as the system lets them be told apart. Temporary IPv6 addresses
   * cannot be told from stable ones, so both are listed. An address listed is
   * not a promise that a peer reaches it: a firewall may refuse.
   *
   * Empty when a listener reachable from the network would be refused: the
   * app's traffic goes through the person's proxy or tunnel, or the system
   * has a proxy configured.
   *
   * `undefined` in a browser that does not offer it.
   */
  localAddresses(): Promise<readonly LookupAddress[]>
}

/**
 * Rooted at the app's files directory. `..` traversal is rejected, resolved
 * and confined IN THE BROKER, never trusted from the renderer. Outside access
 * exists only through userSelected.
 *
 * The app's CODE CACHE is read-only to the app (ADR-0003): an app that could
 * rewrite its own code would escape the manifest its grants were issued
 * against.
 *
 * BYTE-ORIENTED, SETTLED (owner decision, 2026-09-09, `open-questions.md`
 * A12). No encoding option anywhere on this interface -- text decoding is
 * `orivon-node-shim`'s job, one layer up, alongside the file cursor it
 * already owns (`handle-contracts.md`'s FileHandle section). This confirms the
 * reading these signatures already carried; nothing here changed shape to
 * reach this status, only the PROVISIONAL marker it used to carry is gone.
 */
export interface OrivonFs {
  readFile(path: string): Promise<Uint8Array>
  writeFile(path: string, data: Uint8Array): Promise<void>
  /**
   * Synchronous read (ADR-0016). The caller genuinely blocks until this
   * returns: on the page, over the runtime's synchronous renderer-to-main
   * channel; in a Worker of a cross-origin isolated app, in `Atomics.wait`
   * over shared memory. Both present this exact signature, so no app can
   * tell which one answered it.
   *
   * The one exception design rule 2 grants (see this file's header comment)
   * and it is narrow on purpose: permitted because `readFileSync`-shaped
   * calls are how a ported Node dependency reads its own configuration
   * before anything else runs, usually from code the porting developer does
   * not control, and an async-only `fs` did not make that call slow -- it
   * made it absent, throwing the app before it ever renders.
   *
   * Same confinement and the same closed error set as `readFile`, but
   * THROWN rather than rejected -- a synchronous call has no Promise to
   * reject. On the page a chatty caller freezes the renderer for the
   * duration of every call; that cost is the app's own and is visible, not a
   * reason to widen this exception to any other `fs` method here.
   */
  readFileSync(path: string): Uint8Array
  open(path: string, flags: string): Promise<FileHandle>
  mkdir(path: string, opts?: { recursive?: boolean }): Promise<void>
  /**
   * The names in a folder, and with `kinds: true` what each one is, from one call where `stat` per name would cost one
   * each (`DirectoryEntry` says how a browser without the option shows).
   *
   * '.' (and any relative spelling of it) names the app's own files folder itself, to list and to `stat`, and for
   * nothing else: no call creates, writes, renames or removes it. A browser without this rejects 'denied'.
   */
  readdir(path: string, opts: { kinds: true }): Promise<readonly DirectoryEntry[]>
  readdir(path: string): Promise<readonly string[]>
  stat(path: string): Promise<FileStat>
  rm(path: string, opts?: { recursive?: boolean }): Promise<void>
  /**
   * Removes a folder only if it is empty, in one step. A folder with something in it rejects 'exists' with
   * `platformCode` 'ENOTEMPTY'; anything that is not a folder (a file, or a link) rejects 'invalid' with 'ENOTDIR';
   * nothing there rejects 'notFound'; the app's own files folder itself rejects 'denied'. `undefined` on a browser
   * without it.
   */
  rmdir(path: string): Promise<void>
  /**
   * Sets the dates of a file or folder of the app's own files, in milliseconds since 1970: what `atimeMs` or
   * `mtimeMs` leaves out stays as it is (to the microsecond). At least one is given. Each is a finite number from 0 to
   * `LIMITS.maxFileTimeMs`, or the call rejects 'invalid' and changes nothing. A link that stays inside is followed,
   * one that leads outside rejects 'denied'.
   *
   * `stat` then answers the `mtimeMs` set, to within the precision the disk keeps (two seconds on some removable
   * disks); it does not report the access date. A later write sets the modification date to the time of the write,
   * and the system may move the access date whenever the file is read. `undefined` on a browser without it.
   */
  utimes(path: string, times: { readonly atimeMs?: number, readonly mtimeMs?: number }): Promise<void>
  /**
   * Sets the permission bits of a file or folder of the app's own files; `stat` answers them as `mode`. `mode` is up
   * to 0o777 and leaves the owner able to read and write (and search a folder), so the browser can keep reading and
   * removing what the app stores; anything else, the special bits included, rejects 'invalid'. The files folder, and a
   * link that leads outside, reject 'denied'. On Windows nothing changes. `undefined` on a browser without it.
   */
  chmod(path: string, mode: number): Promise<void>
  rename(from: string, to: string): Promise<void>
  /**
   * The OS picker -- files, or (`directory: true`) a single folder. The
   * app declares which it needs; native chrome shows the matching dialog.
   * The user's choice IS the consent for either shape -- no separate
   * grant.
   *
   * FOLDERS ARE NOT FILES, by design, not oversight (d-0029): a picked
   * folder becomes a `DirectoryHandle` (./handles.js), never a `FileHandle`
   * wearing a directory's clothes -- see that interface's own doc comment
   * for what operations it offers and how its confinement works, and
   * `FileHandle`'s own doc comment for what persists across a restart and
   * how to revoke it (both handles share the same D-0007 answer).
   *
   * OVERLOADED ON THE LITERAL `directory` VALUE, so the return type is
   * honest for both shapes with no union and no cast at the call site:
   * pass `directory: true` and the result is already typed
   * `DirectoryHandle | null`. `multiple` applies only to the file shape -- a
   * native folder picker offers one folder per pick, so pairing it with
   * `directory: true` would be an option that silently does nothing,
   * which is the same "no implicit capability" spirit design rule 5 states
   * for grants, applied here to an option rather than a permission.
   *
   * A picked folder resolves `DirectoryHandle | null` -- null on
   * cancellation, matching the true cardinality (at most one folder, never
   * a list of them) rather than forcing an empty array the way the file
   * shape below does. Cancelling the file picker resolves an empty array;
   * declining either dialog is never a rejected promise, because declining
   * a picker is not a failure.
   *
   * A USER ACTIVATION IS REQUIRED, as the web's own pickers require one: a
   * click or key press in the calling page a moment before. Called without
   * one, this rejects 'denied' and shows no dialog, so a page cannot raise an
   * OS dialog on its own. SOME FOLDERS ARE REFUSED: the browser's own data
   * directory, any folder inside it or containing it, a filesystem root, and
   * the home folder itself. The picker says why, and the call resolves as a
   * cancellation (null, or an empty array), since the person chose nothing
   * the app may have.
   */
  userSelected(opts: { directory: true }): Promise<DirectoryHandle | null>
  userSelected(opts?: { directory?: false, multiple?: boolean }): Promise<readonly FileHandle[]>
}

/**
 * TWO KINDS OF IDENTITY, and conflating them is a recorded past error
 * (capability-api.md's "Two kinds of identity" section).
 *
 * APP KEYS -- publicKey/sign -- are per-origin and silent. They need no
 * consent because they cannot link users across apps.
 *
 * NAMED IDENTITIES -- requestIdentity -- are cross-origin BY DESIGN, behind an
 * explicit connect prompt per site. Nostr requires this: an npub must be the
 * SAME across every client, or follows, posts and identity fragment per
 * client. The original draft said `id` yields per-origin keys only, which
 * cannot support Nostr at all.
 *
 * The seed is never exposed and raw key export is not a capability at any
 * tier. Derive a distinct secret per (label, curve) with length-prefixed
 * HKDF -- one scalar reused across two schemes voids the security argument
 * for both.
 */
export interface OrivonId {
  /** derive(seed, "app", origin). Silent, no prompt. A local file's origin is its `file:` URL: a moved or renamed file has other keys. */
  publicKey(opts: { curve: string }): Promise<Uint8Array>
  /** Signs `payload` with the same per-origin key `publicKey` returns for this `curve`. Silent, no prompt. */
  sign(opts: { curve: string, payload: Uint8Array }): Promise<Uint8Array>
  /** derive(seed, "identity", identityId). Triggers the connect prompt. */
  requestIdentity(opts: { kind: string }): Promise<IdentityHandle | null>
}

/**
 * ADR-0019. What this adds over `https.connect` is exactly one thing: a script
 * environment whose `location.origin` is a site the person named at consent.
 * An app holding `https.connect` for that host can already send it any request
 * and read any response (ADR-0017); it cannot, without this, run a script AS
 * that site -- which is what a site's own origin-bound bot-check requires.
 */
export interface OrivonWeb {
  /**
   * Opens an isolated context: an empty document whose origin is `origin`, in
   * a storage partition that holds nothing when it opens and is cleared when
   * it closes.
   *
   * THE CONTEXT HAS NO `orivon.*`, NO COOKIES, AND IS NEVER DISPLAYED. It
   * cannot navigate, open windows, download, or be granted any web
   * permission. It has no network of its own: every request it makes is
   * authorised against THIS app's `https.connect` grant, exactly as if the
   * app had made it, so a host the app may not reach, the context may not
   * reach either.
   *
   * Rejects 'invalid' unless `origin` is an exact https origin; 'denied'
   * unless a live `web.context` grant names it exactly (never saying which of
   * the two failed); 'limit' past `LIMITS.webContexts` open at once.
   */
  openContext(origin: string, options?: WebContextOptions): Promise<WebContext>
  /**
   * ADR-0039. Sets the script that runs first in every page this app shows
   * inside itself (`manifest.js`'s `EmbedCapability`): before that page's
   * own code, in the page's main world, whatever the page's own
   * Content-Security-Policy says. A classic script, called with one
   * argument, `orivonEmbed`, a bridge to the app's own `<webview>` element:
   * `orivonEmbed.sendToHost(channel, ...args)` reaches the element's
   * `ipc-message` event, and `orivonEmbed.on(channel, listener)` hears the
   * element's `send(channel, ...args)`. Nothing else is placed on the page's
   * `window`; what the script exposes there is its own choice.
   *
   * Replaces any script set earlier, and the empty string clears it. Reaches
   * pages loaded after the call, never one already showing, and a page's top
   * frame only, never a frame inside it.
   *
   * Rejects 'denied' without a live `web.embed` grant; 'invalid' unless
   * `source` is a string; 'limit' past `LIMITS.embedScriptBytes`.
   */
  setEmbedScript(source: string): Promise<void>
}

/**
 * ADR-0047. A page an app shows inside itself (`manifest.js`'s
 * `EmbedCapability`) asked for a new window: `window.open`, or a link or a
 * form with a `target`. The window never opens. The `<webview>` element
 * showing the page fires `orivon-popup`, a `CustomEvent` that bubbles, with
 * this as its `detail`; what happens next is the app's choice, under its
 * own grants (an app with a tab strip opens `url` in a new element).
 */
export interface EmbedPopup {
  /** The address asked for, on any scheme: `about:blank` when the page named none, `''` when longer than `LIMITS.embedEventUrlBytes`. */
  readonly url: string
  /** How it was asked, in Electron's window-open words: a plain `target` link is `'foreground-tab'`, a modifier or middle click `'background-tab'`, `window.open` with features or a shift-click `'new-window'`. */
  readonly disposition: 'default' | 'foreground-tab' | 'background-tab' | 'new-window' | 'other'
  /** The window name the page gave (`target`, or `window.open`'s second argument); `''` when it gave none. */
  readonly frameName: string
  /** The asking page's address as a `Referer` header would carry it; `''` when the page sends none. */
  readonly referrer: string
  /** `'POST'` for a form posted to a new window. Its body is NOT carried, so loading `url` is a different request from the page's. */
  readonly method: 'GET' | 'POST'
}

/**
 * ADR-0047. A page an app shows inside itself started a download. The
 * transfer is cancelled and no file is written; the element fires
 * `orivon-download`, a bubbling `CustomEvent` with this as its `detail`,
 * and an app that wants the file gets it by its own means, under its own
 * grants. ONLY A DOWNLOAD THE GRANT ADMITS AS A DOCUMENT gets this far: a
 * link to a file on an origin outside `EmbedCapability.origins` is refused
 * as any document load there is, and no event fires.
 */
export interface EmbedDownload {
  /**
   * Where the bytes were coming from, after any redirect; `''` when longer
   * than `LIMITS.embedEventUrlBytes`. An app can fetch an `http(s)` one
   * again unless the answer needed the page's cookies or a posted form; a
   * `blob:` one is readable only inside the page, through the element,
   * until the page revokes it; a `data:` one carries the file itself.
   */
  readonly url: string
  /** The file name the server or the page suggested: a bare name, never a path. */
  readonly filename: string
  /** The content type the server stated; `''` when it stated none. */
  readonly mimeType: string
  /** The size the server stated, in bytes; `0` when it stated none. */
  readonly totalBytes: number
}

/** ADR-0047's two `<webview>` events by name, for a typed `addEventListener`. Both bubble. */
export interface EmbedEventMap {
  readonly 'orivon-popup': CustomEvent<EmbedPopup>
  readonly 'orivon-download': CustomEvent<EmbedDownload>
}

export interface WebContextOptions {
  /** The viewport the document reports, in CSS pixels. Default 1920 x 1080; each clamped to 1..7680. */
  readonly width?: number
  readonly height?: number
}

/**
 * ADR-0033. An origin-bound encrypt/decrypt pair, backed by the OS keyring
 * through Electron `safeStorage` -- what lets an app hold a secret across
 * restarts without ever holding, or being able to derive, the identity seed
 * itself. `ADR-0003`'s "no app, ever" still governs the seed; this is a
 * SEPARATE, derived secret, one per origin, the same relationship `id`'s app
 * keys already have to the seed they come from.
 *
 * BYTES ONLY, like every other capability here (`OrivonFs`'s A12 precedent):
 * an app decides its own encoding one layer up.
 *
 * `decrypt` rejects `'invalid'` for bytes this origin's key did not
 * produce -- there is no cross-origin decrypt, by construction, not by a
 * check that could be bypassed: the key itself is derived per origin.
 */
export interface OrivonSecrets {
  /**
   * Whether `encrypt` can succeed right now. `false` when the person holds
   * no live `secrets` grant, OR when the seed this origin's key derives from
   * is session-only (no OS keyring reachable) -- ciphertext made from a
   * session-only seed cannot be decrypted after a restart, so an app that
   * checks first can choose not to rely on it rather than lose data
   * silently. Never throws for "no grant"; that is exactly the `false` case.
   */
  available(): Promise<boolean>
  /**
   * Encrypts `plaintext` with a key derived for this origin alone.
   *
   * Rejects `'denied'` with no live `secrets` grant; `'unavailable'` when
   * the seed is session-only (see `available()`); `'limit'` past
   * `LIMITS.secretBytes`.
   */
  encrypt(plaintext: Uint8Array): Promise<Uint8Array>
  /**
   * Reverses `encrypt`. Rejects `'denied'` with no live `secrets` grant;
   * `'invalid'` for bytes this origin's key did not produce, including
   * another origin's ciphertext or anything hand-edited.
   */
  decrypt(ciphertext: Uint8Array): Promise<Uint8Array>
}
