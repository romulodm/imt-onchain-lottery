// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import "../baselines/LotteryMerkle.sol";

/// @title LotteryFactory
/// @notice Deploys multiple instances of LotteryMerkle contracts with preset parameters
contract LotteryMerkleFactory {
    address public owner;
    address[] public allLotteries;

    event LotteryCreated(address indexed lottery, uint256 indexed index);

    constructor() {
        owner = msg.sender;
    }

    modifier onlyOwner() {
        require(msg.sender == owner, "Not factory owner");
        _;
    }

    /// @notice Creates a new lottery instance
    /// @param ownerFeePercent_ Percentage of revenue sent to lottery owner
    /// @param ticketPrice_ Price per ticket in wei
    /// @param deadline_ Optional timestamp limit for buying tickets
    /// @param maxTickets_ Optional ticket cap
    /// @param vrfCoordinator_ Address of Chainlink VRF Coordinator
    /// @param keyHash_ Chainlink VRF key hash
    /// @param subscriptionId_ Chainlink subscription ID
    /// @return Address of the deployed lottery contract
    function createLottery(
        uint256 ownerFeePercent_,
        uint256 ticketPrice_,
        uint256 deadline_,
        uint256 maxTickets_,
        address vrfCoordinator_,
        bytes32 keyHash_,
        uint256 subscriptionId_
    ) external onlyOwner returns (address) {
        LotteryMerkle lottery = new LotteryMerkle(
            ownerFeePercent_,
            ticketPrice_,
            deadline_,
            maxTickets_,
            vrfCoordinator_,
            keyHash_,
            subscriptionId_,
            msg.sender
        );

        allLotteries.push(address(lottery));
        emit LotteryCreated(address(lottery), allLotteries.length - 1);

        return address(lottery);
    }

    /// @notice Returns all deployed lottery addresses
    function getAllLotteries() external view returns (address[] memory) {
        return allLotteries;
    }
}
