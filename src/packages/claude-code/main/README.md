# `src/packages/claude-code/main/`: the listing of the packet

`index.ts`, the one door core imports: `CLAUDE_CODE_PACKET`, the name the site is added from, the integration it declares and the publisher it is read against. The list of what a first start adds does not hold it.

**Tied to Electron?** No: a plain value. **Depends on** `../integration/declaration.ts` and the type of a listing. **Never imports** `electron` or another package.

**Owner stream.** `integrations`.
