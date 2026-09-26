// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import {IncrementalMerkleTree} from "../core/IncrementalMerkleTree.sol";

/// @title IMTHarness
/// @notice Thin instrumentation wrapper around the on-chain IMT core, used by
///         E3 (depth sensitivity) and E5 (amortised insertion cost).
/// @dev    Deliberately adds no logic of its own: the numbers it reports are
///         the core's numbers, not a re-implementation's.
contract IMTHarness is IncrementalMerkleTree {
    constructor(
        uint256 depth_,
        uint256 round_
    ) IncrementalMerkleTree(depth_, round_) {}

    function insert(bytes32 leaf) external returns (uint256) {
        return _imtInsert(leaf);
    }

    function insertRange(
        uint256 startIndex,
        uint256 endIndex,
        address account
    ) external returns (uint256) {
        return _imtInsert(leafOf(startIndex, endIndex, account));
    }

    /// @notice Non-view so that proof verification can be metered in a
    ///         transaction, as `claimPrize` pays for it.
    function verifyTx(
        bytes32[] calldata proof,
        uint256 leafIndex,
        bytes32 leaf
    ) external returns (bool ok) {
        ok = _imtVerify(proof, leafIndex, leaf);
        require(ok, "IMT: invalid proof");
    }

    function verify(
        bytes32[] calldata proof,
        uint256 leafIndex,
        bytes32 leaf
    ) external view returns (bool) {
        return _imtVerify(proof, leafIndex, leaf);
    }

    /// @notice Levels the NEXT insertion will touch: one plus the number of
    ///         trailing one-bits of the next leaf index. This is the quantity
    ///         whose distribution the paper claims is 2^-k.
    function levelsForNextInsertion() external view returns (uint256 levels) {
        uint256 index = imtLeafCount;
        levels = 1;
        while (index & 1 == 1) {
            levels += 1;
            index >>= 1;
        }
    }
}
