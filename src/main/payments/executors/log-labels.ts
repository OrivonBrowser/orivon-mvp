// Names the things a log line speaks of by an index local to this launch (`swap #1`, `send #2`). The log is sent in a report, so a line never carries what could trace the person
// to a payment: a transaction id, a swap's id, a swap address, a Bitcoin address or an amount. Two lines about one thing carry the same index.

const TRACES = /\b(?:0x)?[0-9a-fA-F]{16,}\b|\b(?:bc1|tb1|bcrt1)[0-9a-z]{8,}\b|\bln(?:bc|tb|bcrt)[0-9a-z]{8,}\b|\b[13][1-9A-HJ-NP-Za-km-z]{25,34}\b/gi

/** Words that go to the log with anything in them that looks like an id, an address or an invoice left out, a part of one included. */
export const withoutTraces = (words: string): string => words.replace(TRACES, '(left out)')

/** The label of each thing asked about, numbered from one in the order they were first named. */
export function createLabels (kind: string): (key: string) => string {
  const named = new Map<string, string>()
  return (key) => {
    let label = named.get(key)
    if (label === undefined) {
      label = `${kind} #${String(named.size + 1)}`
      named.set(key, label)
    }
    return label
  }
}
