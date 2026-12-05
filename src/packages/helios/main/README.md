# `src/packages/helios/main/`: the door

`index.ts` exports `HELIOS_PACKET`, the `PacketListing` that names the package for the build: the site `helios.orivon.eth`, its one declaration (`helios`) and the publisher the first start records for it, and `installHeliosPackage`, which the standards install calls once. Nothing else under `src/packages/helios/` is imported from outside this file.

`carry.ts` carries a profile's earlier settings into the package once. An earlier version kept the servers Ethereum's client asks as three settings (`web3.ethServers`, `web3.ethRpcs`, `web3.ethBeacon`) and Helios's switch as a fourth (`web3.lightClient`); the package keeps its servers in its page's storage and its switch is its row.

| What | How |
|---|---|
| The servers | While the three settings are not at their defaults, the package's host is lent an offer (`lendHostOffer`, [`../../../main/integration-host/host-offer.ts`](../../../main/integration-host/host-offer.ts)) holding them as one text. The page keeps them (`../integration/carry.ts`) and says so, and only then does the browser put the three settings back to their defaults. A page that did not keep them leaves the settings as they are, and the next start offers them again. A private session carries nothing and forgets nothing |
| An address it does not reach | The package's declaration reaches the internet over https on port 443 and this computer, so a server on a home network is not offered whole: the offer names it by its masked form, and the page says which one was not carried and why. A field the person filled that ends with no address to ask waits for the person; Orivon's servers are never asked in its place |
| The switch | Once the settings are read and the package's rows are in the registry, an earlier switch that was off switches those rows off (`carryEarlierSwitch`). `web3.lightClient` is left as the person had it, because core's own client of Gnosis Chain still reads it; that the carry happened is recorded in `web3.lightClientCarried`, so a row the person turns on later is not switched off again. No row yet: nothing is recorded, and the next start carries it |
| The report | A carry that was partial, or that the page did not keep, is a note under the area `settings-carry` with a short reason and no address; the log names the counts |

Nothing is sealed: the offered text holds server addresses that the settings file already keeps in plain text, and the offer is answered only to the host page's own same-origin fetch. The settings stay in the settings schema as long as this carry reads them; `web3.lightClient` stays as long as a core reader gates on it.
