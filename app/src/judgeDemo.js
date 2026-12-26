import {
  DEMO_MAKER, ORCHARD, claimSwap, initialState, makeReceipt, openSwap,
  prepare, quote, randomHex, verifyReceipt,
} from './swap.js';

// Run the real sandbox transitions in an isolated session. The panel only reveals snapshots.
export async function runJudgeDemo() {
  const start = initialState();
  const terms = () => prepare({
    ...quote('1', false), maker: DEMO_MAKER, solver: ORCHARD,
    stealthRecipient: randomHex(20), expiry: start.now + 300,
    reverse: false, domain: start.domain,
  });
  const first = await terms();
  const opened = openSwap(start, first);
  const [order] = opened.swaps;
  const settled = await claimSwap(opened, order.id, first.preimage, first.nullifier);
  const [claimed] = settled.swaps;
  const receipt = await makeReceipt(claimed);
  const verified = await verifyReceipt(receipt, claimed, start.domain);
  const tamperedVerified = await verifyReceipt({ ...receipt, amountZats: String(first.zats + 1n) }, claimed, start.domain);
  const second = await terms();
  const replayState = openSwap(settled, second);
  let replayError;
  try {
    await claimSwap(replayState, replayState.swaps[0].id, second.preimage, first.nullifier);
  } catch (err) {
    if (err.message !== 'NullifierAlreadyUsed') throw err;
    replayError = err.message;
  }
  if (!verified || tamperedVerified || !replayError) throw Error('A walkthrough check failed.');
  return {
    commitment: order.noteCommitment, hashlock: order.hashlock, escrow: opened.escrow,
    bondLock: opened.solvers.find(s => s.address === ORCHARD).lockedBond,
    paid: claimed.paid, preimage: claimed.revealed,
    released: order.bondLock - settled.solvers.find(s => s.address === ORCHARD).lockedBond,
    verified, tamperedVerified, replayError, replayStatus: replayState.swaps[0].status,
  };
}
