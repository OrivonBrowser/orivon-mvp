# ADR-TBD: A third-party Account signs over the integration channel and reaches at most the one transport its keys need

- **Status:** proposed; extends [ADR-TBD-accounts-crypto-and-address-lists-are-three-layers-over-the-integration-registry](ADR-TBD-accounts-crypto-and-address-lists-are-three-layers-over-the-integration-registry.md), which made the Account a registry type with the built-in Account as its only provider
- **Date:** 2026-10-31
- **Type:** security
- **Decided by:** AI recommendation; the owner's private-window answer (2026-10-27) applies: every Account follows its "Allow in private windows" switch, and an installed Account's private copy is given a copy of its own storage. The owner ruled on 2026-11-24 that "verifying signatures shouldn't be a job of the core, it's all within the Wallet System and their Integrations": the proxy holds an Account to the key it gave and no longer reads a signature, and the Wallet System checks every answer, for every payload type it signs. The owner ruled on 2026-11-25, on the review of that change, to keep an Account's only limit as it is: being offline (the second accepted risk under Consequences)

## Decision

An Account a site offers is installed like any integration and answers the wallet through one browser-only standard, `ACCOUNT_0_1`
(kind `account`), over the integration channel. The browser's side of that standard is a proxy (`createIntegrationAccount`) that
stands in the wallet where the built-in Account stands, so the triage, the address views and the sign flow need no case for it.

- **What the Account may be asked is what its pinned declaration says.** The proxy reads the descriptors (schemes, key lists,
  `held`, `maxPayloadSize`) from the declaration pinned at install, never from the reply of `getAccountDescriptor`. A request
  outside them is refused before it is sent. Only an id, a scheme, a path, a payload type and bytes are sent, and for a Bitcoin
  payment the receive indexes it names (`ownIndexes`, at most 100, forwarded only as a list the wallet's own reader accepts): no
  caller, no origin, no word about whom the signature is for. The payload type is any word of the Wallet System's own list
  (`isPayloadType`) that the descriptor lets the Account sign; the proxy keeps no table of them.
- **The key is the one it first gave, and the wallet checks every answer.** The first public key answered for an account, scheme
  and path is held for as long as the Account stays installed, in a file of the profile that outlives a run, a switch off and
  on and an update of its declaration, and goes with the Account when it is removed; another one later, or one read again at signing,
  ends the call and counts against the integration. That is the identity the wallet's checks rely on, and the proxy's only part in
  them: it does not read a signature. The Wallet System does, before the person's sheet closes, whoever the Account is and whoever
  the Crypto is (`src/wallet/answer-check.ts`): a digest, an Ethereum type and a Nostr event against the key the request was prepared
  for; a Bitcoin transaction against the scripts of the keys the wallet asked the Account for once, before the person was asked (the check never asks again), input by input, with the form of
  each signature and its sighash, and only the signatures that pass written into the request's own transaction; a message against
  its address; a swap refund against its leaf key. The check computes what is signed from the payload the wallet sent, never from the
  reply. An answer the wallet judged and refused ends the call with "Your account returned a signature that does not match its key." and
  counts as a strike against the Account. A request the wallet cannot judge (a transaction it cannot read, an input with no amount to
  sign against, a key the Account would not give) ends the call with the generic words, a note for a
  report and no strike, since nothing is known of the answer and an honest Account's would fail as well. A Bitcoin transaction with an
  input of the person's own that names a hash type the wallet signs none of is refused before the sheet, in words that say so, with the
  Account asked nothing. A Crypto that refuses an answer
  that passed is the Crypto's fault, and a payload type with no check is refused and is nobody's. An answer that is not bytes, or is longer than the standard allows, ends the call
  the same way from the proxy, so the person reads the same words for both, and each leaves a note for a report. This stands in for a conformance badge: an Account is checked by what it does,
  call by call.
- **What it may reach is fixed at install, for the whole declaration.** Keys held `here` or on a `device`: no uses and no network.
  An Account that lists USB devices (`hid`) holds every key on the `device` and has no uses, so the key label it gives cannot join the
  person's hardware to a network transport.
  Keys held `elsewhere`: every descriptor names the same one network-node transport, and that code is the Account's only use.
  Anything else is refused with "An Account may reach only the one transport its keys need (CODE)." The Account's own transport is
  exempt from the reach check that every other integration passes, because reaching it is what the declaration is for. The install
  question names it ("Reaches its keys through CODE (title)") and is severe, with the sentence "Orivon cannot stop an Account from
  signing without asking."
- **The picker names the Account by the browser's words.** When more than one Account could answer a code the question for it lists
  them, the default by the person's order first and preselected, each with where it is kept (the host of the registry's origin, or
  `this computer`) and the address it would give. The label an Account gives its account is stripped of control, format and
  bidirectional characters and brackets, cut to 40 characters, and replaced by `Account` when it says or reads as `this computer` or
  the built-in's name (a letter of another script that draws like a Latin one reads as that letter). Wherever the account is drawn it is
  named with the host it comes from, so a label alone is never what tells two accounts apart. The Account shown to the person is the Account kept for that site, even when it is the default.
