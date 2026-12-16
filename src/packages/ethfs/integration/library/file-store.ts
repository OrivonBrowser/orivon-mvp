// The FileStore contract: where it lives, the fragments of its ABI this library speaks, and the deployer its content is addressed through.

import { parseAbi, stringToHex } from 'viem'

/** Lower-case, as every address this library compares. The same address on every chain that has the contract. */
export const FILE_STORE_ADDRESS = '0xfe1411d6864592549ade050215482e4385dfa0fb'

/** The Safe Singleton Factory: the CREATE2 deployer of every chunk and every File, on every chain. A pointer is computed from this address, never from what a node says the store's `deployer` is. */
export const SINGLETON_FACTORY = '0x914d7fec6aac8cd542e72bca78b30650d45643d7'

/** `bytes32("EthFS")`, the CREATE2 salt of every pointer. */
export const POINTER_SALT = stringToHex('EthFS', { size: 32 })

/** Chains that hold the FileStore at `FILE_STORE_ADDRESS`: Ethereum, Base, Optimism, Shape and Zora with their test networks. */
export const ETHFS_CHAIN_IDS: ReadonlySet<number> = new Set([
  1, 11155111, 17000, 8453, 84532, 10, 11155420, 360, 11011, 7777777, 999999999
])

export const FILE_STORE_ABI = parseAbi([
  'struct BytecodeSlice { address pointer; uint32 start; uint32 end; }',
  'struct File { uint256 size; BytecodeSlice[] slices; }',
  'function deployer() view returns (address)',
  'function files(string filename) view returns (address pointer)',
  'function fileExists(string filename) view returns (bool)',
  'function getPointer(string filename) view returns (address pointer)',
  'function getFile(string filename) view returns (File file)',
  'function readFile(string filename) view returns (string contents)',
  'function createFile(string filename, string contents) returns (address pointer, File file)',
  'function createFile(string filename, string contents, bytes metadata) returns (address pointer, File file)',
  'function createFileFromChunks(string filename, string[] chunks) returns (address pointer, File file)',
  'function createFileFromChunks(string filename, string[] chunks, bytes metadata) returns (address pointer, File file)',
  'function createFileFromPointers(string filename, address[] pointers) returns (address pointer, File file)',
  'function createFileFromPointers(string filename, address[] pointers, bytes metadata) returns (address pointer, File file)',
  'event FileCreated(string indexed indexedFilename, address indexed pointer, string filename, uint256 size, bytes metadata)'
])
