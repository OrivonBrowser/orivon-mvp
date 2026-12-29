# Boltz: why the swap is built this way

Why `integration/` does what it does. What is there is in [`README.md`](README.md) and [`integration/README.md`](integration/README.md); what the browser does for every leg is in [`../../main/payments/README.md`](../../main/payments/README.md).

**Nothing Boltz makes is taken on its word.** `prepare` reads the invoice itself, rebuilds the swap's scripts, output and address from the invoice's hash, the leg's key and Boltz's key, and refuses any swap that is not exactly that, whose refund height
is outside 72 to 1152 blocks from the tip, or whose lockup is for more than the invoice and the fees quoted. A price that changed since the quote makes no swap: the new amounts go back for the person to confirm. A deposit is never sent once the
invoice would lapse before the coins were locked, or once the refund height is near.

**Nothing Boltz says ends a leg.** Its word only says when to look at the chain. A payment is over when a claim on chain shows the preimage of the invoice. Another spend ends the leg only once a block holds it; until then the coins may yet be taken
back. From the refund height on the chain alone says what is due, so a service that does not answer cannot hold the coins back. A read that fails leaves the leg waiting. A service that cannot answer is asked less and less often.

**The refund is built from what the leg keeps.** The kept text holds public keys, the payment hash, the height, the amounts and the address: enough to rebuild the refund, and nothing that moves coins. The swap address is public and anyone can crowd it
with coins, so the list of its coins is a check and not a gate: when it cannot be read, the refund goes on unless the history shows the lockup spent.
