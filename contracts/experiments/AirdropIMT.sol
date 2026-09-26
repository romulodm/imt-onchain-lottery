// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IncrementalMerkleTree} from "../core/IncrementalMerkleTree.sol";

/// @title AirdropIMT
/// @notice Second instantiation of the on-chain IMT core, used by E10.
///
/// @dev The point of this contract is to be boring. It reuses
///      IncrementalMerkleTree unchanged and supplies only its own leaf schema
///      — `keccak256(domainId || amount || account)` instead of the lottery's
///      `keccak256(domainId || start || end || account)`. If the generalisation
///      claim in the paper holds, adapting the mechanism to a new domain should
///      cost exactly this: a leaf encoding and an eligibility rule.
///
///      Domain separation is what makes the reuse safe. Both instantiations
///      derive `domainId` from chain, address and round, so an inclusion proof
///      accepted here cannot be replayed against a lottery, or against another
///      airdrop round, even for an identical participant list.
contract AirdropIMT is IncrementalMerkleTree, ReentrancyGuard {
    address public immutable operator;
    bool public registrationClosed;

    mapping(uint256 => bool) public claimed;
    uint256 public totalAllocated;
    uint256 public totalClaimed;

    event AllocationRegistered(
        address indexed account,
        uint256 amount,
        uint256 leafIndex
    );
    event RegistrationClosed(uint256 allocations, uint256 totalAllocated);
    event AllocationClaimed(
        address indexed account,
        uint256 amount,
        uint256 leafIndex
    );

    constructor(
        uint256 depth_,
        uint256 round_,
        address operator_
    ) IncrementalMerkleTree(depth_, round_) {
        require(operator_ != address(0), "Operator cannot be zero");
        operator = operator_;
    }

    receive() external payable {}

    /// @notice Leaf schema for an allocation.
    function allocationLeaf(
        address account,
        uint256 amount
    ) public view returns (bytes32) {
        return keccak256(abi.encodePacked(domainId, amount, account));
    }

    function register(
        address account,
        uint256 amount
    ) external returns (uint256 leafIndex) {
        require(msg.sender == operator, "Not operator");
        require(!registrationClosed, "Registration closed");
        require(account != address(0) && amount > 0, "Invalid allocation");

        totalAllocated += amount;
        leafIndex = _imtInsert(allocationLeaf(account, amount));

        emit AllocationRegistered(account, amount, leafIndex);
    }

    function closeRegistration() external {
        require(msg.sender == operator, "Not operator");
        require(!registrationClosed, "Already closed");
        registrationClosed = true;
        emit RegistrationClosed(imtLeafCount, totalAllocated);
    }

    /// @notice Claim an allocation against the derived root. As in the lottery,
    ///         no root is submitted by anyone: the contract derives it.
    function claim(
        address account,
        uint256 amount,
        uint256 leafIndex,
        bytes32[] calldata proof
    ) external nonReentrant {
        require(registrationClosed, "Registration open");
        require(!claimed[leafIndex], "Already claimed");
        require(
            _imtVerify(proof, leafIndex, allocationLeaf(account, amount)),
            "Invalid IMT proof"
        );

        claimed[leafIndex] = true;
        totalClaimed += amount;

        (bool ok, ) = payable(account).call{value: amount}("");
        require(ok, "Transfer failed");

        emit AllocationClaimed(account, amount, leafIndex);
    }
}
