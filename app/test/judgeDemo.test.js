import assert from 'node:assert/strict';
import test from 'node:test';
import { runJudgeDemo } from '../src/judgeDemo.js';
import { hashPreimage, isWord } from '../src/swap.js';

test('judge walkthrough executes escrow, payout, audit and replay checks', async () => {
  const demo = await runJudgeDemo();
  assert.equal(isWord(demo.commitment), true);
  assert.equal(demo.escrow, 1_280_000_000_000_000_000n);
  assert.equal(demo.bondLock, demo.escrow / 10n);
  assert.equal(await hashPreimage(demo.preimage), demo.hashlock);
  assert.equal(demo.paid, demo.escrow);
  assert.equal(demo.released, demo.bondLock);
  assert.equal(demo.verified, true);
  assert.equal(demo.tamperedVerified, false);
  assert.equal(demo.replayError, 'NullifierAlreadyUsed');
  assert.equal(demo.replayStatus, 'open');
});

test('each replay of the walkthrough starts in a fresh sandbox', async () => {
  const [first, second] = await Promise.all([runJudgeDemo(), runJudgeDemo()]);
  assert.notEqual(first.commitment, second.commitment);
  assert.equal(first.paid, second.paid);
});
