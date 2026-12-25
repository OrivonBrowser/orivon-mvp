# What a Crypto written for `CRYPTO_RULES_0_2` must do

For whoever writes a Crypto. The functions and their arguments are [`crypto-rules-0-2.json`](crypto-rules-0-2.json), the declaration's members are
[`../../contracts/crypto-integration.ts`](../../contracts/crypto-integration.ts), and the three Cryptos the build installs
([`../../packages/wallet/`](../../packages/wallet/)) are complete examples. Only the browser calls these functions.

## The declaration

- `codes`: the crypto codes it answers, each with a coin file (`../coins/coins.json`). One Crypto answers a code at a time.
- `page` (optional, at most 4): the names pages find the coin under, as data. A name is one the coin file lists or `CoinProviders.Coin`. Give `quiet` for what a
  site that holds nothing of the coin is answered: you are not asked about such a site, except for a request listed in `asks`.
- `assets` (optional): what can be held and paid. Needed to make payments.
- `sends` (optional): the node code, function and form that take a signed transaction. **You send nothing**: no code that can send, and no network of your own.

## Every Crypto

- `addressFromKey`: the address of a public key. It is compared with the published vectors at install, and with every connected site at a Replace and at an
  update: a different spelling refuses the change.
- `prepare`: says what a call is: `sign` (the request the Account signs), `answer` (a value that uses no key), `keys` (call again with these public keys, at most
  twice more), `cipher`, `many` (several operations, one confirmation) or `record` (a series the browser keeps). Refuse with a fixed `reason` and, if you like,
  `words` in your own name. A path must be under the coin file's key lists, and a payload type one of its short list.
  A site's request is signed with the key its address was made from: at the path of `from`, under the scheme of `from` or, for an address whose key signs another way
  (Schnorr for a Taproot one), under that scheme, which the browser takes when the Account gives the same key under it. Only a call that is `about.internal` may name another path.
  A call that uses no key is first asked with an empty address: refuse it if it needs one.
- `read`: the facts, the risk (1 to 10, left out reads as 8, which is High), at most four `subjects` to rate and the warnings. Everything you say is drawn
  under your name, and a request you cannot read is drawn as unreadable and asked at Severe, or not asked at all when it is a payment of the browser's own
  (`about.internal`). Ask for `more` to be called again with `told`: what the score providers and name systems said. A provider's words may be shown as its own
  only when they are words it gave.
- `finish`: says whether the Account's answer is the signature of the request. Say `bad-signature` when it is not; the browser shows your name as the one that
  says so and counts nobody. Name the transaction (`sent`) when the answer is one.
- The bytes the Account signs are the array `read` was handed. A function that uses a key gives its caller only what `finish` returned: never answer one with
  `answer` or `record`.

## Optional groups

| Group | Functions | What it gives |
|---|---|---|
| `many` | `readMany` | a series or a storage plan, read together; say in `prepare` what a plan may carry. `told` holds, for each request, what its single `read` was told as JSON text (null where it was not), so the risk of them all is no higher than the risks of the steps you read alone |
| `told` | `codeId`, `landed` | score lookups by the same code at another address; whether a name change is on the chain |
| `page` | `page` | the doors: one small step at a time (answer, fail, ask, call, revoke, keys, pay, events), at most 64 for a request. Each runs as the page |
| `money` | `recipient`, `holdings`, `cost`, `place`, `build`, `look` | the browser's own payments: who a text pays, what is held, the fee, the place in line, the transaction of a move and what became of it |

Without `money` no payment can be made of the coin, a site's single transaction is signed with no place in line, and a series is refused. A `look` with
`shownOnly` says only whether a node shows the transaction. A `place` you were given in `about.place` must be the number you build or sign at.

`cost` prices moves whose payee may not be known yet (`to` left out). Given `sources`, as `holdings` takes them, it also says `most`: the most units the first move can carry from there with its
network fee paid, for that move's shape, its memo included. It must be what your `build` makes: a payment of `most` builds, since the browser offers a payment by this number alone. `later` prices a
payment made after others: `arriving` units will have reached the sources by then, and the network is taken to be `margin` percent dearer than now. `build` asked with no keys names the keys a payment
is built from: the browser reads what the person can spend at their addresses.

## What is refused

A wrong shape, a key outside the coin's lists, a kind of answer the function's section does not allow, or too many steps is counted against the Crypto and
used for nothing. A Crypto that keeps failing answers nothing for a while.
