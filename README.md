# ShadeZEC v2

**A wallet-free private-liquidity simulator and live BNB Smart Chain Testnet vault console.** Built for the BNB Chain Privacy Hackathon, Shielded Labs × NoirWallet track: *Bringing ZEC to BNB Chain*.

Moving value out of shielded Zcash onto a public chain requires coordinating two settlement legs without disclosing the full payment intent. ShadeZEC demonstrates an architecture where the BNB vault holds native escrow behind a SHA-256 hashlock, a solver can put collateral at risk, and an auditor can verify a deliberately disclosed receipt against an opaque public commitment. The vault executes the BNB leg only. **This is a testnet prototype, not a deployed two-chain bridge.**

## Run and judge locally

```sh
cd app
npm ci
npm run dev
```

Open `http://localhost:5173/shade-zec/`. Use HTTPS or localhost for browser Web Crypto. The app uses React 18, Vite 6, modular source files, local CSS, and one lightweight QR encoder. No wallet, accounts, extensions or external UI assets are needed in Sandbox mode. The Vite deployment base is `/shade-zec/`.

1. **Swap → Run Happy Path** to open escrow, lock 10% solver collateral, commit a mock Zcash note, reveal a real SHA-256 preimage, pay the demo recipient and release collateral. An audit receipt is generated. Try Bad Preimage, Solver Timeout, and Nullifier Replay; they exercise mismatch, deadline/slashing, and replay rejection respectively. Use the manual controls for individual open, claim, advance, and refund steps. The clock advances on command and resets with the sandbox.
2. **Inspector** compares public BSC fields against local, simulated NoirWallet data. Inspect the canonical ABI selectors and encoded calldata, test raw 32-byte preimages, or replay the two simulated block feeds. The ZIP-321 QR and URI use a published Orchard test-vector receiver; **do not fund it**.
3. **Solvers** shows quotes, locks, settled volume and slashing. Register a demo solver, top up, and withdraw free collateral. Choose it from the quote selector, open an order, then try withdrawing the full deposit before and after relaying. In Live mode the registry covers known addresses (genesis, connected account, loaded orders and manual lookups), not a full historical index. The orderbook reads the latest 16 records plus loaded IDs.
4. **Compliance** generates a JSON receipt from a locally prepared, claimed swap. Load it in the verifier and compare a successful verification with the tampered-amount scenario. Receipts can be copied or downloaded. Sandbox receipts belong to that sandbox session and cannot be verified after reset. For a live receipt, the verifier also calls `verifyAuditReceipt` on-chain.
5. **Security** reads `nextSwapId`, `totalEscrowedBalance`, and `totalSolverBonds` directly from the testnet RPC and links to deployment evidence. Unavailable reads are marked, not replaced with simulated figures. The page also summarizes the Solidity tests and Lean model.

## Live BSC Testnet (97)

Click **Live BSC 97**. MetaMask will request account access and switch/add chain `0x61`. RPC reads do not require a connected wallet. To sign, use a funded testnet account and a **different BNB recipient address you control**. The UI never generates an arbitrary recipient for funded transactions. The ZEC amount, rate, memo, note and receipt token remain demonstrations even in Live mode. No action initiates a Zcash payment.

The UI supports live `openSwap`, `claimSwap`, `refundSwap`, `registerSolver`, `topUpSolverBond` and `withdrawSolverBond`. The open flow reads the actual swap ID from the confirmed `SwapOpened` event. Keep the tab open if relying on local secrets: they are in memory and lost on reload. For an existing order, load its ID in **Solvers**, then use the Swap timeline’s manual bytes32 preimage and nullifier fields. Do not share an unrevealed preimage unless you intend the recipient to be paid; anyone can relay it before expiry. Anyone can also trigger an expired refund, but payment goes only to the stored maker.

