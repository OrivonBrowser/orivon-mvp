// The Address lists: under each coin's code a row for each way to derive its addresses, with the path it derives them along, the
// Default badge or Make default, and a switch. The list a site gets unless the person chose another is the default.
import { rowWords } from '../wallet-words.js'
import { typeList } from './type-list.js'

export const addressListsView = typeList({ words: rowWords, controlWidth: 150 })
