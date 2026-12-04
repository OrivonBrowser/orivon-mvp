# src/standards/coins

What Orivon holds of one crypto code besides its standard module: one JSON file per code (`<code>.json`, format `orivon-coin/1`, validated by
`coin.ts` when `index.ts` loads), and the code's published test vectors beside it (`<code>.vectors.json`), which the install test of any Crypto of
the code runs through the wallet's proxy.

A coin file names the payload types a Crypto of the code may ask an Account to sign and the keys it will ask for (`requires`). The wallet reads
them for every Crypto of the code, however it is installed, so a Crypto can neither word a request another code covers nor ask for a key outside its
coin's subtree, and any `kind: crypto` standard with a file here may be answered by an installed Crypto. A digest type is in no file, and no payload
type is in two. `payloadTypesOf`, `requiresOf` and `COIN_CODES` are the readers.

Depends on `src/broker/policy/standard-code.ts` only; imports nothing of the wallet or of main.
