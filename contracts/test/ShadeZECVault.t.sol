// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {TestBase} from "./TestBase.sol";
import {ShadeZECVault} from "../src/ShadeZECVault.sol";

contract ReentrantRecipient {
    ShadeZECVault private immutable vault;
    bytes private nestedCall;
    bool public nestedSucceeded;
    bytes4 public nestedError;
    uint256 public callbacks;

    constructor(ShadeZECVault vault_) {
        vault = vault_;
    }

    function arm(bytes calldata data) external {
        nestedCall = data;
    }

    receive() external payable {
        ++callbacks;
        (bool success, bytes memory data) = address(vault).call(nestedCall);
        nestedSucceeded = success;
        if (data.length >= 4) nestedError = bytes4(data);
    }
}

contract ToggleRecipient {
    error PaymentRejected();

    bool public rejects = true;

    function acceptPayments() external {
        rejects = false;
    }

    receive() external payable {
        if (rejects) revert PaymentRejected();
    }
}

contract ShadeZECVaultTest is TestBase {
    ShadeZECVault private vault;
    address private constant MAKER = address(0xA11CE);
    address private constant RECIPIENT = address(0xB0B);
    address private constant RELAYER = address(0xCAFE);
    uint256 private constant AMOUNT = 1 ether;
    uint64 private constant DEADLINE = 2_000;
    bytes32 private constant PREIMAGE = bytes32(uint256(42));
    bytes32 private constant WRONG_PREIMAGE = bytes32(uint256(43));
    bytes32 private constant AUDIT = bytes32(uint256(8));
    bytes32 private constant NOTE = bytes32(uint256(7));
    bytes32 private constant NULLIFIER = bytes32(uint256(11));
    bytes32 private constant OTHER_NULLIFIER = bytes32(uint256(12));

    event SwapOpened(
        uint256 indexed swapId,
        address indexed maker,
        address indexed stealthRecipient,
        address solver,
        uint256 amount,
        uint256 bondLock,
        bytes32 hashlock,
        bytes32 zecNoteCommitment,
        bytes32 auditCommitment,
        uint64 timelock
    );
    event SwapClaimed(
        uint256 indexed swapId, address indexed stealthRecipient, bytes32 preimage, bytes32 nullifier, uint256 amount
    );
    event SwapRefunded(uint256 indexed swapId, address indexed maker, uint256 amount);

    function setUp() public {
        vault = new ShadeZECVault();
        vm.warp(1_000);
        vm.deal(MAKER, 10 ether);
    }

    function _hash(bytes32 preimage) private pure returns (bytes32) {
        return sha256(abi.encodePacked(preimage));
    }

    function _open() private returns (uint256) {
        return _openTo(MAKER, RECIPIENT, DEADLINE);
    }

    function _openTo(address maker, address taker, uint64 deadline) private returns (uint256) {
        bytes32 hashlock = _hash(PREIMAGE);
        vm.prank(maker);
        return vault.openSwap{value: AMOUNT}(hashlock, NOTE, AUDIT, deadline, taker, address(0));
    }

    function _assertStatus(uint256 id, ShadeZECVault.SwapStatus expected) private view {
        vm.assertEq(uint256(vault.getSwap(id).status), uint256(expected));
    }

    function _assertEscrow(uint256 expected) private view {
        vm.assertEq(vault.totalEscrowedBalance(), expected);
        vm.assertEq(address(vault).balance, expected); // No unsolicited funds in these tests.
    }

    function testOpenAndClaimSwap() public {
        vm.expectEmit(true, true, true, true, address(vault));
        emit SwapOpened(0, MAKER, RECIPIENT, address(0), AMOUNT, 0, _hash(PREIMAGE), NOTE, AUDIT, DEADLINE);
        uint256 id = _open();
        ShadeZECVault.Swap memory swap = vault.getSwap(id);
        vm.assertEq(id, 0);
        vm.assertEq(swap.maker, MAKER);
        vm.assertEq(swap.stealthRecipient, RECIPIENT);
        vm.assertEq(swap.amount, AMOUNT);
        vm.assertEq(swap.solver, address(0));
        vm.assertEq(swap.bondLock, 0);
        vm.assertEq(swap.auditCommitment, AUDIT);
        vm.assertEq(swap.hashlock, _hash(PREIMAGE));
        vm.assertEq(swap.zecNoteCommitment, NOTE);
        vm.assertEq(swap.timelock, DEADLINE);
        vm.assertEq(swap.claimedNullifier, bytes32(0));
        vm.assertFalse(vault.usedNullifiers(NULLIFIER));
        _assertStatus(id, ShadeZECVault.SwapStatus.Open);
        _assertEscrow(AMOUNT);

        // The last instant before expiry is eligible, and a relayer cannot redirect payment.
        vm.warp(DEADLINE - 1);
        vm.expectEmit(true, true, false, true, address(vault));
        emit SwapClaimed(id, RECIPIENT, PREIMAGE, NULLIFIER, AMOUNT);
        vm.prank(RELAYER);
        vault.claimSwap(id, PREIMAGE, NULLIFIER);
        vm.assertEq(RECIPIENT.balance, AMOUNT);
        vm.assertEq(RELAYER.balance, 0);
        vm.assertEq(MAKER.balance, 9 ether);
        vm.assertEq(vault.getSwap(id).claimedNullifier, NULLIFIER);
        vm.assertTrue(vault.usedNullifiers(NULLIFIER));
        _assertStatus(id, ShadeZECVault.SwapStatus.Claimed);
        _assertEscrow(0);
    }

    function testOpenAndRefundAfterTimelock() public {
        uint256 id = _open();
        vm.warp(DEADLINE);
        vm.expectEmit(true, true, false, true, address(vault));
        emit SwapRefunded(id, MAKER, AMOUNT);
        vm.prank(RELAYER);
        vault.refundSwap(id);
        vm.assertEq(MAKER.balance, 10 ether);
        vm.assertEq(RECIPIENT.balance, 0);
        vm.assertEq(RELAYER.balance, 0);
        vm.assertEq(vault.getSwap(id).claimedNullifier, bytes32(0));
        _assertStatus(id, ShadeZECVault.SwapStatus.Refunded);
        _assertEscrow(0);

        vm.expectRevert(ShadeZECVault.SwapNotOpen.selector);
        vault.refundSwap(id);
    }

    function testRevertInvalidPreimage() public {
        uint256 id = _open();
        vm.expectRevert(ShadeZECVault.InvalidPreimage.selector);
        vault.claimSwap(id, WRONG_PREIMAGE, NULLIFIER);
        vm.assertFalse(vault.usedNullifiers(NULLIFIER));
        _assertStatus(id, ShadeZECVault.SwapStatus.Open);
        _assertEscrow(AMOUNT);
    }

    function testRevertNullifierReplayAcrossSwaps() public {
        uint256 first = _open();
        uint256 second = _open();
        vm.assertEq(second, first + 1);
        _assertEscrow(2 * AMOUNT);
        vault.claimSwap(first, PREIMAGE, NULLIFIER);
        vm.expectRevert(ShadeZECVault.NullifierAlreadyUsed.selector);
        vault.claimSwap(second, PREIMAGE, NULLIFIER);
        _assertStatus(second, ShadeZECVault.SwapStatus.Open);
        _assertEscrow(AMOUNT);
        vault.claimSwap(second, PREIMAGE, OTHER_NULLIFIER);
        vm.assertTrue(vault.usedNullifiers(NULLIFIER));
        vm.assertTrue(vault.usedNullifiers(OTHER_NULLIFIER));
        vm.assertEq(RECIPIENT.balance, 2 * AMOUNT);
        _assertEscrow(0);
    }

    function testRevertDoubleClaim() public {
        uint256 id = _open();
        vault.claimSwap(id, PREIMAGE, NULLIFIER);
        vm.expectRevert(ShadeZECVault.SwapNotOpen.selector);
        vault.claimSwap(id, PREIMAGE, OTHER_NULLIFIER);
        vm.assertFalse(vault.usedNullifiers(OTHER_NULLIFIER));
        _assertEscrow(0);
    }

    function testRevertRefundBeforeTimelock() public {
        uint256 id = _open();
        vm.warp(DEADLINE - 1);
        vm.expectRevert(ShadeZECVault.RefundTooEarly.selector);
        vault.refundSwap(id);
        _assertStatus(id, ShadeZECVault.SwapStatus.Open);
        _assertEscrow(AMOUNT);
    }

    function testRevertRefundAfterClaim() public {
        uint256 id = _open();
        vault.claimSwap(id, PREIMAGE, NULLIFIER);
        vm.warp(DEADLINE);
        vm.expectRevert(ShadeZECVault.SwapNotOpen.selector);
        vault.refundSwap(id);
    }

    function testRevertClaimAfterRefund() public {
        uint256 id = _open();
        vm.warp(DEADLINE);
        vault.refundSwap(id);
        vm.expectRevert(ShadeZECVault.SwapNotOpen.selector);
        vault.claimSwap(id, PREIMAGE, NULLIFIER);
        vm.assertFalse(vault.usedNullifiers(NULLIFIER));
    }

    function testRevertClaimAtOrAfterTimelock() public {
        uint256 id = _open();
        vm.warp(DEADLINE);
        vm.expectRevert(ShadeZECVault.ClaimExpired.selector);
        vault.claimSwap(id, PREIMAGE, NULLIFIER);
        vm.warp(DEADLINE + 1);
        vm.expectRevert(ShadeZECVault.ClaimExpired.selector);
        vault.claimSwap(id, PREIMAGE, NULLIFIER);
        _assertStatus(id, ShadeZECVault.SwapStatus.Open);
        _assertEscrow(AMOUNT);
    }

    function _invalidOpen(uint256 amount, bytes32 hashlock, bytes32 note, uint64 deadline, address taker, bytes4 err)
        private
    {
        vm.expectRevert(err);
        vm.prank(MAKER);
        vault.openSwap{value: amount}(hashlock, note, AUDIT, deadline, taker, address(0));
    }

    function testRevertInvalidOpenParams() public {
        bytes32 hashlock = _hash(PREIMAGE);
        _invalidOpen(0, hashlock, NOTE, DEADLINE, RECIPIENT, ShadeZECVault.InvalidAmount.selector);
        _invalidOpen(AMOUNT, 0, NOTE, DEADLINE, RECIPIENT, ShadeZECVault.InvalidHashlock.selector);
        _invalidOpen(AMOUNT, hashlock, 0, DEADLINE, RECIPIENT, ShadeZECVault.InvalidNoteCommitment.selector);
        _invalidOpen(AMOUNT, hashlock, NOTE, DEADLINE, address(0), ShadeZECVault.InvalidStealthRecipient.selector);
        _invalidOpen(AMOUNT, hashlock, NOTE, DEADLINE, MAKER, ShadeZECVault.InvalidStealthRecipient.selector);
        _invalidOpen(AMOUNT, hashlock, NOTE, 999, RECIPIENT, ShadeZECVault.InvalidTimelock.selector);
        _invalidOpen(AMOUNT, hashlock, NOTE, 1_000, RECIPIENT, ShadeZECVault.InvalidTimelock.selector);
        vm.assertEq(vault.nextSwapId(), 0);
        vm.assertEq(MAKER.balance, 10 ether);
        _assertEscrow(0);
    }

    function _assertReentryBlocked(ReentrantRecipient recipient) private view {
        vm.assertFalse(recipient.nestedSucceeded());
        vm.assertEq(bytes32(recipient.nestedError()), bytes32(ShadeZECVault.ReentrantCall.selector));
    }

    function testReentrancyProtectionOnClaimAndRefund() public {
        ReentrantRecipient receiver = new ReentrantRecipient(vault);
        vm.deal(address(receiver), AMOUNT);
        uint256 refundId = _openTo(address(receiver), RECIPIENT, DEADLINE - 1);
        uint256 claimId = _openTo(MAKER, address(receiver), DEADLINE);
        uint256 stillOpen = _openTo(MAKER, RECIPIENT, DEADLINE + 1);
        vm.warp(DEADLINE - 1);

        // Each nested call would be valid on a different swap without the guard.
        receiver.arm(abi.encodeCall(vault.refundSwap, (refundId)));
        vault.claimSwap(claimId, PREIMAGE, NULLIFIER);
        _assertReentryBlocked(receiver);
        _assertStatus(refundId, ShadeZECVault.SwapStatus.Open);
        vm.assertEq(receiver.callbacks(), 1);
        vm.assertEq(address(receiver).balance, AMOUNT);
        _assertEscrow(2 * AMOUNT);

        receiver.arm(abi.encodeCall(vault.claimSwap, (stillOpen, PREIMAGE, OTHER_NULLIFIER)));
        vault.refundSwap(refundId);
        _assertReentryBlocked(receiver);
        _assertStatus(claimId, ShadeZECVault.SwapStatus.Claimed);
        _assertStatus(refundId, ShadeZECVault.SwapStatus.Refunded);
        _assertStatus(stillOpen, ShadeZECVault.SwapStatus.Open);
        vm.assertFalse(vault.usedNullifiers(OTHER_NULLIFIER));
        vm.assertEq(receiver.callbacks(), 2);
        vm.assertEq(address(receiver).balance, 2 * AMOUNT);
        _assertEscrow(AMOUNT);
    }

    function testClaimTransferFailureRollsBack() public {
        ToggleRecipient receiver = new ToggleRecipient();
        uint256 id = _openTo(MAKER, address(receiver), DEADLINE);
        vm.expectRevert(ShadeZECVault.TransferFailed.selector);
        vault.claimSwap(id, PREIMAGE, NULLIFIER);
        _assertStatus(id, ShadeZECVault.SwapStatus.Open);
        vm.assertEq(vault.getSwap(id).claimedNullifier, bytes32(0));
        vm.assertFalse(vault.usedNullifiers(NULLIFIER));
        _assertEscrow(AMOUNT);
        receiver.acceptPayments();
        vault.claimSwap(id, PREIMAGE, NULLIFIER);
        vm.assertEq(address(receiver).balance, AMOUNT);
        _assertEscrow(0);
    }

    function testRefundTransferFailureRollsBack() public {
        ToggleRecipient receiver = new ToggleRecipient();
        vm.deal(address(receiver), AMOUNT);
        uint256 id = _openTo(address(receiver), RECIPIENT, DEADLINE);
        vm.warp(DEADLINE);
        vm.expectRevert(ShadeZECVault.TransferFailed.selector);
        vault.refundSwap(id);
        _assertStatus(id, ShadeZECVault.SwapStatus.Open);
        _assertEscrow(AMOUNT);
        receiver.acceptPayments();
        vault.refundSwap(id);
        vm.assertEq(address(receiver).balance, AMOUNT);
        _assertEscrow(0);
    }

    function testSha256FixedVector() public {
        // SHA-256 of exactly 32 zero bytes, independently checked with sha256sum.
        bytes32 hashlock = 0x66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925;
        vm.prank(MAKER);
        uint256 id = vault.openSwap{value: AMOUNT}(hashlock, NOTE, AUDIT, DEADLINE, RECIPIENT, address(0));
        vm.assertTrue(vault.verifyPreimage(id, bytes32(0)));
        vault.claimSwap(id, bytes32(0), NULLIFIER);
        vm.assertEq(RECIPIENT.balance, AMOUNT);
        _assertEscrow(0);
    }

    function testMissingSwapAndZeroNullifier() public {
        _assertStatus(0, ShadeZECVault.SwapStatus.None);
        vm.assertFalse(vault.verifyPreimage(0, PREIMAGE));
        vm.expectRevert(ShadeZECVault.SwapNotOpen.selector);
        vault.claimSwap(0, PREIMAGE, NULLIFIER);
        vm.expectRevert(ShadeZECVault.SwapNotOpen.selector);
        vault.refundSwap(0);

        uint256 id = _open();
        vm.assertTrue(vault.verifyPreimage(id, PREIMAGE));
        vm.assertFalse(vault.verifyPreimage(id, WRONG_PREIMAGE));
        vm.expectRevert(ShadeZECVault.InvalidNullifier.selector);
        vault.claimSwap(id, PREIMAGE, 0);
        _assertStatus(id, ShadeZECVault.SwapStatus.Open);
        _assertEscrow(AMOUNT);
    }

    function testFuzzOpenAndClaim(
        bytes32 preimage,
        bytes32 zecNoteCommitment,
        bytes32 nullifier,
        uint96 amount,
        uint32 duration
    ) public {
        bytes32 hashlock = _hash(preimage);
        vm.assume(hashlock != 0 && zecNoteCommitment != 0 && nullifier != 0 && amount != 0 && duration != 0);
        vm.deal(MAKER, amount);
        uint64 deadline = uint64(block.timestamp + uint256(duration));
        vm.prank(MAKER);
        uint256 id = vault.openSwap{value: amount}(hashlock, zecNoteCommitment, AUDIT, deadline, RECIPIENT, address(0));
        _assertEscrow(amount);
        vm.assertEq(vault.getSwap(id).zecNoteCommitment, zecNoteCommitment);
        vm.assertTrue(vault.verifyPreimage(id, preimage));
        vm.warp(deadline - 1);
        vault.claimSwap(id, preimage, nullifier);
        _assertStatus(id, ShadeZECVault.SwapStatus.Claimed);
        vm.assertEq(vault.getSwap(id).claimedNullifier, nullifier);
        vm.assertTrue(vault.usedNullifiers(nullifier));
        vm.assertEq(RECIPIENT.balance, amount);
        _assertEscrow(0);
    }

    function testFuzzOpenAndRefund(bytes32 hashlock, bytes32 zecNoteCommitment, uint96 amount, uint32 duration) public {
        vm.assume(hashlock != 0 && zecNoteCommitment != 0 && amount != 0 && duration != 0);
        vm.deal(MAKER, amount);
        uint64 deadline = uint64(block.timestamp + uint256(duration));
        vm.prank(MAKER);
        uint256 id = vault.openSwap{value: amount}(hashlock, zecNoteCommitment, AUDIT, deadline, RECIPIENT, address(0));
        _assertEscrow(amount);
        vm.warp(deadline);
        vault.refundSwap(id);
        _assertStatus(id, ShadeZECVault.SwapStatus.Refunded);
        vm.assertEq(MAKER.balance, amount);
        _assertEscrow(0);
    }

    function testFuzzInvalidPreimageReverts(bytes32 preimage, bytes32 wrongPreimage, bytes32 nullifier) public {
        bytes32 hashlock = _hash(preimage);
        // The predicate is hash inequality; distinct inputs alone do not imply it.
        vm.assume(hashlock != 0 && _hash(wrongPreimage) != hashlock && nullifier != 0);
        vm.prank(MAKER);
        uint256 id = vault.openSwap{value: AMOUNT}(hashlock, NOTE, AUDIT, DEADLINE, RECIPIENT, address(0));
        vm.expectRevert(ShadeZECVault.InvalidPreimage.selector);
        vault.claimSwap(id, wrongPreimage, nullifier);
        _assertStatus(id, ShadeZECVault.SwapStatus.Open);
        vm.assertFalse(vault.usedNullifiers(nullifier));
        _assertEscrow(AMOUNT);
    }
}

