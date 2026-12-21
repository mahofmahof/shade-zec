# ShadeZEC vault

`ShadeZECVault` is the BNB leg of a cross-chain HTLC prototype. It hashes the
raw 32-byte preimage with SHA-256. Anyone can submit a claim or refund, but the
stored counterparty or maker, respectively, always receives the payout. Claims
close at the BSC timelock; refunds open at the same instant.

The only Zcash note data supplied on open is a note commitment. The contract
has no field for a Zcash unified address, viewing key, or memo. BSC addresses,
amounts, hashlocks, note commitments and deadlines are public, as are the
preimage and caller-supplied nullifier on claim. Do not put private wallet
material in those fields.

**Integration boundary:** There is no on-chain NoirWallet memo-proof verifier
or Orchard/Sapling verification in this ABI. An off-chain wallet adapter may
handle that data, but the vault cannot establish that ZEC was locked or spent.
The nullifier map only prevents exact reuse of a public, caller-supplied value;
it does not authenticate a Zcash nullifier. This prototype alone is not a
ZEC-backed vault or a guarantee of cross-chain atomicity. Do not use it for
production funds without addressing proof binding and coordinating both legs'
deadlines and confirmation policies.

From the repository root:

```sh
/tmp/veil-tools/bin/forge test --root contracts -vv
/root/.elan/toolchains/leanprover--lean4---v4.30.0/bin/lean formal/ShadeZECProof.lean
```

The Lean file checks an abstract model of committed escrow transitions, not
Solidity bytecode, the SHA-256 implementation, or the external Zcash leg.
