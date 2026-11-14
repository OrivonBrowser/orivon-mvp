// How a person names the records of a type: the badge a row of the load order carries ("Arweave") and the noun a question
// asks for a source of ("Arweave records"). Plain strings, so Integrations and the sheet that finds a source say it alike.

const NAMES: Readonly<Record<string, string>> = {
  ipfs: 'IPFS',
  bzz: 'Swarm',
  arw: 'Arweave',
  magnet: 'Torrent',
  ethfs: 'EthFS',
  web3: 'Web3',
  https: 'HTTPS',
  http: 'HTTP'
}

/** The name of a record type as a person reads it; a type with no name of its own is spelled in capitals. */
export function recordTypeName (recordType: string): string {
  return Object.hasOwn(NAMES, recordType) ? NAMES[recordType] as string : recordType.toUpperCase()
}

/** What the records of a type are called in a sentence: "Arweave records". */
export const recordsOf = (recordType: string): string => `${recordTypeName(recordType)} records`
