# ADR-TBD: A third-party Account signs over the integration channel and reaches at most the one transport its keys need

- **Status:** proposed; extends [ADR-TBD-accounts-crypto-and-address-lists-are-three-layers-over-the-integration-registry](ADR-TBD-accounts-crypto-and-address-lists-are-three-layers-over-the-integration-registry.md), which made the Account a registry type with the built-in Account as its only provider
- **Date:** 2026-10-31
- **Type:** security
- **Decided by:** AI recommendation; the owner's private-window answer (2026-10-27) applies: every Account follows its "Allow in private windows" switch, and an installed Account's private copy is given a copy of its own storage

## Decision

An Account a site offers is installed like any integration and answers the wallet through one browser-only standard, `ACCOUNT_0_1`
(kind `account`), over the integration channel. The browser's side of that standard is a proxy (`createIntegrationAccount`) that
stands in the wallet where the built-in Account stands, so the triage, the address views and the sign flow need no case for it.

- **What the Account may be asked is what its pinned declaration says.** The proxy reads the descriptors (schemes, key lists,
  `held`, `maxPayloadSize`) from the declaration pinned at install, never from the reply of `getAccountDescriptor`. A request
  outside them is refused before it is sent. Only an id, a scheme, a path, a payload type and bytes are sent: no caller, no origin,
  no word about whom the signature is for.
- **The key is the one it first gave, and every signature is checked against it.** The first public key answered for an account,
  scheme and path is held for as long as the Account stays installed, in a file of the profile that outlives a run, a switch off and
  on and an update of its declaration, and goes with the Account when it is removed; another one later ends the call and counts against the
  integration. A signature is verified against that key over the digest the browser computes from the payload it sent
  (`src/wallet/verify-signature.ts`), never one in the reply. A payload type the browser cannot recompute (a PSBT) is refused before
  the Account is asked, not passed through unverified. A mismatch fails the call with "Your account returned a signature that does
  not match its key." and counts as a strike. This stands in for a conformance badge: an Account is checked by what it does, call by call.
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
- A payload type the browser cannot verify cannot be signed by an installed Account until a verifier for it exists.
- The picker offers a choice only at the question; changing the Account of a connected site is done by connecting again.
  *Provisional:* a row on the site's wallet page for it waits for the first person who asks.
- The picker appears only when a question asks for one wallet code. A site that asks for two is answered by the default Account, and
  an installed Account cannot be chosen for it. *Provisional:* a picker per code would settle it, once a site is found that asks for
  two codes and needs a choice.
- An installed Account that goes quiet is counted against only for what it answers wrongly, not for being slow.

## Reversibility

- **Cost to reverse:** moderate. The module is additive; the proxy and the install rules can be loosened without a data change.
- **What would make us revisit:** an Account that needs a second transport (a key service and a relay), or a payload type whose
  digest the browser cannot compute and that people sign often.
