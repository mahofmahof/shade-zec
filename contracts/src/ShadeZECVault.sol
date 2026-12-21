// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice Native BNB escrow for a cross-chain SHA-256 HTLC.
/// @dev Only the note commitment represents Zcash note data here. A NoirWallet
/// adapter can handle shielded memos and proofs off-chain; this vault does not
/// verify a Zcash proof or bind a caller-supplied nullifier to the commitment.
contract ShadeZECVault {
    enum SwapStatus {
        None,
        Open,
        Claimed,
        Refunded
    }

    struct Swap {
        address maker;
        address counterparty;
        uint256 amount;
        bytes32 hashlock;
        bytes32 zecNoteCommitment;
        uint64 timelock;
        SwapStatus status;
        bytes32 claimedNullifier;
    }

    error InvalidAmount();
    error InvalidHashlock();
    error InvalidNoteCommitment();
    error InvalidCounterparty();
    error InvalidTimelock();
    error SwapNotOpen();
    error ClaimExpired();
    error RefundTooEarly();
    error InvalidNullifier();
    error NullifierAlreadyUsed();
    error InvalidPreimage();
    error TransferFailed();
    error ReentrantCall();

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

    uint256 public nextSwapId;
    /// @notice Amount owed to open swaps, not necessarily the raw contract balance.
    uint256 public totalEscrowedBalance;
    mapping(bytes32 => bool) public usedNullifiers;
    mapping(uint256 => Swap) private swaps;
    bool private entered;

    modifier nonReentrant() {
        if (entered) revert ReentrantCall();
        entered = true;
        _;
        entered = false;
    }

    function openSwap(bytes32 hashlock, bytes32 zecNoteCommitment, uint64 timelock, address counterparty)
        external
        payable
        returns (uint256 swapId)
    {
        if (msg.value == 0) revert InvalidAmount();
        if (hashlock == bytes32(0)) revert InvalidHashlock();
        if (zecNoteCommitment == bytes32(0)) revert InvalidNoteCommitment();
        if (counterparty == address(0) || counterparty == msg.sender) revert InvalidCounterparty();
        if (timelock <= block.timestamp) revert InvalidTimelock();

        swapId = nextSwapId++;
        swaps[swapId] = Swap({
            maker: msg.sender,
            counterparty: counterparty,
            amount: msg.value,
            hashlock: hashlock,
            zecNoteCommitment: zecNoteCommitment,
            timelock: timelock,
            status: SwapStatus.Open,
            claimedNullifier: bytes32(0)
        });
        totalEscrowedBalance += msg.value;

        emit SwapOpened(swapId, msg.sender, counterparty, msg.value, hashlock, zecNoteCommitment, timelock);
    }

    /// @notice Anyone may relay the preimage; only the stored counterparty is paid.
    /// @dev The preimage and the opaque replay identifier become public on BSC.
    function claimSwap(uint256 swapId, bytes32 preimage, bytes32 nullifier) external nonReentrant {
        Swap storage swap = swaps[swapId];
        if (swap.status != SwapStatus.Open) revert SwapNotOpen();
        if (block.timestamp >= swap.timelock) revert ClaimExpired();
        if (nullifier == bytes32(0)) revert InvalidNullifier();
        if (usedNullifiers[nullifier]) revert NullifierAlreadyUsed();
        if (sha256(abi.encodePacked(preimage)) != swap.hashlock) revert InvalidPreimage();

        swap.status = SwapStatus.Claimed;
        swap.claimedNullifier = nullifier;
        usedNullifiers[nullifier] = true;
        totalEscrowedBalance -= swap.amount;

        (bool success,) = swap.counterparty.call{value: swap.amount}("");
        if (!success) revert TransferFailed();
        emit SwapClaimed(swapId, swap.counterparty, preimage, nullifier, swap.amount);
    }

    /// @notice Anyone may trigger an expired swap's refund to its maker.
    function refundSwap(uint256 swapId) external nonReentrant {
        Swap storage swap = swaps[swapId];
        if (swap.status != SwapStatus.Open) revert SwapNotOpen();
        if (block.timestamp < swap.timelock) revert RefundTooEarly();

        swap.status = SwapStatus.Refunded;
        totalEscrowedBalance -= swap.amount;

        (bool success,) = swap.maker.call{value: swap.amount}("");
        if (!success) revert TransferFailed();
        emit SwapRefunded(swapId, swap.maker, swap.amount);
    }

    function getSwap(uint256 swapId) external view returns (Swap memory) {
        return swaps[swapId];
    }

    /// @notice Checks the hash only, regardless of the swap's status or deadline.
    function verifyPreimage(uint256 swapId, bytes32 preimage) external view returns (bool) {
        Swap storage swap = swaps[swapId];
        return swap.status != SwapStatus.None && sha256(abi.encodePacked(preimage)) == swap.hashlock;
    }
}
