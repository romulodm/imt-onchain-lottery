// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

/// @title  IncrementalMerkleTree
/// @notice Append-only, fixed-depth Merkle accumulator maintained ON-CHAIN.
///
/// @dev This is the on-chain IMT core, extracted from LotteryIMT so that
///      the same accumulator can be instantiated in other domains (airdrops,
///      allow-lists, voting rolls) without duplicating the implementation.
///      Every claim the paper makes about "the mechanism" is a claim about
///      THIS contract; the lottery is one instantiation of it.
///
/// DESIGN NOTES (differences from the version published at the event)
/// ─────────────────────────────────────────────────────────────────
/// 1. DOMAIN SEPARATION (ADR-0001)
///    The leaf binds `domainId = keccak256(chainid, address(this), round)`.
///    Without it, two instances sharing a participant sequence produce
///    identical leaves, and an inclusion proof valid in one instance is
///    replayable in another. Required before the core can be reused.
///
/// 2. ZERO NODES LIVE IN CODE, NOT IN STORAGE
///    The zero nodes are deterministic constants: z[0] = keccak256(0),
///    z[i] = keccak256(z[i-1] || z[i-1]). The event version wrote all 32 of
///    them to storage in the constructor (32 SSTOREs = 640k gas) and then
///    paid a cold SLOAD (2100 gas) per level on every root computation.
///    They are now a `bytes` constant copied to memory once per call.
///
/// 3. CONFIGURABLE DEPTH
///    Depth is immutable and bounded by IMT_MAX_DEPTH. It sets both the
///    capacity (2^depth insertions) and the inclusion-proof length, so it is
///    a sizing trade-off, not a free parameter.
///
/// 4. THE ROOT IS NOT EMITTED PER INSERTION
///    Off-chain reconstruction needs the leaves in order, not the running
///    root. Emitting the root forced an O(depth) read of the whole branch
///    array on every insertion, which cancelled the amortised O(1) insertion
///    cost the structure is chosen for. `imtRoot()` remains available as a
///    free view call.
///
/// PROOF STRUCTURE
/// ───────────────
/// Leaves occupy positions 0,1,2,... left to right; empty positions hold the
/// pre-computed zero node for their level. Hashing is ORDERED (left||right),
/// never sorted. A proof for position `leafIndex` is `depth` sibling hashes,
/// bottom to top; bit i of `leafIndex` says which side the sibling sits on.
/// `leafIndex` must be below `imtLeafCount`, which makes the position of an
/// accepted leaf unique and lets callers key per-leaf bookkeeping by it.
///
/// SECOND-PREIMAGE SEPARATION
/// ──────────────────────────
/// Pre-image lengths are pairwise distinct by construction:
///   zero leaf    32 bytes   keccak256(bytes32(0))
///   internal     64 bytes   keccak256(left || right)
///   valid leaf  116 bytes   keccak256(domainId || start || end || account)
/// so no valid leaf can be confused with an internal node or a zero node
/// without a keccak256 collision across distinct pre-image lengths.
abstract contract IncrementalMerkleTree {
    uint256 internal constant IMT_MAX_DEPTH = 32;

    /// @dev z[0..31] packed. z[0] = keccak256(bytes32(0)),
    ///      z[i] = keccak256(z[i-1] || z[i-1]). 32 words = 1024 bytes.
    bytes private constant _ZERO_TABLE =
        hex"290decd9548b62a8d60345a988386fc84ba6bc95484008f6362f93160ef3e563"
        hex"633dc4d7da7256660a892f8f1604a44b5432649cc8ec5cb3ced4c4e6ac94dd1d"
        hex"890740a8eb06ce9be422cb8da5cdafc2b58c0a5e24036c578de2a433c828ff7d"
        hex"3b8ec09e026fdc305365dfc94e189a81b38c7597b3d941c279f042e8206e0bd8"
        hex"ecd50eee38e386bd62be9bedb990706951b65fe053bd9d8a521af753d139e2da"
        hex"defff6d330bb5403f63b14f33b578274160de3a50df4efecf0e0db73bcdd3da5"
        hex"617bdd11f7c0a11f49db22f629387a12da7596f9d1704d7465177c63d88ec7d7"
        hex"292c23a9aa1d8bea7e2435e555a4a60e379a5a35f3f452bae60121073fb6eead"
        hex"e1cea92ed99acdcb045a6726b2f87107e8a61620a232cf4d7d5b5766b3952e10"
        hex"7ad66c0a68c72cb89e4fb4303841966e4062a76ab97451e3b9fb526a5ceb7f82"
        hex"e026cc5a4aed3c22a58cbd3d2ac754c9352c5436f638042dca99034e83636516"
        hex"3d04cffd8b46a874edf5cfae63077de85f849a660426697b06a829c70dd1409c"
        hex"ad676aa337a485e4728a0b240d92b3ef7b3c372d06d189322bfd5f61f1e7203e"
        hex"a2fca4a49658f9fab7aa63289c91b7c7b6c832a6d0e69334ff5b0a3483d09dab"
        hex"4ebfd9cd7bca2505f7bef59cc1c12ecc708fff26ae4af19abe852afe9e20c862"
        hex"2def10d13dd169f550f578bda343d9717a138562e0093b380a1120789d53cf10"
        hex"776a31db34a1a0a7caaf862cffdfff1789297ffadc380bd3d39281d340abd3ad"
        hex"e2e7610b87a5fdf3a72ebe271287d923ab990eefac64b6e59d79f8b7e08c46e3"
        hex"504364a5c6858bf98fff714ab5be9de19ed31a976860efbd0e772a2efe23e2e0"
        hex"4f05f4acb83f5b65168d9fef89d56d4d77b8944015e6b1eed81b0238e2d0dba3"
        hex"44a6d974c75b07423e1d6d33f481916fdd45830aea11b6347e700cd8b9f0767c"
        hex"edf260291f734ddac396a956127dde4c34c0cfb8d8052f88ac139658ccf2d507"
        hex"6075c657a105351e7f0fce53bc320113324a522e8fd52dc878c762551e01a46e"
        hex"6ca6a3f763a9395f7da16014725ca7ee17e4815c0ff8119bf33f273dee11833b"
        hex"1c25ef10ffeb3c7d08aa707d17286e0b0d3cbcb50f1bd3b6523b63ba3b52dd0f"
        hex"fffc43bd08273ccf135fd3cacbeef055418e09eb728d727c4d5d5c556cdea7e3"
        hex"c5ab8111456b1f28f3c7a0a604b4553ce905cb019c463ee159137af83c350b22"
        hex"0ff273fcbf4ae0f2bd88d6cf319ff4004f8d7dca70d4ced4e74d2c74139739e6"
        hex"7fa06ba11241ddd5efdc65d4e39c9f6991b74fd4b81b62230808216c876f827c"
        hex"7e275adf313a996c7e2950cac67caba02a5ff925ebf9906b58949f3e77aec5b9"
        hex"8f6162fa308d2b3a15dc33cffac85f13ab349173121645aedf00f471663108be"
        hex"78ccaaab73373552f207a63599de54d7d8d0c1805f86ce7da15818d09f4cff62";

    /// @notice Tree depth. Capacity is 2^imtDepth insertions.
    uint256 public immutable imtDepth;

    /// @notice Binds every leaf of this instance to this chain, this contract
    ///         and this round. See ADR-0001.
    bytes32 public immutable domainId;

    /// @dev Right-most branch nodes; the only mutable state the tree needs.
    bytes32[IMT_MAX_DEPTH] public imtBranches;

    /// @notice Number of leaves inserted so far.
    uint256 public imtLeafCount;

    /// @dev The root is deliberately absent: see design note 4.
    event IMTLeafInserted(bytes32 indexed leaf, uint256 leafIndex);

    constructor(uint256 depth_, uint256 round_) {
        require(
            depth_ >= 2 && depth_ <= IMT_MAX_DEPTH,
            "IMT: depth out of range"
        );
        imtDepth = depth_;
        domainId = keccak256(
            abi.encodePacked(block.chainid, address(this), round_)
        );
    }

    // =========================================================================
    // Zero nodes
    // =========================================================================

    /// @dev Copies the constant table from code into memory once per call.
    ///      ~200 gas, against up to 32 cold SLOADs (67k) in the storage version.
    function _zeros()
        internal
        pure
        returns (bytes32[IMT_MAX_DEPTH] memory z)
    {
        bytes memory table = _ZERO_TABLE;
        assembly {
            let src := add(table, 0x20)
            for {
                let i := 0
            } lt(i, 32) {
                i := add(i, 1)
            } {
                mstore(add(z, mul(i, 0x20)), mload(add(src, mul(i, 0x20))))
            }
        }
    }

    /// @notice Pre-computed zero node for `level`.
    function imtZero(uint256 level) public pure returns (bytes32) {
        require(level < IMT_MAX_DEPTH, "IMT: level out of range");
        return _zeros()[level];
    }

    // =========================================================================
    // Leaf encoding
    // =========================================================================

    /// @notice Canonical leaf encoding. All fields are fixed-width, so
    ///         abi.encodePacked is injective (hypothesis H2 of the paper).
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

    // =========================================================================
    // Insertion, root, verification
    // =========================================================================

    /// @dev Append `leaf`. Amortised O(1) storage writes: the loop terminates
    ///      at the first even index, which happens with probability 2^-k for
    ///      k levels. Worst case O(depth).
    function _imtInsert(bytes32 leaf) internal returns (uint256 leafIndex) {
        uint256 depth = imtDepth;
        leafIndex = imtLeafCount;

        uint256 index = leafIndex;
        bytes32 node = leaf;

        for (uint256 i = 0; i < depth; i++) {
            if (index & 1 == 0) {
                imtBranches[i] = node;
                imtLeafCount = leafIndex + 1;
                emit IMTLeafInserted(leaf, leafIndex);
                return leafIndex;
            }
            node = keccak256(abi.encodePacked(imtBranches[i], node));
            index >>= 1;
        }
        revert("IMT: tree full");
    }

    /// @notice Root derived from the recorded insertions. This is the value a
    ///         submitted root must equal; the contract never trusts an
    ///         externally supplied root.
    function imtRoot() public view returns (bytes32) {
        return _imtRoot();
    }

    function _imtRoot() internal view returns (bytes32) {
        uint256 depth = imtDepth;
        bytes32[IMT_MAX_DEPTH] memory z = _zeros();

        uint256 index = imtLeafCount;
        bytes32 node = z[0];

        for (uint256 i = 0; i < depth; i++) {
            if (index & 1 == 1) {
                node = keccak256(abi.encodePacked(imtBranches[i], node));
            } else {
                node = keccak256(abi.encodePacked(node, z[i]));
            }
            index >>= 1;
        }
        return node;
    }

    /// @notice Verify an inclusion proof against the derived root.
    function _imtVerify(
        bytes32[] calldata proof,
        uint256 leafIndex,
        bytes32 leaf
    ) internal view returns (bool) {
        uint256 depth = imtDepth;
        require(proof.length == depth, "IMT: wrong proof length");
        // Only the low `depth` bits of `leafIndex` select the path, so without
        // this bound `leafIndex + k * 2^depth` would verify against the same
        // leaf. Callers that key bookkeeping by `leafIndex` (refunds, airdrop
        // claims) would then accept the same leaf under many keys.
        require(leafIndex < imtLeafCount, "IMT: index out of range");

        bytes32 node = leaf;
        uint256 index = leafIndex;

        for (uint256 i = 0; i < depth; i++) {
            if (index & 1 == 0) {
                node = keccak256(abi.encodePacked(node, proof[i]));
            } else {
                node = keccak256(abi.encodePacked(proof[i], node));
            }
            index >>= 1;
        }
        return node == _imtRoot();
    }
}
