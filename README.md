# ShadeZEC v2

**A private-liquidity simulator, BNB Smart Chain Testnet vault console, and independent NoirWallet payment demo.** Built for the BNB Chain Privacy Hackathon, Shielded Labs × NoirWallet track: *Bringing ZEC to BNB Chain*.

Moving value out of shielded Zcash onto a public chain requires coordinating two settlement legs without disclosing the full payment intent. ShadeZEC demonstrates an architecture where the BNB vault holds native escrow behind a SHA-256 hashlock, a solver can put collateral at risk, and an auditor can verify a deliberately disclosed receipt against an opaque public commitment. The vault executes the BNB leg only. **The BSC vault is a testnet prototype, not a deployed two-chain bridge. The optional NoirWallet extension path can spend real ZEC on mainnet.**

## Judge Guide (60 seconds)

- **0–15 seconds:** In **Swap → Sandbox**, click **Run 15s Judge Demo**. The walkthrough contrasts a public transfer with a mock Zcash commitment, opens escrow, locks 10% solver collateral, reveals a SHA-256 preimage, and releases the payout and bond. The final step verifies a selective audit receipt, rejects a changed amount, and blocks a reused nullifier. No wallet or funds are involved; you can pause or step through manually.
- **15–40 seconds:** Click **Run Happy Path**, then open **Compliance** to inspect the receipt or try the tampered-amount scenario. The guided demo is isolated and leaves your main Sandbox unchanged.
- **40–60 seconds:** Open **Security** for the BSC Testnet 97 deployment evidence and the Solidity and Lean verification summaries. The deployed vault covers the BNB leg only; this is not a deployed two-chain bridge.

## Run and judge locally

```sh
cd app
npm ci
npm run dev
```

Open `http://localhost:5173/shade-zec/`. Use HTTPS or localhost for browser Web Crypto. The app uses React 18, Vite 6, modular source files, local CSS, and one lightweight QR encoder. No wallet, accounts, extensions or external UI assets are needed in Sandbox mode. The Vite deployment base is `/shade-zec/`.

1. **Swap → Run Happy Path** to open escrow, lock 10% solver collateral, commit a mock Zcash note, reveal a real SHA-256 preimage, pay the demo recipient and release collateral. An audit receipt is generated. Try Bad Preimage, Solver Timeout, and Nullifier Replay; they exercise mismatch, deadline/slashing, and replay rejection respectively. Use the manual controls for individual open, claim, advance, and refund steps. The clock advances on command and resets with the sandbox.
2. **Inspector** compares public BSC fields with the local escrow demo data and shows the separate NoirWallet RPC activity. Inspect the canonical ABI selectors and encoded calldata, test raw 32-byte preimages, or replay the two simulated block feeds. The ZIP-321 QR and URI use a published Orchard test-vector receiver; **do not fund it**.
3. **Solvers** shows quotes, locks, settled volume and slashing. Register a demo solver, top up, and withdraw free collateral. Choose it from the quote selector, open an order, then try withdrawing the full deposit before and after relaying. In Live mode the registry covers known addresses (genesis, connected account, loaded orders and manual lookups), not a full historical index. The orderbook reads the latest 16 records plus loaded IDs.
4. **Compliance** generates a JSON receipt from a locally prepared, claimed swap. Load it in the verifier and compare a successful verification with the tampered-amount scenario. Receipts can be copied or downloaded. Sandbox receipts belong to that sandbox session and cannot be verified after reset. For a live receipt, the verifier also calls `verifyAuditReceipt` on-chain.
5. **Security** reads `nextSwapId`, `totalEscrowedBalance`, and `totalSolverBonds` directly from the testnet RPC and links to deployment evidence. Unavailable reads are marked, not replaced with simulated figures. The page also summarizes the Solidity tests and Lean model.

## NoirWallet: Sandbox and Zcash mainnet

- **Without the extension:** Click **Connect Noir Wallet**. The header shows **Sandbox Noir Adapter**. In **Swap → NoirWallet Shielded Payment**, keep the prefilled simulated recipient and amount, click **Sign Intent (Derived)**, then **Send Shielded ZEC via NoirWallet**. The official adapter calls an in-memory provider, which returns fake balances, signatures and txids. No browser wallet, chain, or funds are used.
- **With the extension:** The header shows **NoirWallet Extension Detected** when `window.noirwallet.zcash` is available. Connect and approve account access. Enter a verified **mainnet** Unified or Sapling recipient and decimal ZEC amount (up to eight decimal places). Sign the intent, then explicitly confirm the transfer and review the address, shielded output and fees in NoirWallet before approving. **This requests a real mainnet transfer even if the BSC switch says Sandbox.** The demo QR address is not a payment destination. A rejected or failed extension request is never retried in Sandbox.
- **What is recorded:** **Inspector → NoirWallet Adapter RPC Log** labels calls as Extension or Sandbox. It records request names, timing and status without raw payloads, and displays the latest derived signature and txid for each mode in memory only. A returned mainnet txid is not confirmation. Neither the signature nor the txid is written to BSC or associated on-chain with a BSC escrow. The intent and payment details are visible to the extension; derived signing does not guarantee anonymity.

The lockfile resolves `@rhea-finance/zcash-wallet-adapter` to **0.2.13**. The app mounts `<WalletProvider adapters={adapters} autoConnect>` from `/react` with a memoized `NoirZcashWalletAdapter({ network: "mainnet" })` from `/noir-wallet`. The store allows silent reconnection to a previously authorized extension session (`zcash_getAccounts`); Sandbox sessions are not persisted.

