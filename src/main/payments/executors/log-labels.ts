// Names the things a log line speaks of by an index local to this launch (`swap #1`, `send #2`). The log is sent in a report, so a line never carries what could trace the person
// to a payment: a transaction id, a swap's id, a swap address, a Bitcoin address or an amount. Two lines about one thing carry the same index.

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
