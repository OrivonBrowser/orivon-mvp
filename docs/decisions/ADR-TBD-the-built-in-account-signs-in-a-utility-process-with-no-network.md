# ADR-TBD: The built-in Account signs in a utility process that has no network

- **Status:** accepted
- **Date:** 2026-10-30
- **Type:** security / architecture
- **Decided by:** owner (the signer is a process of its own with no network, started on first need and locked when idle; a private window signs from the opening profile's keystore only when the Account's switch is on); AI recommendation for how the process is sealed, what it will sign and how it is supervised
- **Builds on:** [ADR-TBD](ADR-TBD-the-built-in-account-is-created-at-first-launch-and-sealed-by-the-os-keyring.md) (the keystore the phrases come from); [ADR-TBD](ADR-TBD-accounts-crypto-and-address-lists-are-three-layers-over-the-integration-registry.md) (the Account is a layer over the registry)

## Decision

Every key the built-in Account derives, and every signature and cipher call it makes, happens in a utility process
(`src/protocols/account-signer/`). The main process holds the keystore and asks; the process holds the seeds and answers
with a public key, a signature or a text, and never with a seed, a phrase or a private key.

- **No network, by construction and again at run time.** The entry imports nothing that can open a connection and never
  imports `electron`. A test walks its resolved import graph into `node_modules` and fails on a network module, on
  `electron`, and on any package outside `@noble/*`, `@scure/*` and `micro-packed`, so a dependency that ships a
  transport (`viem`) fails it. The process also removes `fetch`, `WebSocket`, `EventSource`, `XMLHttpRequest` and the
  process doors that load a built-in or a native binding, and makes `require` refuse `net`, `tls`, `http`, `https`,
  `http2`, `dgram`, `dns`, `child_process` and the like, before any code of the signer's own runs and before it takes a
  message (the packages it uses are loaded from `node_modules` ahead of that, which is what the import-graph test is for).
  It reports whether that holds
  in its `ready`; the supervisor sends a process nothing but its start until it has said it is sealed, and ends one that
  says it is not or stays silent. There is no row for the process in the egress
  table, and `check:egress` fails if one is needed.
- **Started on first need, locked on its own.** Nothing is forked at launch. The first signature, key request or cipher
  call forks it; after ten minutes with nothing pending it is told to lock and ends, so the seeds are gone with it. The
  next call reads the keystore again through the keyring and unlocks a new process, with no question to the person. A
  quit locks it too.
- **Main keeps no seed.** The Account posts the entropy of a phrase to the signer once per unlock and drops its own
  reference. The process holds seeds as bytes, derives one key for one call, and zeroes it, the seed on lock, on
  replacement and on exit, and the text of a cipher call once the reply is posted.
- **A crash is a lock.** Every `starting` event clears what main believes the process holds. A `locked` reply is answered
  by one unlock and one retry. A request with no reply within twenty seconds ends the process and is answered
  `unavailable`; request ids keep rising across restarts, so a late reply to an earlier process cannot be taken for a new one.
- **The process signs through the payload handlers and nothing else.** A request names a payload type, and the process
  decodes and signs it with the handler for that type (`src/wallet/sign-payloads/`), so the bytes shown to the person
  are the bytes signed. Two types sign 32 bytes that nobody decoded, `digest-ecdsa` and `digest-schnorr`, for a Crypto
  of a code this build does not know; they are refused under `m/44'/60'`, `m/44'/1237'`, `m/84'` and `m/86'`, the
  paths a built-in list serves, and under Bitcoin's BIP-44 and BIP-49 accounts (`m/44'/0'`, `m/44'/1'`, `m/49'/0'` and
  `m/49'/1'`), which hold the keys of a `btc-bip137` message, so a digest cannot stand in for a transaction, a message or
  an event a built-in decoder would have shown.