contract ShadeZECVaultSolverTest is TestBase {
    ShadeZECVault private vault;
    address private constant SOLVER = address(0x501);
    address private constant OTHER_SOLVER = address(0x502);
    address private constant MAKER = address(0xA11CE);
    address private constant RECIPIENT = address(0xB0B);
    uint256 private constant BOND = 0.2 ether;
    uint256 private constant AMOUNT = 1 ether;
    uint256 private constant LOCK = AMOUNT / 10;
    uint64 private constant DEADLINE = 2_000;
    bytes32 private constant SECRET = bytes32(uint256(42));
    bytes32 private constant NOTE = bytes32(uint256(7));
    bytes32 private constant AUDIT = bytes32(uint256(8));
    bytes32 private constant NULLIFIER = bytes32(uint256(11));

    event SolverSlashed(uint256 indexed swapId, address indexed solver, uint256 amount);
    event SwapRefunded(uint256 indexed swapId, address indexed maker, uint256 amount);

    function setUp() public {
        vault = new ShadeZECVault();
        vm.warp(DEADLINE - 100);
        vm.deal(MAKER, 10 ether);
        vm.deal(SOLVER, 10 ether);
        vm.deal(OTHER_SOLVER, 10 ether);
    }

    function _register(address solver, uint256 bond) private {
        vm.prank(solver);
        vault.registerSolver{value: bond}(500, "solver metadata");
    }

    function _open(address maker, address recipient, address solver, uint256 amount) private returns (uint256) {
        bytes32 hashlock = sha256(abi.encodePacked(SECRET));
        vm.prank(maker);
        return vault.openSwap{value: amount}(hashlock, NOTE, AUDIT, DEADLINE, recipient, solver);
    }

    function _expectOpenRevert(address maker, address solver, uint256 amount, bytes4 reason) private {
        bytes32 hashlock = sha256(abi.encodePacked(SECRET));
        vm.expectRevert(reason);
        vm.prank(maker);
        vault.openSwap{value: amount}(hashlock, NOTE, AUDIT, DEADLINE, RECIPIENT, solver);
    }

    function _assertTotals(uint256 escrow, uint256 bonds) private view {
        vm.assertEq(vault.totalEscrowedBalance(), escrow);
        vm.assertEq(vault.totalSolverBonds(), bonds);
        vm.assertEq(address(vault).balance, escrow + bonds);
    }

    function testRegistrationAndTopUp() public {
        uint256 minimum = vault.MIN_SOLVER_BOND();
        vm.expectRevert(ShadeZECVault.InvalidFeeBps.selector);
        vm.prank(SOLVER);
        vault.registerSolver{value: minimum}(501, "");
        vm.expectRevert(ShadeZECVault.InsufficientSolverBond.selector);
        _register(SOLVER, minimum - 1);
        vm.expectRevert(ShadeZECVault.SolverNotActive.selector);
        vm.prank(SOLVER);
        vault.topUpSolverBond{value: minimum}();
        _assertTotals(0, 0);

        _register(SOLVER, minimum);
        vm.expectRevert(ShadeZECVault.SolverAlreadyActive.selector);
        _register(SOLVER, minimum);
        vm.expectRevert(ShadeZECVault.InvalidAmount.selector);
        vm.prank(SOLVER);
        vault.topUpSolverBond();
        vm.prank(SOLVER);
        vault.topUpSolverBond{value: BOND}();

        ShadeZECVault.Solver memory s = vault.getSolver(SOLVER);
        vm.assertTrue(s.active);
        vm.assertEq(s.feeBps, vault.MAX_FEE_BPS());
        vm.assertEq(keccak256(bytes(s.metadata)), keccak256("solver metadata"));
        vm.assertEq(s.totalBond, minimum + BOND);
        vm.assertEq(s.lockedBond, 0);
        vm.assertEq(s.completedSwaps, 0);
        vm.assertEq(s.slashedCount, 0);
        _assertTotals(0, minimum + BOND);
    }

    function testWithdrawOnlyFreeBondAndUnlockOnClaim() public {
        _register(SOLVER, BOND);
        uint256 id = _open(MAKER, RECIPIENT, SOLVER, AMOUNT);
        vm.assertEq(vault.getSwap(id).solver, SOLVER);
        vm.assertEq(vault.getSwap(id).bondLock, LOCK);
        vm.assertEq(vault.getSolver(SOLVER).lockedBond, LOCK);
        _assertTotals(AMOUNT, BOND);

        vm.expectRevert(ShadeZECVault.InsufficientFreeBond.selector);
        vm.prank(SOLVER);
        vault.withdrawSolverBond(BOND - LOCK + 1);
        uint256 solverBalance = SOLVER.balance;
        vm.prank(SOLVER);
        vault.withdrawSolverBond(BOND - LOCK);
        vm.assertEq(SOLVER.balance, solverBalance + BOND - LOCK);
        _assertTotals(AMOUNT, LOCK);

        vault.claimSwap(id, SECRET, NULLIFIER);
        ShadeZECVault.Solver memory s = vault.getSolver(SOLVER);
        vm.assertEq(s.totalBond, LOCK);
        vm.assertEq(s.lockedBond, 0);
        vm.assertEq(s.completedSwaps, 1);
        vm.assertEq(s.slashedCount, 0);
        vm.assertEq(RECIPIENT.balance, AMOUNT);
        vm.assertEq(SOLVER.balance, solverBalance + BOND - LOCK);
        _assertTotals(0, LOCK);
        vm.prank(SOLVER);
        vault.withdrawSolverBond(LOCK);
        _assertTotals(0, 0);
    }

    function testSlashingPaysMakerAndPreservesOtherLocks() public {
        _register(SOLVER, BOND);
        _register(OTHER_SOLVER, BOND);
        uint256 id = _open(MAKER, RECIPIENT, SOLVER, AMOUNT);
        _open(MAKER, RECIPIENT, SOLVER, AMOUNT);
        _open(MAKER, RECIPIENT, OTHER_SOLVER, AMOUNT);
        _assertTotals(3 * AMOUNT, 2 * BOND);
        uint256 makerBalance = MAKER.balance;
        vm.warp(DEADLINE);
        vm.expectEmit(true, true, false, true, address(vault));
        emit SolverSlashed(id, SOLVER, LOCK);
        vm.expectEmit(true, true, false, true, address(vault));
        emit SwapRefunded(id, MAKER, AMOUNT + LOCK);
        vault.refundSwap(id);

        ShadeZECVault.Solver memory s = vault.getSolver(SOLVER);
        vm.assertEq(s.totalBond, BOND - LOCK);
        vm.assertEq(s.lockedBond, LOCK);
        vm.assertEq(s.completedSwaps, 0);
        vm.assertEq(s.slashedCount, 1);
        vm.assertEq(vault.getSolver(OTHER_SOLVER).totalBond, BOND);
        vm.assertEq(vault.getSolver(OTHER_SOLVER).lockedBond, LOCK);
        vm.assertEq(MAKER.balance, makerBalance + AMOUNT + LOCK);
        vm.assertEq(RECIPIENT.balance, 0);
        _assertTotals(2 * AMOUNT, 2 * BOND - LOCK);
        vm.expectRevert(ShadeZECVault.SwapNotOpen.selector);
        vault.refundSwap(id);
    }

    function testSolverEligibilityAndInsufficientFreeBond() public {
        _expectOpenRevert(MAKER, SOLVER, AMOUNT, ShadeZECVault.SolverNotActive.selector);
        _register(SOLVER, BOND);
        _expectOpenRevert(SOLVER, SOLVER, AMOUNT, ShadeZECVault.InvalidSolver.selector);
        _open(MAKER, RECIPIENT, SOLVER, 2 * AMOUNT);
        _expectOpenRevert(MAKER, SOLVER, 1, ShadeZECVault.InsufficientFreeBond.selector);
        vm.assertEq(vault.nextSwapId(), 1);
        vm.assertEq(vault.getSolver(SOLVER).lockedBond, BOND);
        _assertTotals(2 * AMOUNT, BOND);
    }

    function testMinimumLockAndDeactivationLifecycle() public {
        _register(SOLVER, BOND);
        uint256 id = _open(MAKER, RECIPIENT, SOLVER, 9);
        vm.assertEq(vault.getSwap(id).bondLock, 1);
        vm.prank(SOLVER);
        vault.deactivateSolver();
        vm.assertFalse(vault.getSolver(SOLVER).active);
        _expectOpenRevert(MAKER, SOLVER, 1, ShadeZECVault.SolverNotActive.selector);
        vm.prank(SOLVER);
        vault.withdrawSolverBond(BOND - 1);
        vault.claimSwap(id, SECRET, NULLIFIER);
        vm.assertEq(vault.getSolver(SOLVER).lockedBond, 0);
        uint256 minimum = vault.MIN_SOLVER_BOND();
        _register(SOLVER, minimum - 1);
        vm.assertTrue(vault.getSolver(SOLVER).active);
        vm.assertEq(vault.getSolver(SOLVER).completedSwaps, 1);
        _assertTotals(0, minimum);
    }

    function testAuditCommitmentComparison() public {
        vm.assertFalse(vault.verifyAuditReceipt(0, 0));
        vm.assertFalse(vault.verifyAuditReceipt(0, AUDIT));
        uint256 id = _open(MAKER, RECIPIENT, address(0), AMOUNT);
        vm.assertTrue(vault.verifyAuditReceipt(id, AUDIT));
        vm.assertFalse(vault.verifyAuditReceipt(id, NOTE));
        vm.assertFalse(vault.verifyAuditReceipt(id, 0));
        vault.claimSwap(id, SECRET, NULLIFIER);
        vm.assertTrue(vault.verifyAuditReceipt(id, AUDIT));
        bytes32 hashlock = sha256(abi.encodePacked(SECRET));
        vm.prank(MAKER);
        uint256 zeroAuditId = vault.openSwap{value: AMOUNT}(hashlock, NOTE, 0, DEADLINE, RECIPIENT, address(0));
        vm.assertTrue(vault.verifyAuditReceipt(zeroAuditId, 0));
    }

    function testBondedClaimTransferFailureRollsBack() public {
        ToggleRecipient receiver = new ToggleRecipient();
        _register(SOLVER, BOND);
        uint256 id = _open(MAKER, address(receiver), SOLVER, AMOUNT);
        vm.expectRevert(ShadeZECVault.TransferFailed.selector);
        vault.claimSwap(id, SECRET, NULLIFIER);
        vm.assertEq(uint256(vault.getSwap(id).status), uint256(ShadeZECVault.SwapStatus.Open));
        vm.assertFalse(vault.usedNullifiers(NULLIFIER));
        vm.assertEq(vault.getSwap(id).claimedNullifier, bytes32(0));
        vm.assertEq(vault.getSolver(SOLVER).lockedBond, LOCK);
        vm.assertEq(vault.getSolver(SOLVER).completedSwaps, 0);
        _assertTotals(AMOUNT, BOND);
        receiver.acceptPayments();
        vault.claimSwap(id, SECRET, NULLIFIER);
        _assertTotals(0, BOND);
    }

    function testBondedRefundTransferFailureRollsBack() public {
        ToggleRecipient maker = new ToggleRecipient();
        vm.deal(address(maker), AMOUNT);
        _register(SOLVER, BOND);
        uint256 id = _open(address(maker), RECIPIENT, SOLVER, AMOUNT);
        vm.warp(DEADLINE);
        vm.expectRevert(ShadeZECVault.TransferFailed.selector);
        vault.refundSwap(id);
        vm.assertEq(uint256(vault.getSwap(id).status), uint256(ShadeZECVault.SwapStatus.Open));
        vm.assertEq(vault.getSolver(SOLVER).lockedBond, LOCK);
        vm.assertEq(vault.getSolver(SOLVER).totalBond, BOND);
        vm.assertEq(vault.getSolver(SOLVER).slashedCount, 0);
        _assertTotals(AMOUNT, BOND);
        maker.acceptPayments();
        vault.refundSwap(id);
        vm.assertEq(address(maker).balance, AMOUNT + LOCK);
        _assertTotals(0, BOND - LOCK);
    }

    function testWithdrawTransferFailureRollsBack() public {
        ToggleRecipient solver = new ToggleRecipient();
        vm.deal(address(solver), BOND);
        _register(address(solver), BOND);
        vm.expectRevert(ShadeZECVault.TransferFailed.selector);
        vm.prank(address(solver));
        vault.withdrawSolverBond(BOND);
        vm.assertEq(vault.getSolver(address(solver)).totalBond, BOND);
        _assertTotals(0, BOND);
        solver.acceptPayments();
        vm.prank(address(solver));
        vault.withdrawSolverBond(BOND);
        vm.assertEq(address(solver).balance, BOND);
        _assertTotals(0, 0);
    }

    function testWithdrawGuardRemainsActiveDuringPayment() public {
        ReentrantRecipient receiver = new ReentrantRecipient(vault);
        vm.deal(address(receiver), BOND);
        _register(address(receiver), BOND);
        receiver.arm(abi.encodeCall(vault.withdrawSolverBond, (0)));
        vm.prank(address(receiver));
        vault.withdrawSolverBond(BOND);
        vm.assertEq(receiver.callbacks(), 1);
        vm.assertFalse(receiver.nestedSucceeded());
        vm.assertEq(bytes32(receiver.nestedError()), bytes32(ShadeZECVault.ReentrantCall.selector));
        _assertTotals(0, 0);
    }

    function testFuzzMultiSwapAccounting(uint64[8] calldata amounts, uint8 assignments, uint8 claims, uint64 surplus)
        public
    {
        _register(SOLVER, 1 ether);
        _register(OTHER_SOLVER, 1 ether);
        vm.prank(SOLVER);
        vault.topUpSolverBond{value: 1 ether}();
        // Simulate unsolicited balance, which does not create a liability.
        vm.deal(address(vault), 3 ether + uint256(surplus));
        uint256 expectedBonds = 3 ether;
        for (uint256 i; i < amounts.length; ++i) {
            address solver = i % 3 == 0 ? address(0) : (assignments & (1 << i) == 0 ? SOLVER : OTHER_SOLVER);
            uint256 amount = uint256(amounts[i]) % AMOUNT + 1;
            uint256 lock = solver == address(0) ? 0 : (amount < 10 ? 1 : amount / 10);
            uint256 id = _open(MAKER, RECIPIENT, solver, amount);
            vm.assertEq(vault.getSwap(id).bondLock, lock);
            _assertAccounting(expectedBonds, surplus);
        }
        vm.prank(SOLVER);
        vault.withdrawSolverBond(1 ether);
        expectedBonds -= 1 ether;
        _assertAccounting(expectedBonds, surplus);

        for (uint256 i; i < amounts.length; ++i) {
            if (claims & (1 << i) == 0) continue;
            vault.claimSwap(i, SECRET, bytes32(i + 1));
            _assertAccounting(expectedBonds, surplus);
        }
        vm.warp(DEADLINE);
        for (uint256 i = amounts.length; i != 0;) {
            --i;
            if (claims & (1 << i) != 0) continue;
            expectedBonds -= vault.getSwap(i).bondLock;
            vault.refundSwap(i);
            _assertAccounting(expectedBonds, surplus);
        }
        vm.assertEq(vault.totalEscrowedBalance(), 0);
    }

    function _assertAccounting(uint256 expectedBonds, uint256 surplus) private view {
        uint256 escrow;
        uint256 locked;
        uint256 otherLocked;
        for (uint256 i; i < vault.nextSwapId(); ++i) {
            ShadeZECVault.Swap memory s = vault.getSwap(i);
            if (s.status != ShadeZECVault.SwapStatus.Open) continue;
            escrow += s.amount;
            if (s.solver == SOLVER) locked += s.bondLock;
            if (s.solver == OTHER_SOLVER) otherLocked += s.bondLock;
        }
        ShadeZECVault.Solver memory solver = vault.getSolver(SOLVER);
        ShadeZECVault.Solver memory other = vault.getSolver(OTHER_SOLVER);
        vm.assertEq(solver.lockedBond, locked);
        vm.assertEq(other.lockedBond, otherLocked);
        vm.assertTrue(locked <= solver.totalBond && otherLocked <= other.totalBond);
        vm.assertEq(solver.totalBond + other.totalBond, expectedBonds);
        vm.assertEq(vault.totalSolverBonds(), expectedBonds);
        vm.assertEq(vault.totalEscrowedBalance(), escrow);
        vm.assertTrue(address(vault).balance >= escrow + expectedBonds);
        vm.assertEq(address(vault).balance, escrow + expectedBonds + surplus);
    }
}
