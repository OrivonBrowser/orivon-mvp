// What a declaration of a name system's contracts may not claim, and the constants of a payment that core judges by, as literal data: nothing
// here is computed, so core holds it without a coin library. The coin library's own tests compare these lists with the readers they come from.

/** `0x` and eight lower-case digits: the selector of every function no declaration may claim. */
export const CLAIMED_SELECTORS: ReadonlySet<string> = new Set([
  '0xa9059cbb', '0x23b872dd', '0x42842e0e', '0x095ea7b3', '0x39509351', '0xa22cb465',
  '0xd505accf', '0x87517c45', '0x44bc937b', '0x1fece7b4', '0xe24eaca4', '0x7611cb02',
  '0xb88d4fde', '0xf242432a', '0x2eb2c2d6', '0xa457c2d7', '0x8fcbaf0c', '0x9fd5a6cf',
  '0xe3ee160e', '0xef55bec6', '0x4000aea0', '0xcae9ca51', '0x9bd9bbc6', '0x62ad1b83',
  '0x959b8c3f', '0x42966c68', '0x79cc6790', '0x40c10f19', '0x94bf804d', '0x6e553f65',
  '0x2e1a7d4d', '0xb460af94', '0xba087652', '0xd0e30db0', '0x36c78516', '0x2b67b570',
  '0x30f28b7a', '0xcc53287f', '0x65d9723c', '0x70a08231', '0xdd62ed3e', '0x927da105',
  '0xfeaf968c', '0x82ad56cb', '0xbd21704a', '0x2f80bb1d', '0x6352211e', '0x18160ddd',
  '0x081812fc', '0xe985e9c5', '0x313ce567', '0x8da5cb5b', '0x02571be3', '0x0178b8bf',
  '0x3b3b57de', '0x5c975abb', '0x7ecebe00', '0xac9650d8', '0x5ae401dc', '0x1f0464d1',
  '0xcaa5c23f', '0x1749e1e3', '0x252dba42', '0xbce38bd7', '0xc3077fa9', '0x399542e9',
  '0x174dea71', '0x09c5eabe', '0x1cff79cd', '0xb61d27f6', '0x51945447', '0xe9ae5c53',
  '0x18dfb3c7', '0x47e1da2a', '0x34fcd5be', '0xd691c964', '0x3f579f42', '0x6a761202',
  '0x468721a7', '0x5229073f', '0x3659cfe6', '0x4f1ef286', '0x1f931c1c', '0xf2fde38b',
  '0x715018a6', '0x79ba5097', '0x13af4035', '0x704b6c02', '0x8f283970', '0x2f2ff15d',
  '0xd547741f', '0x36568abe', '0x610b5925', '0xe009cfde', '0xe19a9dd9', '0xf08a0323',
  '0x0d582f13', '0xf8dc5dd9', '0xe318b52b', '0x694e80c3', '0xd4d9bdcd', '0x24856bc3',
  '0x3593564c'
])

/**
 * The calls that hand out a right over a holding or move it (approvals, operators, transfers, permits, burns, redemptions), by selector:
 * a facilitator's step may make none of them but the bounded approval of the token that goes in. The router and deposit calls that carry a
 * payment are not among them.
 */
export const HOLDING_SELECTORS: ReadonlySet<string> = new Set([
  '0x095ea7b3', '0x39509351', '0xa457c2d7', '0xd73dd623', '0xa22cb465', '0x558a7297', '0x426a8493', '0x959b8c3f',
  '0xa9059cbb', '0x23b872dd', '0x095bcdb6', '0xfe99049a', '0x42842e0e', '0xb88d4fde', '0xf242432a', '0x2eb2c2d6',
  '0x4000aea0', '0x1296ee62', '0xd8fbe994', '0xc1d34b89', '0xcae9ca51', '0x3177029f', '0x9bd9bbc6', '0x62ad1b83',
  '0xd505accf', '0x8fcbaf0c', '0x9fd5a6cf', '0x87517c45', '0x2b67b570', '0x30f28b7a', '0x36c78516', '0xcc53287f', '0xe3ee160e', '0xef55bec6',
  '0x42966c68', '0x79cc6790', '0xb460af94', '0xba087652'
])

