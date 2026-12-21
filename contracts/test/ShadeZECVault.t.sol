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
    address private constant TAKER = address(0xB0B);
    address private constant RELAYER = address(0xCAFE);
    uint256 private constant AMOUNT = 1 ether;
    uint64 private constant DEADLINE = 2_000;
    bytes32 private constant PREIMAGE = bytes32(uint256(42));
    bytes32 private constant WRONG_PREIMAGE = bytes32(uint256(43));
    bytes32 private constant NOTE = bytes32(uint256(7));
    bytes32 private constant NULLIFIER = bytes32(uint256(11));
    bytes32 private constant OTHER_NULLIFIER = bytes32(uint256(12));

    event SwapOpened(
        uint256 indexed swapId,
        address indexed maker,
        address indexed counterparty,
        uint256 amount,
        bytes32 hashlock,
        bytes32 zecNoteCommitment,
        uint64 timelock
    );
    event SwapClaimed(
        uint256 indexed swapId, address indexed counterparty, bytes32 preimage, bytes32 nullifier, uint256 amount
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
        return _openTo(MAKER, TAKER, DEADLINE);
    }

    function _openTo(address maker, address taker, uint64 deadline) private returns (uint256) {
        bytes32 hashlock = _hash(PREIMAGE);
        vm.prank(maker);
        return vault.openSwap{value: AMOUNT}(hashlock, NOTE, deadline, taker);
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
        emit SwapOpened(0, MAKER, TAKER, AMOUNT, _hash(PREIMAGE), NOTE, DEADLINE);
        uint256 id = _open();
        ShadeZECVault.Swap memory swap = vault.getSwap(id);
        vm.assertEq(id, 0);
        vm.assertEq(swap.maker, MAKER);
        vm.assertEq(swap.counterparty, TAKER);
        vm.assertEq(swap.amount, AMOUNT);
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
        emit SwapClaimed(id, TAKER, PREIMAGE, NULLIFIER, AMOUNT);
        vm.prank(RELAYER);
        vault.claimSwap(id, PREIMAGE, NULLIFIER);
        vm.assertEq(TAKER.balance, AMOUNT);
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
        vm.assertEq(TAKER.balance, 0);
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
        vm.assertEq(TAKER.balance, 2 * AMOUNT);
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
        vault.openSwap{value: amount}(hashlock, note, deadline, taker);
    }

    function testRevertInvalidOpenParams() public {
        bytes32 hashlock = _hash(PREIMAGE);
        _invalidOpen(0, hashlock, NOTE, DEADLINE, TAKER, ShadeZECVault.InvalidAmount.selector);
        _invalidOpen(AMOUNT, 0, NOTE, DEADLINE, TAKER, ShadeZECVault.InvalidHashlock.selector);
        _invalidOpen(AMOUNT, hashlock, 0, DEADLINE, TAKER, ShadeZECVault.InvalidNoteCommitment.selector);
        _invalidOpen(AMOUNT, hashlock, NOTE, DEADLINE, address(0), ShadeZECVault.InvalidCounterparty.selector);
        _invalidOpen(AMOUNT, hashlock, NOTE, DEADLINE, MAKER, ShadeZECVault.InvalidCounterparty.selector);
        _invalidOpen(AMOUNT, hashlock, NOTE, 999, TAKER, ShadeZECVault.InvalidTimelock.selector);
        _invalidOpen(AMOUNT, hashlock, NOTE, 1_000, TAKER, ShadeZECVault.InvalidTimelock.selector);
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
        uint256 refundId = _openTo(address(receiver), TAKER, DEADLINE - 1);
        uint256 claimId = _openTo(MAKER, address(receiver), DEADLINE);
        uint256 stillOpen = _openTo(MAKER, TAKER, DEADLINE + 1);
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
        uint256 id = _openTo(address(receiver), TAKER, DEADLINE);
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
        uint256 id = vault.openSwap{value: AMOUNT}(hashlock, NOTE, DEADLINE, TAKER);
        vm.assertTrue(vault.verifyPreimage(id, bytes32(0)));
        vault.claimSwap(id, bytes32(0), NULLIFIER);
        vm.assertEq(TAKER.balance, AMOUNT);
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
        uint256 id = vault.openSwap{value: amount}(hashlock, zecNoteCommitment, deadline, TAKER);
        _assertEscrow(amount);
        vm.assertEq(vault.getSwap(id).zecNoteCommitment, zecNoteCommitment);
        vm.assertTrue(vault.verifyPreimage(id, preimage));
        vm.warp(deadline - 1);
        vault.claimSwap(id, preimage, nullifier);
        _assertStatus(id, ShadeZECVault.SwapStatus.Claimed);
        vm.assertEq(vault.getSwap(id).claimedNullifier, nullifier);
        vm.assertTrue(vault.usedNullifiers(nullifier));
        vm.assertEq(TAKER.balance, amount);
        _assertEscrow(0);
    }

    function testFuzzOpenAndRefund(bytes32 hashlock, bytes32 zecNoteCommitment, uint96 amount, uint32 duration) public {
        vm.assume(hashlock != 0 && zecNoteCommitment != 0 && amount != 0 && duration != 0);
        vm.deal(MAKER, amount);
        uint64 deadline = uint64(block.timestamp + uint256(duration));
        vm.prank(MAKER);
        uint256 id = vault.openSwap{value: amount}(hashlock, zecNoteCommitment, deadline, TAKER);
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
        uint256 id = vault.openSwap{value: AMOUNT}(hashlock, NOTE, DEADLINE, TAKER);
        vm.expectRevert(ShadeZECVault.InvalidPreimage.selector);
        vault.claimSwap(id, wrongPreimage, nullifier);
        _assertStatus(id, ShadeZECVault.SwapStatus.Open);
        vm.assertFalse(vault.usedNullifiers(nullifier));
        _assertEscrow(AMOUNT);
    }
}
