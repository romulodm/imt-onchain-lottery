// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

/// @title HashChainAccumulator
/// @notice O(1)-state accumulator used as the lower bound in E8.
/// @dev    Insertion is as cheap as an on-chain commitment can be: one hash and
///         one warm SSTORE. The price is that membership has no succinct proof
///         — verifying that a leaf belongs requires replaying the whole chain,
///         which is O(N) calldata and O(N) hashing. This contract exists to
///         make that trade-off measurable rather than assertable: it is the
///         reason the on-chain IMT pays O(log N) on insertion instead of O(1).
contract HashChainAccumulator {
    bytes32 public acc;
    uint256 public count;
    bytes32 public immutable domainId;

    event LeafAppended(bytes32 indexed leaf, uint256 index);

    constructor(uint256 round_) {
        domainId = keccak256(
            abi.encodePacked(block.chainid, address(this), round_)
        );
    }

    function leafOf(
        uint256 startIndex,
        uint256 endIndex,
        address account
    ) public view returns (bytes32) {
        return
            keccak256(
                abi.encodePacked(domainId, startIndex, endIndex, account)
            );
    }

    function insertRange(
        uint256 startIndex,
        uint256 endIndex,
        address account
    ) external returns (uint256 index) {
        bytes32 leaf = leafOf(startIndex, endIndex, account);
        acc = keccak256(abi.encodePacked(acc, leaf));
        index = count;
        count = index + 1;
        emit LeafAppended(leaf, index);
    }

    /// @notice Membership check by full replay. O(N) in calldata and hashing.
    function verifyByReplay(
        bytes32[] calldata leaves,
        uint256 targetIndex
    ) external view returns (bool) {
        require(leaves.length == count, "Chain: wrong length");
        require(targetIndex < leaves.length, "Chain: index out of range");

        bytes32 running;
        for (uint256 i = 0; i < leaves.length; i++) {
            running = keccak256(abi.encodePacked(running, leaves[i]));
        }
        return running == acc;
    }
}
