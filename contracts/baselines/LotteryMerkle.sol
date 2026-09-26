// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import {VRFConsumerBaseV2Plus} from "@chainlink/contracts/src/v0.8/vrf/dev/VRFConsumerBaseV2Plus.sol";
import {VRFV2PlusClient} from "@chainlink/contracts/src/v0.8/vrf/dev/libraries/VRFV2PlusClient.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";

/// @title LotteryMerkle
/// @notice A decentralized lottery using Chainlink VRF and Merkle Tree for efficient winner verification.
/// @dev Only the lottery owner can manage the lottery state. Winner is verified using a Merkle proof.
contract LotteryMerkle is VRFConsumerBaseV2Plus, ReentrancyGuard {
    // --- Ownership and fees ---

    // Fee percentage (0–100) taken by the owner upon prize withdrawal
    uint256 private _ownerFeePercent;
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
    /// @dev Prevents setting to the zero address
    function transferLotteryOwnership(
        address newOwner
    ) external onlyLotteryOwner {
        require(newOwner != address(0), "Cannot transfer to zero");
        _lotteryOwner = newOwner;
    }

    // --- Chainlink VRF state ---

    // VRF configuration parameters
    bytes32 private keyHash;
    uint256 private subscriptionId;
    uint16 private requestConfirmations = 3;
    uint32 public callbackGasLimit = 200000;
    uint32 private numWords = 1;

    // VRF result storage
    uint256 public randomRequestId;
    uint256 public randomResult;
    uint256 public winnerIndex;

    // --- Lottery state ---

    uint256 public ticketPrice;
    uint256 public totalTicketsSold;

    // Merkle root used to verify ticket ownership efficiently
    bytes32 public merkleRoot;
    bool public merkleCommitted;
    address public winner;

    // Lottery limits
    uint256 public maxTickets;
    uint256 public deadline;
    uint256 public drawTimestamp;

    // States that the lottery can be in
    enum LotteryState {
        Open,
        Closed,
        Completed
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

        _lotteryOwner = owner_;
        _ownerFeePercent = ownerFeePercent_;
        ticketPrice = _ticketPrice;
        maxTickets = _maxTickets;
        deadline = _deadline;

        keyHash = _keyHash;
        subscriptionId = _subscriptionId;

        state = LotteryState.Open;
        merkleCommitted = false;
    }

    /// @notice Updates the VRF callback gas limit
    function setCallbackGasLimit(uint32 limit) external onlyLotteryOwner {
        callbackGasLimit = limit;
    }

    /// @notice Commits the Merkle root containing all ticket ownerships
    /// @dev Should be called after ticket sales are closed
    function commitMerkleRoot(
        bytes32 _merkleRoot
    ) external onlyLotteryOwner inState(LotteryState.Closed) {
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
        require(
            deadline == 0 || block.timestamp >= deadline,
            "Deadline not reached"
        );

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
    /// @dev Computes winner index based on totalTicketsSold
    function fulfillRandomWords(
        uint256 requestId,
        uint256[] calldata randomWords
    ) internal override {
        require(state == LotteryState.Closed, "Not ready to draw");
        require(requestId == randomRequestId, "Wrong VRF requestId");
        require(merkleRoot != 0, "Merkle root not committed");

        randomResult = randomWords[0];
        winnerIndex = randomResult % totalTicketsSold;
        drawTimestamp = block.timestamp;

        state = LotteryState.Completed;
        emit RandomFulfilled(randomResult, winnerIndex);
    }

    /// @notice Claims the prize by verifying the winner with Merkle proof
    /// @dev Only the winning index and valid Merkle proof will succeed
    function claimPrize(
        uint256 index,
        address account,
        bytes32[] calldata proof
    ) external nonReentrant inState(LotteryState.Completed) {
        require(winner == address(0), "Already claimed");
        require(index == winnerIndex, "Not the winning ticket");
        require(
            merkleCommitted && merkleRoot != bytes32(0),
            "Merkle root not committed"
        );

        // Validate the Merkle proof for winner
        bytes32 leaf = keccak256(abi.encodePacked(index, account));
        require(MerkleProof.verify(proof, merkleRoot, leaf), "Invalid proof");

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
            (bool okFee, ) = payable(lotteryOwner()).call{value: ownerFee}("");
            require(okFee, "Owner fee transfer failed");
        }

        // Transfer remaining funds to winner
        (bool okWinner, ) = payable(account).call{value: payout}("");
        require(okWinner, "Winner transfer failed");

        emit WinnerClaimed(account, payout);
    }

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
