// A page of a name-resolution integration that signs the change of a record when a spec asks: `window.signRecord({ to, data, otherRecords })` asks
// for `ETH_0_1` through the integration's own `use`, with the word `otherRecords` when one is given, and signs a transaction to `to` with the hex `data`.
// It answers `{ ok: true }` once the person confirmed and the Account signed, and `{ ok: false, code }` with the code of the refusal otherwise.
const bytesOf = (hex) => Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16))

window.signRecord = async ({ to, data, otherRecords }) => {
  try {
    const handle = await window.orivonIntegration.use('ETH_0_1', otherRecords === undefined ? {} : { otherRecords })
    if (handle === null) return { ok: false, code: 'no-handle' }
    await handle.signTransaction({ to, data: bytesOf(data), value: '0x0', nonce: 0, gas: 100000, maxFeePerGas: '0x77359400', maxPriorityFeePerGas: '0x3b9aca00', chainId: 1 })
    return { ok: true }
  } catch (error) {
    return { ok: false, code: error?.code ?? 'error' }
  }
}
