# ShadeZEC v2 vault

`ShadeZECVault` is the BNB leg of a cross-chain HTLC. It hashes the raw 32-byte
preimage with SHA-256. Anyone can submit a claim or refund, but only the stored
stealth recipient or maker, respectively, receives the payout. A claim is valid
strictly before the BSC timelock; refunds become valid at the timelock.

## Solver collateral

- A zero solver address selects ordinary P2P escrow. Otherwise, an active solver
  distinct from the maker locks 10% of principal, rounded down with a 1 wei minimum.
- Activation (including reactivation) requires a total bond of at least 0.001 BNB.
  Active solvers can top up. Any solver can withdraw free collateral; falling below
  the activation minimum does not automatically deactivate it. Deactivation stops
  new assignments without releasing current locks.
- Claiming releases the lock and pays only the principal to the stealth recipient.
  A timeout refunds principal plus that swap's slashed collateral to the maker.
  The registry fee is advertised metadata, not charged by the vault.
- `totalEscrowedBalance` counts only open principal. `totalSolverBonds` counts both
  locked and free collateral. Unsolicited BNB is not part of either liability.

## Integration and security limits

**Do not use this version with production funds.** The requested assignment model
allows any maker to assign an active solver without proving the solver agreed to
that swap. Add per-swap solver authorization before exposing collateral to untrusted
makers. The vault also does not verify Zcash settlement or guarantee cross-chain
atomicity; coordinating both legs' deadlines and confirmations is an integration
responsibility. A maker or stealth recipient that rejects BNB can block its payout;
a failed transfer rolls back the entire claim or refund.

Addresses, amounts, commitments, solver metadata, and deadlines are public on BSC,
as are the preimage and caller-supplied nullifier on claim. The nullifier registry
only prevents exact reuse, not forgery of a Zcash nullifier. `verifyAuditReceipt`
only compares the stored value (including zero if supplied); it does not authenticate
an audit receipt. Keep private wallet material off-chain.

From the repository root:

```sh
forge test --root contracts
(cd formal && lean ShadeZECProof.lean)
```

The Lean model checks committed escrow and collateral transitions. It does not
verify Solidity bytecode, the SHA-256 implementation, or the external Zcash leg.
