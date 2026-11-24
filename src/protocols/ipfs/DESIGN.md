# `src/protocols/ipfs/`: why it is as it is

The README is the map; this holds the reasons for decisions the README does not carry.

**[`put-name.ts`](put-name.ts) and [`ipns-record-check.ts`](ipns-record-check.ts) are the two checks on a record a site hands in, and neither signs, on purpose.** A name is an IPNS key in its one
canonical base36 spelling (a DNS name has no key that signs, and the spelling is what the node writes), and a record is the name's own when the key of the name signed it and it has not
ended. The checks run before the node is asked anything, so a record that is not the name's costs the node no request, and the browser never holds a key: the next record is the key
holder's to sign. They sit in separate files so that main can use the spelling without loading the signature library.
