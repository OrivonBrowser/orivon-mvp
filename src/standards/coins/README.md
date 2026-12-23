# src/standards/coins

What Orivon holds of its crypto codes besides their standard modules: `coins.json`, an array with one coin file for each code, in the order the wallet
lists their rows (format `orivon-coin/1`, each entry validated by `coin.ts` when `index.ts` loads), and each code's published test vectors beside
it (`<code>.vectors.json`), which the install test of any Crypto of the code runs through the wallet's proxy.
`address-rows.json` holds the rows of them that give a public key and its address, by code, and `address-rows.ts` reads them: the ones an installed Crypto is held to through `addressFromKey`.

A coin file names the payload types a Crypto of the code may ask an Account to sign and the keys it will ask for (`requires`). The wallet reads
them for every Crypto of the code, however it is installed, so a Crypto can neither word a request another code covers nor ask for a key outside its
coin's subtree, and any `kind: crypto` standard with a file here may be answered by an installed Crypto. A digest type is in no file, and no payload
type is in two. A coin that is also asked for by invoice says so in `invoices`: the form its invoices are written in and the asset an order names for a payment of one (`invoicesFor` reads it). A coin that spells its key more than one way lists the spellings in `formats`: an Address list may name one of them, and no other, for the code. A coin whose reads can be proven names the network module whose nodes prove them (`provenBy`): the wallet's popover says of its amounts that the node is still starting, or off. A coin whose payments the browser follows by their blocks says how many settle one (`confirmations`, read by `settledAt`). `names` are the one-word names of a page's window the coin is found under (`ethereum`) and `lists` the lists there an entry for it may be added to:
the reader of a Crypto's declaration refuses any other, so a Crypto cannot take a name the pages of the web use for something else. `payloadTypesOf`, `requiresOf`, `formatsOf`, `provenByOf`, `settledAt`, `windowNamesOf`, `windowListsOf` and `COIN_CODES` are the readers.

Depends on `src/broker/policy/standard-code.ts` only; imports nothing of the wallet or of main.
