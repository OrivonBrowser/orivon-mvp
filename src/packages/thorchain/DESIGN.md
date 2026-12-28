# THORChain: why the swap is built this way

Why `integration/` does what it does. What is there is in [`README.md`](README.md) and [`integration/README.md`](integration/README.md); what the browser does for every leg is in [`../../main/payments/README.md`](../../main/payments/README.md).

**A deposit goes to a vault two independent operators name.** The vault address is the one thing a dishonest server could use to redirect funds, so the inbound addresses are asked of every operator, and a chain has a vault only when every operator that
answered names the same address and, on Ethereum, the same router, and at least two did. A chain they differ on, or one an operator does not list, has none. A quote that names no destination sets what the person deposits, which nothing else checks, so every operator is asked, prices more than 3% apart, or one operator's alone, end it and the one that pays out most is taken. A quote that names a destination and a deposit's status come from the first operator that answers, because both are
checked elsewhere (against the vault, and against the destination chain). The vaults and the price are asked of the first node in the person's order alone. The fee rate of a Bitcoin deposit is the lower of the operators' figures, so one operator can only lower the floor, never raise what is paid. A disagreement is logged with what
each operator said.

**The vaults and the price are read again at `prepare`.** Vaults are retired, so none is kept from the quote. `prepare` asks the final quote with the destination alone (a refund address would bend the node's memo), writes the memo itself and compares
it with the node's, and refuses a pause, a vault or router it cannot use, an amount under the node's minimums, or a price that pays less than the person confirmed. THORChain refunds to the address of the first input, which is the person's own because
the browser builds a Bitcoin deposit from their coins. A deposit is never sent after ten minutes (`DEPOSIT_VALID_MS`) or past the quote's expiry.

**A leg is done when the destination chain shows the payout.** THORNode names the outbound transactions it believes were made; each is read from its chain and counts only with the memo tying it to this deposit (`OUT:` or `REFUND:` and the deposit's
id), paying the address the person gave (for a refund, where the deposit came from) and, for a payout, at least the least amount confirmed (for a refund, at least half the deposit: the memo and the addresses are public, so a small one proves nothing). On Ethereum the evidence is a receipt the light client checked, with the pinned router's own `TransferOut` log;
on Bitcoin, a transaction the person's node reports in a block. A leg whose payout is not seen stays waiting: nothing gives a time after which it is called failed, because the funds may still be in flight.

**An Ether payout to an address that holds code is refused.** The router sends Ether with a 2300-gas stipend and, when a contract refuses it, hands it back to the vault and still writes the payout. A payout whose receipt shows the router's
`TransferFailed` is not one either (*provisional*: a mainnet-fork run settles whether the pinned router writes that event).

**The payout threshold is the memo's limit**, so a swap that would pay out less is refunded and not completed (*provisional*, until a real swap shows how the outbound fee counts against the limit).