- **Installed vault Accounts feed the saved-passwords code.** An installed Account that declares a symmetric descriptor with
  `password-entry` is asked by `PASSWORD_0_1` beside the built-in vault, each alone.
- **A silent Account cannot stall the wallet.** The first read of an Account's accounts is waited for less than the wallet's part of
  a question may take, and a read that timed out is remembered for a while. Once an answer is held it is given at once and the list is
  read again in the background; a read that fails keeps the last answer. An Account whose list changes, late or not, tells the wallet,
  so the wallet codes follow it.
- **Not built: a rule that an Account holding USB devices is the only integration its site offers.** Each declaration has a session of
  its own, and the device handler maps that session to exactly one principal, so a device grant cannot reach another integration of the
  site. *Provisional:* it would be needed again if declarations of one origin came to share a session.

## Context

The three wallet layers are registry types, so a site can offer an Account the way it offers a Crypto or an address list. Until the
proxy existed only the built-in Account answered, and the contract of an Account (`AccountIntegration`, `held`, `transport`) had no
reader. A hardware wallet, a remote signer and a vault are all Accounts, and each holds keys the browser cannot see.

## Alternatives considered

- **The proxy reads every signature itself.** Rejected: verifying signatures is the Wallet System's job, for each payload type it
  signs. A reader in the core gave Bitcoin none (a PSBT was refused, so no installed Account could sign a payment) and copied the
  rules of each payload type into a second place.
- **Trust the signature the Account returns, as a badge says it is honest.** Rejected: a badge is a claim about a past run, and a
  hostile Account can answer a fresh key with a matching signature. Checking against the held first key over a digest the browser
  computed is a property of each call.
- **Read the descriptors from the Account at run time.** Rejected: a descriptor that can change after the person accepted it widens
  what the Account may be asked for without a second question.
- **Refuse an origin that offers an Account beside a network node.** Rejected: a Web3site that carries a resolver or a node installs
  them as separate integrations in one question (spec 8.4). Each declaration has a host and a session of its own, so the two share
  no storage, database, cache, worker or channel, and that is tested instead.
- **A picker only when there are more than two Accounts.** Rejected: with the built-in Account and one installed Account the
  installed one would be unreachable.

## Reasoning

An Account is the one integration type that holds the person's authority, so it gets the least reach and the most checking: nothing
it says is believed, and what it may reach is the one thing its keys need. The proxy makes the check the same wherever the Account
is used, instead of a case in each reader.

## Consequences

- Every wallet reader sees an installed Account as an `AccountProvider`; a new Account type needs no change in them.
- A payload type is signed through the sign flow only when the Wallet System has a check of it, and the proxy needs no change for a
  new one; a payload type with no check is refused, so an Account is never trusted for one the wallet cannot judge.
- An installed Account signs a Bitcoin payment, a Bitcoin message and a swap refund as it signs the other types, and an Account
  author reads the layout of each payload type in `docs/architecture/integrations.md`.
- **Accepted risk: a covert channel.** No check can close the choice a signer has among valid signatures: its nonce, and 64 bytes
  against 65 on Taproot, so valid signatures can carry a few bits each out of an Account that may reach no network, to whoever
  reads the signature (a site, or a chain). What a check does close is any other byte: an answer is the signature of its scheme's
  length, a transaction is the request's own with the checked signatures written in, and a message is a witness the wallet rebuilds,
  with the low half of S whichever half the Account wrote.
- **Accepted risk: an offline Account is still a channel to a site that colludes with it.** An Account that reaches no network can hand data
  to a site that works with it through answers that are not signatures and that no check of a signature reads: the public key at a path
  a site's own coin picks (any point on the curve, held only from its first answer on), the plaintext and the ciphertext of
  `accountCipher` (NIP-44), the entries of a vault, and camera frames when the Account holds the camera grant. The wallet judges what an
  answer is of, never what it could say. Orivon accepts this, since the only limit of an Account is that it reaches no network (owner,
  2026-11-25: "keep as is").
- The picker offers a choice only at the question; changing the Account of a connected site is done by connecting again.
  *Provisional:* a row on the site's wallet page for it waits for the first person who asks.
- The picker appears only when a question asks for one wallet code. A site that asks for two is answered by the default Account, and
  an installed Account cannot be chosen for it. *Provisional:* a picker per code would settle it, once a site is found that asks for
  two codes and needs a choice.
- An installed Account that goes quiet is counted against only for what it answers wrongly, not for being slow.

## Reversibility

- **Cost to reverse:** moderate. The module is additive; the proxy and the install rules can be loosened without a data change.
- **What would make us revisit:** an Account that needs a second transport (a key service and a relay), or a payload type with no
  check in the Wallet System that people ask an Account to sign often.
