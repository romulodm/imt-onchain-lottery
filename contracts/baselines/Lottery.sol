// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import {VRFConsumerBaseV2Plus} from "@chainlink/contracts/src/v0.8/vrf/dev/VRFConsumerBaseV2Plus.sol";

import {VRFV2PlusClient} from "@chainlink/contracts/src/v0.8/vrf/dev/libraries/VRFV2PlusClient.sol";

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";

/// @title Lottery
/// @notice A decentralized lottery using Chainlink VRF and Merkle Tree
/// for efficient winner verification.
/// @dev Single-round lottery. Owner manually manages claim process and
/// can update merkle root if needed.
/// @dev Only the lottery owner can manage the lottery state. Winner is
///verified using a Merkle proof.
contract Lottery is VRFConsumerBaseV2Plus, ReentrancyGuard {
    // --- Ownership and fees ---

    // Fee percentage (0–100) taken by the owner upon prize withdrawal
    uint256 private immutable _ownerFeePercent;
    address private _lotteryOwner;

    modifier onlyLotteryOwner() {
        require(msg.sender == _lotteryOwner, "Not lottery owner");
        _;
    }

    /// @notice Returns the address of the lottery owner
    function lotteryOwner() public view returns (address) {
        return _lotteryOwner;
    }

    /// @notice Transfers lottery ownership to a new address
    function transferLotteryOwnership(
        address newOwner
    ) external onlyLotteryOwner {
        require(newOwner != address(0), "Cannot transfer to zero");
        _lotteryOwner = newOwner;
    }

    // --- Chainlink VRF state ---

    // VRF configuration parameters
    bytes32 private immutable keyHash;
    uint256 private immutable subscriptionId;
    uint16 private constant requestConfirmations = 3;
    uint32 public callbackGasLimit = 200000;
    uint32 private constant numWords = 1;

    // VRF result storage
    uint256 public randomRequestId;
    uint256 public randomResult;
    uint256 public winnerIndex;

    // --- Lottery state ---

    uint256 public immutable ticketPrice;
    uint256 public totalTicketsSold;

    // Merkle root used to verify ticket ownership efficiently
    bytes32 public merkleRoot;
    bool public merkleCommitted;
    address public winner;

    // Lottery limits
    uint256 public immutable maxTickets; // (0 = unlimited)
    uint256 public immutable deadline; // (0 = no deadline)
    uint256 public drawTimestamp;

    enum LotteryState {
        Open, // 0
        Closed, // 1
        Completed // 2
    }
    LotteryState public state;

    // Modifier to restrict function calls to a specific lottery state
    modifier inState(LotteryState _state) {
        require(state == _state, "Invalid state");
        _;
    }

    // --- Events ---

    event TicketsPurchased(
        address indexed buyer,
        uint256 startIndex,
        uint256 ticketCount,
        uint256 totalTicketsAfter
    );
    event MerkleRootCommitted(bytes32 merkleRoot);
    event RandomRequested(uint256 requestId);
    event RandomFulfilled(uint256 randomWord, uint256 winnerIndex);
    event WinnerClaimed(address indexed winner, uint256 amount);
    event LotteryClosed();
    event LotteryFinalized();

    // --- Constructor ---

    /// @param ownerFeePercent_ Percentage of the total prize taken by the owner
    /// @param _ticketPrice Price per lottery ticket (in wei)
    /// @param _deadline Timestamp after which tickets can't be bought
    /// @param _maxTickets Maximum number of tickets that can be sold
    /// @param vrfCoordinator Chainlink VRF coordinator address
    /// @param _keyHash Chainlink key hash for the VRF request
    /// @param _subscriptionId Chainlink subscription ID
    /// @param owner_ Owner of the lottery
    constructor(
        uint256 ownerFeePercent_,
        uint256 _ticketPrice,
        uint256 _deadline,
        uint256 _maxTickets,
        address vrfCoordinator,
        bytes32 _keyHash,
        uint256 _subscriptionId,
        address owner_
    ) VRFConsumerBaseV2Plus(vrfCoordinator) {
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

    // --- Configuration Functions ---

    /// @notice Updates the VRF callback gas limit
    function setCallbackGasLimit(uint32 limit) external onlyLotteryOwner {
        require(limit >= 100000, "Gas limit too low");
        callbackGasLimit = limit;
    }

    // --- Lottery Functions ---

    /// @notice Commits the Merkle root containing all ticket ownerships
    /// @dev Can be called multiple times if owner needs to fix mistakes
    /// @dev Should be called AFTER VRF responds with winner index
    function commitMerkleRoot(bytes32 _merkleRoot) external onlyLotteryOwner {
        require(
            state == LotteryState.Closed || state == LotteryState.Completed,
            "Invalid state"
        );
        require(_merkleRoot != bytes32(0), "Invalid merkle root");

        merkleRoot = _merkleRoot;
        merkleCommitted = true;

        emit MerkleRootCommitted(_merkleRoot);
    }

    /// @notice Allows users to buy tickets while the lottery is open
    /// @param count Number of tickets to buy
    function buyTickets(
        uint256 count
    ) external payable nonReentrant inState(LotteryState.Open) {
        require(count > 0, "Zero tickets");
        require(msg.value == count * ticketPrice, "Wrong ETH sent");

        if (deadline > 0) {
            require(block.timestamp <= deadline, "Lottery time is over");
        }

        if (maxTickets > 0) {
            require(
                totalTicketsSold + count <= maxTickets,
                "Max tickets reached"
            );
        }

        uint256 startIndex = totalTicketsSold;
        totalTicketsSold += count;

        emit TicketsPurchased(msg.sender, startIndex, count, totalTicketsSold);
    }

    /// @notice Closes ticket sales and requests randomness from Chainlink VRF
    function closeLottery()
        external
        onlyLotteryOwner
        inState(LotteryState.Open)
    {
        require(totalTicketsSold > 0, "No tickets");

        if (deadline > 0) {
            require(block.timestamp >= deadline, "Deadline not reached");
        }

        state = LotteryState.Closed;
        emit LotteryClosed();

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

        emit RandomRequested(randomRequestId);
    }

    /// @notice Callback function called by Chainlink VRF with random number
    /// @dev Owner should commit merkle root AFTER this is called
    function fulfillRandomWords(
        uint256 requestId,
        uint256[] calldata randomWords
    ) internal override {
        require(state == LotteryState.Closed, "Not ready to draw");
        require(requestId == randomRequestId, "Wrong VRF requestId");

        randomResult = randomWords[0];
        winnerIndex = randomResult % totalTicketsSold;
        drawTimestamp = block.timestamp;

        state = LotteryState.Completed;

        emit RandomFulfilled(randomResult, winnerIndex);
    }

    /// @notice Claims the prize by verifying the winner using a range-based Merkle leaf
    /// @dev Follows CEI pattern for security
    /// @param startIndex Start of the ticket range
    /// @param endIndex End of the ticket range (inclusive)
    /// @param account Address that owns the tickets
    /// @param proof Merkle proof for verification
    function claimPrize(
        uint256 startIndex,
        uint256 endIndex,
        address account,
        bytes32[] calldata proof
    ) external nonReentrant inState(LotteryState.Completed) {
        require(winner == address(0), "Already claimed");
        require(startIndex <= endIndex, "Invalid range");
        require(
            merkleCommitted && merkleRoot != bytes32(0),
            "Merkle root not committed"
        );
        require(
            winnerIndex >= startIndex && winnerIndex <= endIndex,
            "Winner index out of range"
        );

        require(
            MerkleProof.verify(
                proof,
                merkleRoot,
                keccak256(abi.encodePacked(startIndex, endIndex, account))
            ),
            "Invalid Merkle proof"
        );

        // Update state before external calls
        winner = account;

        uint256 gross = totalTicketsSold * ticketPrice;
        require(
            address(this).balance >= gross,
            "Insufficient contract balance"
        );

        uint256 ownerFee = (_ownerFeePercent > 0)
            ? (gross * _ownerFeePercent) / 100
            : 0;
        uint256 payout = gross - ownerFee;

        // Transfer owner fee (if any)
        if (ownerFee > 0) {
            (bool okFee, ) = payable(_lotteryOwner).call{value: ownerFee}("");
            require(okFee, "Owner fee transfer failed");
        }

        // Transfer remaining funds to winner
        (bool okWinner, ) = payable(account).call{value: payout}("");
        require(okWinner, "Winner transfer failed");

        emit WinnerClaimed(account, payout);
        emit LotteryFinalized();
    }

    // --- View Functions ---

    /// @notice Returns number of tickets sold
    function getTicketsSold() external view returns (uint256) {
        return totalTicketsSold;
    }

    /// @notice Returns maximum tickets allowed
    function getMaxTickets() external view returns (uint256) {
        return maxTickets;
    }

    /// @notice Returns the total ETH collected from ticket sales
    function getTotalRevenue() external view returns (uint256) {
        return totalTicketsSold * ticketPrice;
    }

    /// @notice Returns the ticket price
    function getTicketPrice() external view returns (uint256) {
        return ticketPrice;
    }

    /// @notice Returns the owner fee percentage
    function ownerFeePercent() external view returns (uint256) {
        return _ownerFeePercent;
    }
}