/** Lower case: the contracts no declaration may name, the token, router and registry contracts the browser itself relies on. */
export const PINNED_CONTRACTS: ReadonlySet<string> = new Set([
  '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', '0xdac17f958d2ee523a2206206994597c13d831ec7', '0x6b175474e89094c44da98b954eedeac495271d0f', '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', '0x1c7d4b196cb0c7b01d743fbc6116a902379c7238', '0x66a9893cc07d91d95644aedd05d03f95e1dba8af',
  '0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad', '0x61ffe014ba17989e743c5f6cb21bf9697530b21e', '0xd37bbe5744d730a1d98d8dc97c42f0ca46ad7146', '0xfe1411d6864592549ade050215482e4385dfa0fb', '0x914d7fec6aac8cd542e72bca78b30650d45643d7', '0x000000000022d473030f116ddee9f6b43ac78ba3',
  '0x0000000000000000000000000000000000000001', '0x0000000000000000000000000000000000000002', '0x5f4ec3df9cbd43714fe2740f5e3616155c5b8419', '0xf4030086522a5beea4988f8ca5b36dbc97bee88c', '0xca11bde05977b3631167028862be2a173976ca11', '0x00000000000c2e074ec69a0dfb2997ba6c7d2e1e',
  '0xd4416b13d2b3a9abae7acd5d6c2bbdbe25686401', '0x2553c09be6447beffdb86fa622ad41fb8f77a91e', '0xda021a2c1c2f99574d861ef8c6fa745851beb7f6', '0xeeeeeeee14d718c2b47d9923deab1335e144eeee', '0x394d8eb4a4fdf599384deab25f31d111d755c398', '0x57f1887a8bf19b14fc0df6fd9b2acc9af147ea85', '0x5564886ca2c518d1964e5fcea4f423b41db9f561', '0x2cc8342d7c8bff5a213eb2cde39de9a59b3461a7',
  '0x6023e55814dc00f094386d4eb7e17ce49ab1a190', '0xdb50876f0924f67916c9891c9f369c8103da1506', '0xb2683af58e92c63199f22b5788cfe52c26868620', '0x2f2ee062e0386ba9f5e0b5ee0a3a1de6a1d63279', '0xeab077ee281e4c2b6f9c94e7497eacaf804dd472', '0x45a1502382541cd610cc9068e88727426b696293',
  '0xba2bdac52efe7706cc7979e2728e957a0e392bde', '0x0cf28f6720878d7edb8ab7021ac41a5f007e431e', '0xb07bbc4c05c62879c10df7caf655621493931d64',
  '0xdbf3ea6f5bee45c02255b2c26a16f300502f68da', '0xceed65944b60d67676411a8d3ec72ee38d022a93', '0x0000000000696760e15f265e828db644a0c242eb',
  '0x578853aa776eef10cee6c4dd2b5862bdce767a8b', '0x91edd8708062bd4233f4dd0fce15a7cb4d500091', '0x78c4b414e1abdf0de267deda01dffd4cd0817a16',
  '0x3756b465bd9cb1ab75ccaf6dabea3ff8637b9e1e',
  '0x0000000000000000000000000000000000000000'
])

/** Whether a declaration may not claim `selector`, written as `0x` and eight hexadecimal digits in either case; any other text is no selector. */
export const isClaimedSelector = (selector: string): boolean => CLAIMED_SELECTORS.has(selector.toLowerCase())

/** Whether no declaration may name the contract at `address`, in either case. */
export const isPinnedContract = (address: string): boolean => PINNED_CONTRACTS.has(address.toLowerCase())