| App action | NoirWallet adapter / RPC |
| --- | --- |
| Connect | `connect()` → `zcash_requestAccounts`; the RPC returns `shielded` and `transparent`, which the adapter exposes as `shieldedAddress` and `transparentAddress`. |
| Read balance | `getBalance()` → `zcash_getBalance`; displays `shielded` and `available` in ZEC when returned. |
| Sign intent | `signMessage(intent, { signingMode: "derived" })` → `zcash_signMessage`; signature only, no transfer. |
| Send | `signAndSendTransaction({ to, amount, memo, fundingSource: "shielded" })` → `zcash_sendTransaction`; the app checks the memo against **512 UTF-8 bytes** before sending. The wallet handles destination validation, authorization and broadcast. |
| Disconnect | `disconnect()` clears the session through the adapter, which uses the provider disconnect hook or `zcash_disconnect`. |

## Live BSC Testnet (97)

Click **Live BSC 97**. MetaMask will request account access and switch/add chain `0x61`. RPC reads do not require a connected wallet. To sign, use a funded testnet account and a **different BNB recipient address you control**. The UI never generates an arbitrary recipient for funded transactions. The escrow quote, note and receipt token remain demonstrations even in Live BSC mode. BSC actions never initiate a Zcash payment; the separate NoirWallet payment panel can do so with the extension.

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
| `app/src/noirAdapter.js` / `useNoirWallet.js` | Extension/Sandbox routing, wallet status, derived intent, shielded send validation and in-memory RPC activity |
| `app/src/live.js` | Block-tagged testnet reads, vault tuple decoding, MetaMask chain switching/signing, receipt tracking |
| `contracts/src/ShadeZECVault.sol` | Native tBNB escrow, optional solver bond, claim/refund deadline, exact nullifier replay registry |
| `formal/ShadeZECProof.lean` | Abstract model of committed escrow and collateral transitions |

`openSwap(bytes32,bytes32,bytes32,uint64,address,address)` escrows principal. A zero solver address selects P2P; otherwise the active solver is locked for 10% of principal, rounded down with a 1 wei minimum. `claimSwap` requires a matching SHA-256 preimage and an unused nonzero nullifier **before** the deadline. It pays principal to the stored recipient and releases the solver lock. At or after the deadline, `refundSwap` pays the maker the principal plus any slashed collateral. The `feeBps` registry value is an advertised quote; **the vault does not charge or distribute a fee**.

## `@shadezec/sdk`

The [Node 22 SDK](sdk/README.md) has no runtime dependencies. It provides exact demo quotes, hashlock and nullifier helpers, memo checks, and offline receipt verification against a trusted claimed-swap record.

```ts
import { quote, CHAIN_ID, SHADEZEC_VAULT_V2, isValidMemo } from '@shadezec/sdk';

const { valueWei, solverBondWei } = quote('1'); // 1.28 tBNB escrow, 0.128 tBNB bond
console.log(CHAIN_ID, SHADEZEC_VAULT_V2, valueWei, solverBondWei);
console.log(isValidMemo('Selective disclosure')); // true
```

## Verification

```sh
(cd app && npm test && npm run build)
(cd sdk && npm ci && npm run build && node --test)
forge test --root contracts
(cd formal && lean ShadeZECProof.lean)
```

- **Node:** 23 passing app tests and 7 SDK tests. The app tests cover the guided demo and include checks for vault ABI and settlement behavior, BSC RPC decoding and mocked wallet calls, plus the official Noir adapter with an injected mock provider and Sandbox. The Noir tests verify derived signing, shielded funding, exactly 512 UTF-8 memo bytes and oversized memo rejection. No funded extension transaction is needed for the tests.
- **Foundry:** 29/29 passing, including 256 runs per fuzz test. Covers CEI, the custom reentrancy guard, payout rollback, solver slashing and multi-swap accounting.
- **Lean 4.30.0:** 8/8 named properties checked, zero `sorry`: `atomic_exclusivity`, `timelock_refund_safety`, `preimage_hashlock_soundness`, `escrow_balance_conservation`, `nullifier_uniqueness`, `swap_terminal_stability`, `solver_bond_conservation`, `solver_slashing_safety`.

## Privacy and safety boundaries

- **No atomic cross-chain settlement.** The BSC vault cannot verify the separate Zcash transfer or enforce its confirmation. A production coordinator would need a protocol to link and verify both legs, aligned deadlines, and confirmation policies. The Lean proofs cover the abstract model, not Solidity bytecode, SHA-256 security, or external chain behavior.
- **BSC is public.** The maker and recipient addresses, solver, tBNB value, deadlines and commitments are visible. Claim calldata reveals the preimage and nullifier. The nullifier registry blocks exact reuse, not forgery of an Orchard nullifier. The sandbox’s randomly generated recipient is an address-shaped placeholder with no spendable key; fresh addresses do not prevent graph-based correlation. Known quote terms can make the ZEC amount inferable.
- **Disclosure is not attestation.** The receipt verifies that the disclosed fields match commitments supplied to the vault. It does not prove an Orchard payment, authenticate an identity, or carry a real NoirWallet viewing key. Share it only with the intended auditor.
- **Solver consent is not enforced.** The vault lets any other maker assign an active solver with sufficient free bond. Require per-swap authorization before exposing collateral to untrusted makers. A recipient or maker that rejects native BNB can prevent its payout; the corresponding transaction rolls back.
