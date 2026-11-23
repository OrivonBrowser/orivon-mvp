# Design notes: payments

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**A log line never names what could trace the person to a payment.** The report that orivon://report sends carries the log, so a line about a send or a swap names it by a number of the launch (`send #1`, `swap #2`, from `executors/log-labels.ts`; one swap has one number in every line) and by the payment's id (`executors/payment-scope.ts`), which also tells one launch's lines from another's, never by a transaction id, a swap's id or address, a Bitcoin address or an amount.
