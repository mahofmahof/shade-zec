# @shadezec/sdk

Node 22+ ESM package with zero runtime dependencies. Build and test from this directory with `npm ci && npm run build && node --test`. For a local consumer, run `npm pack` here and install the resulting tarball in your project. The package is not assumed to be published.

```ts
import { CHAIN_ID, SHADEZEC_VAULT_V2, quote, isValidMemo } from '@shadezec/sdk';

const { valueWei, amountZats, solverBondWei } = quote('1.00');
// 1280000000000000000n wei, 100000000n zats, 128000000000000000n wei
console.log(CHAIN_ID, SHADEZEC_VAULT_V2, valueWei, amountZats, solverBondWei);
console.log(isValidMemo('Selective disclosure')); // true
```

- **Quotes:** `quote(amount, direction?)` takes a decimal string and defaults to `ZEC_TO_BNB`. `BNB_TO_ZEC` rounds down to whole zats. The fixed demo rate is **1.28 BNB/ZEC**, not a live price. `solverBond(valueWei)` applies the vault's floor division by 10 with a 1 wei minimum; P2P orders do not lock a solver bond.
- **Claims:** `hashlock(preimage)` hashes 32 raw bytes encoded as a `0x`-prefixed hex string, as the Solidity vault does. `deriveNullifier(seed)` hashes a domain tag and an independent random 32-byte seed; for example, use `randomBytes(32)` from `node:crypto` and encode it as hex. `isNullifier(value)` checks the nonzero bytes32 format. The vault treats the result as caller-supplied, rejects exact reuse vault-wide, and does not validate any derivation or Orchard nullifier. Keep an unrevealed preimage private until you intend the payout.
- **Memos:** `memoByteLength(memo)` counts UTF-8 bytes; `isValidMemo(value)` accepts strings of at most 512 bytes.
- **Receipts:** `isAuditReceipt(value)` checks the exact V2 app demo JSON shape, including the demo receiver, domain, and byte limits. `verifyAuditReceipt(value, anchor)` also recomputes and compares both commitments. Supply `anchor` from an independent, trusted claimed swap (for live use, read chain 97 and Vault V2, not the receipt itself): `{ domain, id, status: 'claimed', hashlock, noteCommitment, auditCommitment }`. Use `LIVE_DOMAIN` for that deployment or the original sandbox session domain. A valid receipt proves only that the disclosed fields match that record, not that an Orchard payment occurred. The receipt's `viewingKey` is a demo token, not a wallet key. Share receipts only with intended auditors; never fund the demo receiver.
