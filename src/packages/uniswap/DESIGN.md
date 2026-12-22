# Uniswap: why the swap is built this way

Why `integration/` does what it does. What is there is in [`README.md`](README.md); what the browser does for every leg (asking the person, the nonces, what a restart sends again) is in [`../../main/payments/README.md`](../../main/payments/README.md).

**A swap is one router call, and an allowance is never more than the cap.** The leg's `input` is the most the person agreed to pay (the quote plus 0.5%) and its `output` is exactly what the payee is owed. Ether is wrapped inside the call and the
unused part goes back to the payer in the same call, so nothing is left in the router for anyone to sweep. A token first lets Permit2 take exactly the cap, then Permit2 lets the router take it until the quote ends: two transactions ahead of the swap,
each confirmed by the person. No allowance is the largest number. Permit2's allowance to the router ends with the quote; what a swap leaves of the token's allowance to Permit2 stays until it is spent or revoked. A token quote lasts longer than an
Ether quote, because two allowances must be mined before the swap.

**The price is read again at `prepare`.** A price above the cap the person confirmed is refused. A lower one moves the wrap, the allowances and the router call's limit down to that price and its 0.5%, never leaving the older cap.

**Every read is asked with proof only.** The price sets what the swap may spend, so a node the person put above the light client cannot choose it: an answer no node proved gives no quote.

**Tether and wrapped Ether are no way in.** Tether's `approve` refuses to change a nonzero allowance, and wrapped Ether is no pair of Ether.