- **A Bitcoin payment is signed at the request's own index, and for the payments at the indexes the request names.** The
  signer signs an input of a PSBT only after deriving the key at the path the input names and finding it is the key the
  entry names and the key the input pays to, and only at the receive and change keys of the request's own index. A request
  may also carry `ownIndexes`, a list of at most 100 whole indexes of the same coin and account, and the signer then signs an
  input at the receive key of one of them, by the same derivation and the same check, never at the change key. Main fills the
  list for the browser's payments alone, from the addresses the wallet took for the person's own receiving (a Boltz refund's),
  less any index a separate group of addresses holds, and the Bitcoin Crypto keeps the ones an input of the PSBT names; no page's
  call carries the field. The signer cannot tell a payments request from a page's, so it does not rely on who asked: a list that
  is not a short list of whole indexes is refused whole, an index that does not derive the input's script signs nothing, and an
  index the list leaves out is as unknown to it as before. What the list adds is the receive keys of the person's own seed,
  which a main process could already be asked to sign with by naming the index as the request's own: it widens how many of the
  person's addresses one request reaches, not whose.
- **A private runtime signs only if the switch is on.** A private session forks no signer while the Account's Allow in
  private windows switch is off. With it on, it signs from the opening profile's keystore, which the opener names on the
  command line of the private process (`--orivon-private-keystore=<absolute path>`, only for a private process); the
  keystore is opened read-only, never written, re-sealed or set aside, and create and import stay refused.
- **A signing log, local and append-only.** `<userData>/wallet/signing-log.jsonl` records origin, account, operation,
  outcome and time of every signature and cipher call, never a payload or a text; the newest 10000 lines are kept,
  rotated through an atomic write, and a private session keeps its log in memory only. A test feeds it entries that
  carry a payload and a text and checks none reaches the file.
- **A process name for crash records.** The process is forked with the service name `Orivon account signer`, so a crash
  dump of it can be told from another utility process and deleted rather than kept, since a dump of this process may
  hold a seed.

## Context

The recovery phrase of the built-in Account moves money. Before this, the phrase could be opened in the main process, a
JavaScript string that cannot be zeroed, in the process that also runs the broker, every window's controller and every
integration host's channel. A bug anywhere in that process, or a dependency pulled into it, could read or send the phrase.

A process of its own does not make the phrase unreadable by a hostile program running as the person (T24), but it does
shrink what must be trusted to the few packages that sign, and a process that cannot open a socket cannot send a seed
to a server whatever those packages do.

## Alternatives considered

- **Sign in the main process with the keystore's `phraseOf`.** Rejected: the phrase and every derived key then live beside
  the broker, the windows and every channel, and a transport library in the main process is one import away from the seeds.
- **A worker thread in the main process.** Rejected: it shares the process's address space and its `require`, so the
  seal would be a convention of the thread and not a property of the process, and a crash dump of the process would hold the seeds.
- **A sandboxed renderer or a hidden page as the signer.** Rejected: a page has `fetch` and `WebSocket` by definition, and
  the thing to prove is the absence of a network.
- **Seal only by deleting globals.** Rejected: a dependency can reach a network through `require('node:net')` and
  through ES module imports no global removal covers. The import-graph test is the first line and the runtime removal the second.
- **Keep the process alive until quit.** Rejected: a seed held for a whole session is held for the whole session after the
  person stopped using the wallet; ten idle minutes costs one keyring read.
- **Keep the entropy in main to unlock again after a restart.** Rejected: it puts the secret back in the process this
  decision removes it from. Unlocking again reads the keystore through the keyring each time.

## Reasoning

The properties the owner asked for are checkable facts about a process: it imports no network module (a test), it holds no
socket during a signature (the operating system shows it, practice test), and its seeds are bytes that are zeroed (a
test). The rest, the timers, the restart rule and the refusal of a digest under a built-in path, exist so that the process
cannot be made to do by repetition or by a crash what it refuses to do once.

## Consequences

- The first signature after launch or after ten idle minutes forks a process and reads the keyring: tens of milliseconds
  and, on a computer whose keyring was locked, the keyring's own unlock prompt.
- The Crashpad dump of this process is deleted with the others of its name; a crash of it is reported without the dump.
- Blind signing (a signature over bytes nobody decoded) exists only for a Crypto of a code this build does not know, and
  never under a path a built-in Crypto serves. A site that is not shown what it signs cannot be given a key that is.
- Repudiation: the signing log lets a person see which origin signed what, and a signer that is killed leaves the log
  untouched. The log is a record for the person, not proof to a third party; nothing in it is signed.
- The process cannot be seen to have no network by reading the code alone: the practice tests look at its sockets on the
  real systems, and the unit tests look at its imports and its globals.

## Reversibility

- **Cost to reverse:** moderate. The Account talks to the process only through `SignerSupervisor`'s three calls; moving
  the signer back into the main process is a change of that class, but would undo the property this decision exists to give.
- **What would make us revisit:** a platform where a utility process cannot be started without a network capability, or a
  signing scheme (a threshold or hardware signer) whose key never reaches this computer at all.