| BSC Testnet deployment | Value |
| --- | --- |
| Chain ID | `97` (`0x61`) |
| RPC | `https://data-seed-prebsc-1-s1.bnbchain.org:8545` |
| Explorer | `https://testnet.bscscan.com` |
| Vault V2 | [0xd0bE5D6d19A66b0d7594E6aF6FFE6AeBF921AD0F](https://testnet.bscscan.com/address/0xd0bE5D6d19A66b0d7594E6aF6FFE6AeBF921AD0F) |
| Deploy TX | [0x33bba44d8ff3c397b7042ba4b2b8a7d3991438ef257056fafd958019dc31d5be](https://testnet.bscscan.com/tx/0x33bba44d8ff3c397b7042ba4b2b8a7d3991438ef257056fafd958019dc31d5be) |
| `registerSolver` TX | [0x2f91974bc84f7740d27d07b9fc770c7b4d84528f5097a49f387e90d654be3098](https://testnet.bscscan.com/tx/0x2f91974bc84f7740d27d07b9fc770c7b4d84528f5097a49f387e90d654be3098) |
| `openSwap` TX | [0x5a95b2196b8dfba9a929979f56708bf2e7c0bea5cc86e0f553620419f4ea0d63](https://testnet.bscscan.com/tx/0x5a95b2196b8dfba9a929979f56708bf2e7c0bea5cc86e0f553620419f4ea0d63) |
| Genesis solver | `0xE25D3ed9f271c42543B53dd4C6748eC910033caE` |
| Demo payout | `0xA29a1e430412D7C6D908121d999De16c43D1b60b` |

## Architecture and settlement rules

| Layer | Responsibility |
| --- | --- |
| `app/src/swap.js` | Integer quotes, Web Crypto SHA-256, domain-separated note and receipt commitments, ZIP-321 payload, ABI encoding, immutable sandbox transitions |
| `app/src/live.js` | Block-tagged testnet reads, vault tuple decoding, MetaMask chain switching/signing, receipt tracking |
| `contracts/src/ShadeZECVault.sol` | Native tBNB escrow, optional solver bond, claim/refund deadline, exact nullifier replay registry |
| `formal/ShadeZECProof.lean` | Abstract model of committed escrow and collateral transitions |

`openSwap(bytes32,bytes32,bytes32,uint64,address,address)` escrows principal. A zero solver address selects P2P; otherwise the active solver is locked for 10% of principal, rounded down with a 1 wei minimum. `claimSwap` requires a matching SHA-256 preimage and an unused nonzero nullifier **before** the deadline. It pays principal to the stored recipient and releases the solver lock. At or after the deadline, `refundSwap` pays the maker the principal plus any slashed collateral. The `feeBps` registry value is an advertised quote; **the vault does not charge or distribute a fee**.

## Verification

```sh
(cd app && npm test && npm run build)
forge test --root contracts
(cd formal && lean ShadeZECProof.lean)
```

- **Node:** 16 passing tests, including six-argument ABI encoding, dynamic solver metadata, SHA-256 vectors, bond accounting, exact timelock boundary, replay and tamper detection, RPC decoding and a mocked wallet round trip.
- **Foundry:** 29/29 passing, including 256 runs per fuzz test. Covers CEI, the custom reentrancy guard, payout rollback, solver slashing and multi-swap accounting.
- **Lean 4.30.0:** 8/8 named properties checked, zero `sorry`: `atomic_exclusivity`, `timelock_refund_safety`, `preimage_hashlock_soundness`, `escrow_balance_conservation`, `nullifier_uniqueness`, `swap_terminal_stability`, `solver_bond_conservation`, `solver_slashing_safety`.

## Privacy and safety boundaries

- **No production funds.** The contract cannot verify Zcash settlement and cannot guarantee atomic settlement across both chains by itself. A production coordinator would need a real Zcash wallet/settlement integration, aligned deadlines and confirmation policies. The Lean proofs cover the abstract model, not Solidity bytecode, SHA-256 security, or external chain behavior.
- **BSC is public.** The maker and recipient addresses, solver, tBNB value, deadlines and commitments are visible. Claim calldata reveals the preimage and nullifier. The nullifier registry blocks exact reuse, not forgery of an Orchard nullifier. The sandbox’s randomly generated recipient is an address-shaped placeholder with no spendable key; fresh addresses do not prevent graph-based correlation. Known quote terms can make the ZEC amount inferable.
- **Disclosure is not attestation.** The receipt verifies that the disclosed fields match commitments supplied to the vault. It does not prove an Orchard payment, authenticate an identity, or carry a real NoirWallet viewing key. Share it only with the intended auditor.
- **Solver consent is not enforced.** The vault lets any other maker assign an active solver with sufficient free bond. Require per-swap authorization before exposing collateral to untrusted makers. A recipient or maker that rejects native BNB can prevent its payout; the corresponding transaction rolls back.
