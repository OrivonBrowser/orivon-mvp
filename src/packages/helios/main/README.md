# `src/packages/helios/main/`: the door

`index.ts` exports `HELIOS_PACKET`, the `PacketListing` that names the package for the build: the site `helios.orivon.eth`, its one declaration (`helios`) and the publisher the first start records for it. It is not yet a line of [`../../preinstalled.ts`](../../preinstalled.ts), so the build carries no copy of the
package and no profile adds it. Nothing else under `src/packages/helios/` is imported from outside this file.
