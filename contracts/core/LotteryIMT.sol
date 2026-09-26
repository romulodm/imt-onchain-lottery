// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import {VRFConsumerBaseV2Plus} from "@chainlink/contracts/src/v0.8/vrf/dev/VRFConsumerBaseV2Plus.sol";
import {VRFV2PlusClient} from "@chainlink/contracts/src/v0.8/vrf/dev/libraries/VRFV2PlusClient.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IncrementalMerkleTree} from "./IncrementalMerkleTree.sol";

/// @title  LotteryIMT (reference lottery built on the on-chain IMT)
/// @notice Decentralized lottery with Chainlink VRF and an on-chain
///         Incremental Merkle Tree as the participant registry.
///
/// @dev WHY THERE IS NO CHALLENGE WINDOW
/// ────────────────────────────────────
/// The contract derives the root from its own recorded insertions. A
/// manipulated registry (substituted address, invented sale, omitted sale)
/// simply does not produce the derived root, so it is rejected at the moment
/// it is used, not detected afterwards by a watcher.
///
/// @dev WHY commitMerkleRoot IS NO LONGER LOAD-BEARING
/// ───────────────────────────────────────────────────
/// Once the contract maintains the tree, publishing the root adds nothing to
/// security: `claimPrize` verifies inclusion against the DERIVED root, and the
/// registry is already frozen by the Open -> Closed transition. The function is
/// kept as an optional, permissionless publication step for off-chain indexers,
/// and `claimPrize` no longer depends on it. This removes a whole transaction
/// and a liveness failure mode from the critical path.
///
/// @dev LIVENESS (ADR-0002)
/// ────────────────────────
/// In a round with a deadline, nothing that only the operator can do is
/// allowed to strand funds:
///   - closeLottery becomes permissionless once the deadline has passed
///     (a round deployed with deadline == 0 can only be closed by the operator);
///   - a stalled oracle can be retried by anyone after ORACLE_TIMEOUT;
///   - once MAX_VRF_ATTEMPTS requests (the first one plus two retries) go
///     unanswered, the round moves to Refunding, where every purchase is
///     refunded once against an inclusion proof;
///   - Completed and Refunding are disjoint and terminal, so no participant
///     can ever take both a prize and a refund;
///   - a payee that rejects ETH is credited instead of reverting, so one
///     hostile recipient cannot lock the round's funds forever.
contract LotteryIMT is
    IncrementalMerkleTree,
    VRFConsumerBaseV2Plus,
    ReentrancyGuard
{
    // =========================================================================
    // Ownership & fees
    // =========================================================================

    uint256 private immutable _ownerFeePercent;
    address private _lotteryOwner;

    modifier onlyLotteryOwner() {
        require(msg.sender == _lotteryOwner, "Not lottery owner");
        _;
    }

    function lotteryOwner() public view returns (address) {
        return _lotteryOwner;
    }

    function transferLotteryOwnership(
        address newOwner
    ) external onlyLotteryOwner {
        require(newOwner != address(0), "Cannot transfer to zero");
        _lotteryOwner = newOwner;
    }

    // =========================================================================
    // Chainlink VRF state
    // =========================================================================

    bytes32 private immutable keyHash;
    uint256 private immutable subscriptionId;
    uint16 private constant requestConfirmations = 3;
    uint32 public callbackGasLimit = 200_000;
    uint32 private constant numWords = 1;

    uint256 public randomRequestId;
    uint256 public randomResult;
    uint256 public winnerIndex;

    /// @notice Window after which a silent oracle may be retried by anyone.
    uint256 public constant ORACLE_TIMEOUT = 3 hours;
    /// @notice Randomness requests allowed before the round falls back to refunds.
    uint256 public constant MAX_VRF_ATTEMPTS = 3;

    /// @dev Packed into a single slot: the liveness bookkeeping introduced by
    ///      ADR-0002 must not cost two cold SSTOREs on every randomness request.
    uint64 public vrfRequestedAt;
    uint64 public vrfAttempts;

    // =========================================================================
    // Lottery state
    // =========================================================================

    uint256 public immutable ticketPrice;
    uint256 public totalTicketsSold;

    bytes32 public merkleRoot;
    bool public merkleCommitted;
    address public winner;

    uint256 public immutable maxTickets;
    uint256 public immutable deadline;
    uint256 public drawTimestamp;

    /// @dev Completed and Refunding are disjoint terminal states.
    enum LotteryState {
        Open,
        Closed,
        Completed,
        Refunding
    }
    LotteryState public state;

    /// @dev Leaves already refunded, keyed by IMT position. Sound because
    ///      `_imtVerify` rejects any `leafIndex >= imtLeafCount`.
    mapping(uint256 => bool) public refunded;

    /// @dev Payments that could not be delivered inline.
    mapping(address => uint256) public pendingWithdrawals;

    modifier inState(LotteryState _state) {
        require(state == _state, "Invalid state");
        _;
    }

    // =========================================================================
    // Events
    // =========================================================================

    event TicketsPurchased(
        address indexed buyer,
        uint256 startIndex,
        uint256 ticketCount,
        uint256 totalTicketsAfter
    );
    event MerkleRootCommitted(bytes32 merkleRoot);
    event RandomRequested(uint256 requestId, uint256 attempt);
    event RandomFulfilled(uint256 randomWord, uint256 winnerIndex);
    event WinnerClaimed(address indexed winner, uint256 amount);
    event LotteryClosed();
    event LotteryFinalized();
    event RefundsEnabled(uint256 attempts);
    event Refunded(address indexed buyer, uint256 leafIndex, uint256 amount);
    event PaymentDeferred(address indexed payee, uint256 amount);
    event Withdrawn(address indexed payee, uint256 amount);

    // =========================================================================
    // Constructor
    // =========================================================================

    constructor(
        uint256 ownerFeePercent_,
        uint256 _ticketPrice,
        uint256 _deadline,
        uint256 _maxTickets,
        address vrfCoordinator,
        bytes32 _keyHash,
        uint256 _subscriptionId,
        address owner_
    )
        IncrementalMerkleTree(IMT_MAX_DEPTH, 1)
        VRFConsumerBaseV2Plus(vrfCoordinator)
    {
        require(owner_ != address(0), "Owner cannot be zero");
        require(ownerFeePercent_ <= 100, "Fee percent too high");
        require(_ticketPrice > 0, "Ticket price must be positive");

        _lotteryOwner = owner_;
        _ownerFeePercent = ownerFeePercent_;
        ticketPrice = _ticketPrice;
        maxTickets = _maxTickets;
        deadline = _deadline;
        keyHash = _keyHash;
        subscriptionId = _subscriptionId;
        state = LotteryState.Open;
    }

    // =========================================================================
    // Configuration
    // =========================================================================

    function setCallbackGasLimit(uint32 limit) external onlyLotteryOwner {
        require(limit >= 100_000, "Gas limit too low");
        callbackGasLimit = limit;
    }

    // =========================================================================
    // Purchase
    // =========================================================================

    /// @notice Buy `count` tickets. One IMT leaf per purchase, so the gas cost
    ///         is independent of `count`.
    function buyTickets(
        uint256 count
    ) external payable nonReentrant inState(LotteryState.Open) {
        require(count > 0, "Zero tickets");
        require(msg.value == count * ticketPrice, "Wrong ETH sent");

        if (deadline > 0)
            require(block.timestamp <= deadline, "Lottery time is over");

        if (maxTickets > 0)
            require(
                totalTicketsSold + count <= maxTickets,
                "Max tickets reached"
            );

        uint256 startIndex = totalTicketsSold;
        uint256 endIndex = startIndex + count - 1;
        totalTicketsSold += count;

        // The core emits IMTLeafInserted; that event is the audit trail.
        _imtInsert(leafOf(startIndex, endIndex, msg.sender));

        emit TicketsPurchased(msg.sender, startIndex, count, totalTicketsSold);
    }

    // =========================================================================
    // Closing and randomness
    // =========================================================================

    /// @notice Close sales and request randomness.
    /// @dev    With a deadline (`deadline > 0`) nobody, the operator included,
    ///         can close before it, and anyone can close after it: the operator
    ///         can neither cut sales short nor strand the round by never
    ///         closing it. Without a deadline (`deadline == 0`) only the
    ///         operator can close, at any time; the liveness guarantee then
    ///         depends on the operator and holds only for rounds with a deadline.
    function closeLottery() external inState(LotteryState.Open) {
        require(totalTicketsSold > 0, "No tickets");

        if (msg.sender != _lotteryOwner) {
            require(deadline > 0, "Only owner can close");
            require(block.timestamp >= deadline, "Deadline not reached");
        } else if (deadline > 0) {
            require(block.timestamp >= deadline, "Deadline not reached");
        }

        state = LotteryState.Closed;
        emit LotteryClosed();

        _requestRandomness();
    }

    function _requestRandomness() private {
        vrfAttempts += 1;
        vrfRequestedAt = uint64(block.timestamp);

        randomRequestId = s_vrfCoordinator.requestRandomWords(
            VRFV2PlusClient.RandomWordsRequest({
                keyHash: keyHash,
                subId: subscriptionId,
                requestConfirmations: requestConfirmations,
                callbackGasLimit: callbackGasLimit,
                numWords: numWords,
                extraArgs: VRFV2PlusClient._argsToBytes(
                    VRFV2PlusClient.ExtraArgsV1({nativePayment: false})
                )
            })
        );

        emit RandomRequested(randomRequestId, vrfAttempts);
    }

    /// @notice Re-issue the randomness request after the oracle window lapses.
    /// @dev    Permissionless: a stalled oracle is a liveness problem for every
    ///         participant, not only for the operator.
    function retryRandomness() external inState(LotteryState.Closed) {
        require(
            block.timestamp >= vrfRequestedAt + ORACLE_TIMEOUT,
            "Oracle window not elapsed"
        );
        require(vrfAttempts < MAX_VRF_ATTEMPTS, "Attempts exhausted");
        _requestRandomness();
    }

    /// @notice Fall back to refunds when the oracle never answers.
    function enableRefunds() external inState(LotteryState.Closed) {
        require(vrfAttempts >= MAX_VRF_ATTEMPTS, "Attempts not exhausted");
        require(
            block.timestamp >= vrfRequestedAt + ORACLE_TIMEOUT,
            "Oracle window not elapsed"
        );

        state = LotteryState.Refunding;
        emit RefundsEnabled(vrfAttempts);
    }

    /// @notice Chainlink VRF callback.
    /// @dev    MUST NOT revert. A reverting callback is not retried by the
    ///         coordinator, so a revert here would destroy the randomness and
    ///         strand the round permanently.
    function fulfillRandomWords(
        uint256 requestId,
        uint256[] calldata randomWords
    ) internal override {
        if (state != LotteryState.Closed) return;
        if (requestId != randomRequestId) return;
        if (totalTicketsSold == 0) return;

        randomResult = randomWords[0];
        winnerIndex = randomResult % totalTicketsSold;
        drawTimestamp = block.timestamp;
        state = LotteryState.Completed;

        emit RandomFulfilled(randomResult, winnerIndex);
    }

    // =========================================================================
    // Optional root publication
    // =========================================================================

    /// @notice Publish the derived root for off-chain indexers.
    /// @dev    Permissionless and NOT a precondition for claiming: the value
    ///         accepted here is exactly the value the contract already derives,
    ///         so this step carries no authority, and no function reads
    ///         `merkleRoot` or `merkleCommitted`. Kept so that a third party can
    ///         record, in a transaction and an event, that the root it rebuilt
    ///         off-chain matches the contract. May be called more than once.
    function commitMerkleRoot(bytes32 _merkleRoot) external {
        require(
            state == LotteryState.Closed ||
                state == LotteryState.Completed ||
                state == LotteryState.Refunding,
            "Invalid state"
        );
        require(_merkleRoot != bytes32(0), "Invalid merkle root");
        require(
            _merkleRoot == _imtRoot(),
            "Root mismatch: does not match on-chain IMT root"
        );

        merkleRoot = _merkleRoot;
        merkleCommitted = true;

        emit MerkleRootCommitted(_merkleRoot);
    }

    // =========================================================================
    // Payout
    // =========================================================================

    /// @notice Claim the prize with an inclusion proof for the winning range.
    function claimPrize(
        uint256 startIndex,
        uint256 endIndex,
        address account,
        uint256 leafIndex,
        bytes32[] calldata proof
    ) external nonReentrant inState(LotteryState.Completed) {
        require(winner == address(0), "Already claimed");
        require(startIndex <= endIndex, "Invalid range");
        require(
            winnerIndex >= startIndex && winnerIndex <= endIndex,
            "Winner index out of range"
        );

        bytes32 leaf = leafOf(startIndex, endIndex, account);
        require(_imtVerify(proof, leafIndex, leaf), "Invalid IMT proof");

        // CEI: state before value transfer.
        winner = account;

        uint256 gross = totalTicketsSold * ticketPrice;
        require(address(this).balance >= gross, "Insufficient balance");

        uint256 ownerFee = (_ownerFeePercent > 0)
            ? (gross * _ownerFeePercent) / 100
            : 0;
        uint256 payout = gross - ownerFee;

        _pay(_lotteryOwner, ownerFee);
        _pay(account, payout);

        emit WinnerClaimed(account, payout);
        emit LotteryFinalized();
    }

    /// @notice Reclaim the value of a purchase after the round falls back to
    ///         refunds. Verified by the same inclusion proof used for prizes.
    function refund(
        uint256 startIndex,
        uint256 endIndex,
        address account,
        uint256 leafIndex,
        bytes32[] calldata proof
    ) external nonReentrant inState(LotteryState.Refunding) {
        require(startIndex <= endIndex, "Invalid range");
        require(!refunded[leafIndex], "Already refunded");

        bytes32 leaf = leafOf(startIndex, endIndex, account);
        require(_imtVerify(proof, leafIndex, leaf), "Invalid IMT proof");

        refunded[leafIndex] = true;

        uint256 amount = (endIndex - startIndex + 1) * ticketPrice;
        _pay(account, amount);

        emit Refunded(account, leafIndex, amount);
    }

    /// @dev Deliver `amount` to `to`, crediting it for later withdrawal if the
    ///      recipient rejects the transfer. Never reverts on a hostile payee.
    function _pay(address to, uint256 amount) private {
        if (amount == 0) return;
        (bool ok, ) = payable(to).call{value: amount}("");
        if (!ok) {
            pendingWithdrawals[to] += amount;
            emit PaymentDeferred(to, amount);
        }
    }

    /// @notice Withdraw a payment that could not be delivered inline.
    function withdraw() external nonReentrant {
        uint256 amount = pendingWithdrawals[msg.sender];
        require(amount > 0, "Nothing to withdraw");

        pendingWithdrawals[msg.sender] = 0;
        (bool ok, ) = payable(msg.sender).call{value: amount}("");
        require(ok, "Withdraw failed");

        emit Withdrawn(msg.sender, amount);
    }

    // =========================================================================
    // View helpers
    // =========================================================================

    function getTicketsSold() external view returns (uint256) {
        return totalTicketsSold;
    }

    function getMaxTickets() external view returns (uint256) {
        return maxTickets;
    }

    function getTotalRevenue() external view returns (uint256) {
        return totalTicketsSold * ticketPrice;
    }

    function getTicketPrice() external view returns (uint256) {
        return ticketPrice;
    }

    function ownerFeePercent() external view returns (uint256) {
        return _ownerFeePercent;
    }

    function getIMTZero(uint256 level) external pure returns (bytes32) {
        return imtZero(level);
    }
}
