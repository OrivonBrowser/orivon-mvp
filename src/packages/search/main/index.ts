// The one door core uses to reach the search package: the origin its declarations are said to come from, and one entry for each engine it ships (the id of
// its registry row, its declaration and its mark). Nothing else under src/packages/search/ is imported from outside it. Durable: plain data over the contracts.
export { SEARCH_ORIGIN, SEARCH_ROWS } from './engines.js'
export type { SearchRow } from './engines.js'
