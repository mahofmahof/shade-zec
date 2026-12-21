# ShadeZEC — Shielded ZEC ↔ BNB Atomic Swap Vault

**BNB Chain Privacy Hackathon · Shielded Labs × NoirWallet track · Bringing ZEC to BNB Chain**

ShadeZEC is a browser-only prototype that shows how a shielded ZEC payment and tBNB escrow could be linked through a shared SHA-256 hashlock. The console computes real hashes and ABI-encodes example calls, but the wallet, escrow, clock, and settlement are simulated. **Do not enter wallet secrets, generate secrets here for a live swap, or send funds to a demo address.**

## Problem & motivation

The goal is to let two parties exchange ZEC and BNB without wrapping ZEC or publishing the raw details of a shielded note on BNB Chain. A hash-time-locked contract (HTLC) shows how a common condition can connect the two legs: revealing the secret to claim one leg gives the other party the secret to claim the other. Both parties still need to verify that the opposite leg is funded and spendable under the agreed conditions. The current demo exercises only the **BNB-side state machine**; it does not establish cross-chain atomicity.

## Run the demo locally

```bash
cd app
npm ci
npm run dev
# Open the URL printed by Vite, under /shade-zec/.
```

```bash
npm test       # Node tests: hashing, ABI, settlement and replay rejection
npm run build # Static output: dist/ inside app/
npm run preview
```

Use HTTPS or localhost so Web Crypto is available. To exercise both outcomes:

1. Generate a demo note commitment and HTLC material, then open the swap. Inspect the `open` calldata and separate `msg.value`.
2. Reveal the preimage and change a hex digit. The live check should fail and the claim should be rejected. Restore the original and claim to see the demo payout and disclosed preimage.
3. Select **New swap**, generate fresh material, and open another escrow. Select **Advance to expiry** and then **Refund swap**. Notice that claim is no longer available.

## NoirWallet adapter & privacy boundary

| Data                                                        | Where it appears in this demo                                  | Intended BNB visibility  |
| ----------------------------------------------------------- | -------------------------------------------------------------- | ------------------------ |
| Shielded ZEC amount, optional memo, mock `u1demo-…` address | In-memory browser state only; never sent to a wallet or RPC    | Not present in calldata  |
| Random commitment salt                                      | Local to note generation                                       | Not sent                 |
| `zecNoteCommitment`                                         | SHA-256 of domain-separated demo note data, including the salt | Public at open           |
| Hashlock, counterparty, expiry, tBNB amount                 | Demo escrow, in calldata or `msg.value`                        | Public at open           |
| Preimage, replay nullifier                                  | Local generation; disclosed by simulated claim                 | Public in claim calldata |

The **NoirWallet Zcash Wallet Adapter** is a stub. `u1demo-…` is deliberately not a valid Unified Address. The demo digest is neither an Orchard note commitment nor evidence of a valid or funded shielded note; the random replay marker is not a Zcash note nullifier. No inputs are persisted or sent to a chain; values reset when the page reloads. Google Fonts loads static font assets if available; it does not receive the form inputs. On a real chain, keep the preimage secret until the appropriate transaction is ready: publishing claim calldata can disclose it even if the call reverts. Public timing and counterparties may also allow activity to be correlated.

## SHA-256 HTLC architecture

`ShadeZECVault.sol` is the BNB-side vault. It uses Solidity `sha256` (EVM precompile `0x02`), checks-effects-interactions (CEI), and a custom `nonReentrant` guard around claim and refund transfers. The simulator computes `SHA-256` over **raw bytes** using Web Crypto and separates the calldata selector/arguments from the payable value.

| State change    | Demo ABI                                                                                       | Condition and effect                                                                                                                                                                                  |
| --------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Draft → Open    | `openSwap(bytes32 hashlock, bytes32 zecNoteCommitment, uint64 timelock, address counterparty)` | Demo maker locks positive tBNB; timelock is an absolute Unix timestamp in seconds.                                                                                                                    |
| Open → Claimed  | `claimSwap(uint256 swapId, bytes32 preimage, bytes32 nullifier)`                               | Anyone can submit a claim strictly before expiry if the preimage matches and the nonzero nullifier is unused. Only the stored counterparty is paid. Escrow is released and the preimage is disclosed. |
| Open → Refunded | `refundSwap(uint256 swapId)`                                                                   | Anyone can trigger a refund at or after expiry; only the stored maker is paid. No secret is revealed.                                                                                                 |

Claim and refund are mutually exclusive. Demo swap IDs start at zero, as in the contract, but are local to the page; the demo also keeps its replay registry in memory for the session, whereas the contract stores used nullifiers across swaps. The previews encode the checked-in vault ABI; only a deployed instance can supply actual swap IDs and block timestamps. A real two-leg swap additionally needs compatible Zcash-side claim/refund functionality, strictly ordered expiries with enough safety margin for both chains' confirmations, and verification of the opposing leg before revealing a secret. Nothing here implements an Orchard redemption transaction.

## Foundry unit & fuzz verification

The contract CI job runs this when `contracts/` contains a Foundry project:

```bash
forge test --root contracts
```

The suite covers opening funded escrow, wrong preimages, nullifier reuse, claim/refund exclusivity, the exact expiry boundary, reentrancy, failed-transfer rollback, and accounting under fuzzed inputs.

## Lean 4 formal verification

[`formal/ShadeZECProof.lean`](formal/ShadeZECProof.lean) checks six main results with **zero `sorry` placeholders**: claim/refund exclusivity, refund timing, preimage matching, escrow conservation, nullifier uniqueness, and stability of terminal states. CI compiles the file with warnings treated as errors; if a Lake project is present, it runs `lake build` and checks the proof with `lake env lean`. It uses a repository-provided `lean-toolchain` when available, otherwise Lean `v4.30.0`.

```bash
# From the repository root for a standalone proof file with no toolchain pin:
lean +leanprover/lean4:v4.30.0 -DwarningAsError=true formal/ShadeZECProof.lean
```

These results describe the Lean model with an abstract hash function. They do not prove correspondence with Solidity bytecode, the behavior of SHA-256, or the Zcash leg.

## BSC Testnet deployment & live demo

| Item                    | Value                                                      |
| ----------------------- | ---------------------------------------------------------- |
| Network                 | BNB Smart Chain Testnet, chain ID `97`                     |
| RPC (config only)       | `https://data-seed-prebsc-1-s1.bnbchain.org:8545`          |
| Explorer                | `https://testnet.bscscan.com`                              |
| Vault contract          | `TBD — add verified BSC Testnet contract address`          |
| Deployment transaction  | `TBD — add BSC Testnet transaction hash`                   |
| Sample swap transaction | `TBD — add BSC Testnet transaction hash`                   |
| Hosted console          | `https://<owner>.github.io/shade-zec/` (replace `<owner>`) |

Populate `vaultAddress`, `deployTxHash`, and `sampleSwapTxHash` in [`app/src/config.js`](app/src/config.js) and set `isDeployed: true` after verifying the network, address, and receipts. This enables explorer links; it does **not** enable live wallet or contract calls.

For a GitHub project named `shade-zec`, select **Settings → Pages → Source → GitHub Actions**. Push to `main` or dispatch the Pages workflow on `main`. It builds the static frontend with Node 20, then publishes `app/dist` under `/shade-zec/`. A project with a different Pages path must update the Vite base before deploying.
