// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice Native BNB leg of a cross-chain SHA-256 HTLC with optional solver collateral.
/// @dev Does not verify Zcash settlement, authorize solver assignments, or authenticate
/// the caller-supplied nullifier. Commitments and addresses on BSC are public.
contract ShadeZECVault {
    uint256 public constant MIN_SOLVER_BOND = 0.001 ether;
    uint16 public constant MAX_FEE_BPS = 500; // 5%

    enum SwapStatus {
        None,
        Open,
        Claimed,
        Refunded
    }

    struct Solver {
        bool active;
        uint16 feeBps;
        uint256 totalBond;
        uint256 lockedBond;
        uint256 completedSwaps;
        uint256 slashedCount;
        string metadata;
    }

    struct Swap {
        address maker;
        address stealthRecipient;
        address solver;
        uint256 amount;
        uint256 bondLock;
        bytes32 hashlock;
        bytes32 zecNoteCommitment;
        bytes32 auditCommitment;
        uint64 timelock;
        SwapStatus status;
        bytes32 claimedNullifier;
    }

    error InvalidAmount();
    error InvalidHashlock();
    error InvalidNoteCommitment();
    error InvalidStealthRecipient();
    error InvalidTimelock();
    error InvalidSolver();
    error SolverAlreadyActive();
    error SolverNotActive();
    error InvalidFeeBps();
    error InsufficientSolverBond();
    error InsufficientFreeBond();
    error SwapNotOpen();
    error ClaimExpired();
    error RefundTooEarly();
    error InvalidNullifier();
    error NullifierAlreadyUsed();
    error InvalidPreimage();
    error TransferFailed();
    error ReentrantCall();

    event SolverRegistered(address indexed solver, uint16 feeBps, uint256 deposit, string metadata);
    event SolverBondToppedUp(address indexed solver, uint256 amount);
    event SolverBondWithdrawn(address indexed solver, uint256 amount);
    event SolverDeactivated(address indexed solver);
    event SolverSlashed(uint256 indexed swapId, address indexed solver, uint256 amount);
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
    /// @param amount Total payout, including any slashed solver collateral.
    event SwapRefunded(uint256 indexed swapId, address indexed maker, uint256 amount);

    uint256 public nextSwapId;
    /// @notice Principal owed to open swaps, excluding solver collateral.
    uint256 public totalEscrowedBalance;
    /// @notice All deposited solver collateral, including both free and locked bond.
    uint256 public totalSolverBonds;
    mapping(bytes32 => bool) public usedNullifiers;
    mapping(uint256 => Swap) private swaps;
    mapping(address => Solver) private solvers;
    bool private entered;

    modifier nonReentrant() {
        if (entered) revert ReentrantCall();
        entered = true;
        _;
        entered = false;
    }

    /// @notice Activates a solver whose resulting total bond meets the registration minimum.
    /// @dev Reactivation preserves existing locks and statistics. The advertised fee is not charged by the vault.
    function registerSolver(uint16 feeBps, string calldata metadata) external payable {
        Solver storage solver = solvers[msg.sender];
        if (solver.active) revert SolverAlreadyActive();
        if (feeBps > MAX_FEE_BPS) revert InvalidFeeBps();
        uint256 newBond = solver.totalBond + msg.value;
        if (newBond < MIN_SOLVER_BOND) revert InsufficientSolverBond();

        solver.active = true;
        solver.feeBps = feeBps;
        solver.metadata = metadata;
        solver.totalBond = newBond;
        totalSolverBonds += msg.value;
        emit SolverRegistered(msg.sender, feeBps, msg.value, metadata);
    }

    /// @notice Adds collateral to an active solver without changing its advertised terms.
    function topUpSolverBond() external payable {
        Solver storage solver = solvers[msg.sender];
        if (!solver.active) revert SolverNotActive();
        if (msg.value == 0) revert InvalidAmount();

        solver.totalBond += msg.value;
        totalSolverBonds += msg.value;
        emit SolverBondToppedUp(msg.sender, msg.value);
    }

    /// @notice Withdraws only free collateral, whether the solver is active or not.
    function withdrawSolverBond(uint256 amount) external nonReentrant {
        Solver storage solver = solvers[msg.sender];
        if (amount == 0) revert InvalidAmount();
        if (amount > solver.totalBond - solver.lockedBond) revert InsufficientFreeBond();

        solver.totalBond -= amount;
        totalSolverBonds -= amount;
        _pay(msg.sender, amount);
        emit SolverBondWithdrawn(msg.sender, amount);
    }

    /// @notice Stops new assignments without changing locks on existing swaps.
    function deactivateSolver() external {
        Solver storage solver = solvers[msg.sender];
        if (!solver.active) revert SolverNotActive();
        solver.active = false;
        emit SolverDeactivated(msg.sender);
    }

    function getSolver(address solver) external view returns (Solver memory) {
        return solvers[solver];
    }

    /// @notice Opens a P2P swap if solver is zero, otherwise locks 10% of principal (at least 1 wei).
    /// @dev An active solver can be assigned by any other maker; no per-swap consent is checked.
    function openSwap(
        bytes32 hashlock,
        bytes32 zecNoteCommitment,
        bytes32 auditCommitment,
        uint64 timelock,
        address stealthRecipient,
        address solver
    ) external payable returns (uint256 swapId) {
        if (msg.value == 0) revert InvalidAmount();
        if (hashlock == bytes32(0)) revert InvalidHashlock();
        if (zecNoteCommitment == bytes32(0)) revert InvalidNoteCommitment();
        if (stealthRecipient == address(0) || stealthRecipient == msg.sender) revert InvalidStealthRecipient();
        if (timelock <= block.timestamp) revert InvalidTimelock();

        uint256 bondLock;
        if (solver != address(0)) {
            if (solver == msg.sender) revert InvalidSolver();
            Solver storage entry = solvers[solver];
            if (!entry.active) revert SolverNotActive();
            bondLock = msg.value / 10;
            if (bondLock == 0) bondLock = 1;
            if (entry.totalBond - entry.lockedBond < bondLock) revert InsufficientFreeBond();
            entry.lockedBond += bondLock;
        }

        swapId = nextSwapId++;
        swaps[swapId] = Swap({
            maker: msg.sender,
            stealthRecipient: stealthRecipient,
            solver: solver,
            amount: msg.value,
            bondLock: bondLock,
            hashlock: hashlock,
            zecNoteCommitment: zecNoteCommitment,
            auditCommitment: auditCommitment,
            timelock: timelock,
            status: SwapStatus.Open,
            claimedNullifier: bytes32(0)
        });
        totalEscrowedBalance += msg.value;

        emit SwapOpened(
            swapId,
            msg.sender,
            stealthRecipient,
            solver,
            msg.value,
            bondLock,
            hashlock,
            zecNoteCommitment,
            auditCommitment,
            timelock
        );
    }

    /// @notice Anyone may relay the preimage; only the stored stealth recipient is paid.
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
        // Keep the original lock in the terminal swap as a historical record.
        if (swap.bondLock != 0) {
            Solver storage solver = solvers[swap.solver];
            solver.lockedBond -= swap.bondLock;
            ++solver.completedSwaps;
        }

        _pay(swap.stealthRecipient, swap.amount);
        emit SwapClaimed(swapId, swap.stealthRecipient, preimage, nullifier, swap.amount);
    }

    /// @notice Anyone may trigger an expired swap's refund of principal and any slashed bond to its maker.
    function refundSwap(uint256 swapId) external nonReentrant {
        Swap storage swap = swaps[swapId];
        if (swap.status != SwapStatus.Open) revert SwapNotOpen();
        if (block.timestamp < swap.timelock) revert RefundTooEarly();

        swap.status = SwapStatus.Refunded;
        totalEscrowedBalance -= swap.amount;
        uint256 bondLock = swap.bondLock;
        if (bondLock != 0) {
            Solver storage solver = solvers[swap.solver];
            solver.totalBond -= bondLock;
            solver.lockedBond -= bondLock;
            totalSolverBonds -= bondLock;
            ++solver.slashedCount;
            emit SolverSlashed(swapId, swap.solver, bondLock);
        }

        uint256 payout = swap.amount + bondLock;
        _pay(swap.maker, payout);
        emit SwapRefunded(swapId, swap.maker, payout);
    }

    function getSwap(uint256 swapId) external view returns (Swap memory) {
        return swaps[swapId];
    }

    /// @notice Checks the hash only, regardless of the swap's status or deadline.
    function verifyPreimage(uint256 swapId, bytes32 preimage) external view returns (bool) {
        Swap storage swap = swaps[swapId];
        return swap.status != SwapStatus.None && sha256(abi.encodePacked(preimage)) == swap.hashlock;
    }

    /// @notice Compares the stored audit commitment; does not authenticate an audit receipt.
    function verifyAuditReceipt(uint256 swapId, bytes32 expectedAuditCommitment) external view returns (bool) {
        Swap storage swap = swaps[swapId];
        return swap.status != SwapStatus.None && swap.auditCommitment == expectedAuditCommitment;
    }

    function _pay(address recipient, uint256 amount) private {
        (bool success,) = recipient.call{value: amount}("");
        if (!success) revert TransferFailed();
    }
}
