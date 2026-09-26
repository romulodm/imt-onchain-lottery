"use strict";
/**
 * Off-chain mirror of contracts/core/IncrementalMerkleTree.sol.
 *
 * Single source of truth for leaf encoding and proof construction. Every
 * benchmark and experiment imports from here, so a change to the on-chain
 * encoding (see ADR-0001) has exactly one place to be reflected off-chain.
 *
 * Buffer-based keccak throughout: the audit experiment (E6) reconstructs up to
 * 10^6 leaves, which is not feasible with hex-string hashing.
 */

const keccak = require("keccak256");
const core = require("./imt-core");
const { ethers } = require("hardhat");

const IMT_MAX_DEPTH = 32;

const toBuf = (hex) => Buffer.from(hex.slice(2), "hex");
const toHex = (buf) => "0x" + buf.toString("hex");

/** Zero nodes: z[0] = keccak256(bytes32(0)), z[i] = keccak256(z[i-1] || z[i-1]). */
function buildZeros(depth = IMT_MAX_DEPTH) {
    const zeros = [keccak(Buffer.alloc(32))];
    for (let i = 1; i < depth; i++) {
        zeros.push(keccak(Buffer.concat([zeros[i - 1], zeros[i - 1]])));
    }
    return zeros;
}

const ZEROS = buildZeros(IMT_MAX_DEPTH);

/** domainId = keccak256(chainid || address(this) || round) */
function domainIdOf(chainId, address, round = 1) {
    return ethers.keccak256(
        ethers.solidityPacked(
            ["uint256", "address", "uint256"],
            [chainId, address, round]
        )
    );
}

/** Lottery leaf: keccak256(domainId || startIndex || endIndex || account). */
function leafOf(domainId, startIndex, endIndex, account) {
    return ethers.keccak256(
        ethers.solidityPacked(
            ["bytes32", "uint256", "uint256", "address"],
            [domainId, startIndex, endIndex, account]
        )
    );
}

/** Airdrop leaf: keccak256(domainId || amount || account). */
function allocationLeafOf(domainId, account, amount) {
    return ethers.keccak256(
        ethers.solidityPacked(
            ["bytes32", "uint256", "address"],
            [domainId, amount, account]
        )
    );
}

/**
 * Incremental root, mirroring _imtInsert/_imtRoot on-chain.
 * O(1) amortised per insertion — used when only the root is needed.
 */
class IncrementalRoot {
    constructor(depth = IMT_MAX_DEPTH) {
        this.depth = depth;
        this.branches = new Array(depth).fill(null);
        this.count = 0;
    }

    /** @returns {number} levels touched by this insertion */
    insert(leafHex) {
        let index = this.count;
        let node = toBuf(leafHex);
        let levels = 1;

        for (let i = 0; i < this.depth; i++) {
            if ((index & 1) === 0) {
                this.branches[i] = node;
                this.count += 1;
                return levels;
            }
            node = keccak(Buffer.concat([this.branches[i], node]));
            index >>= 1;
            levels += 1;
        }
        throw new Error("IMT: tree full");
    }

    root() {
        let index = this.count;
        let node = ZEROS[0];
        for (let i = 0; i < this.depth; i++) {
            if ((index & 1) === 1) {
                node = keccak(Buffer.concat([this.branches[i], node]));
            } else {
                node = keccak(Buffer.concat([node, ZEROS[i]]));
            }
            index >>= 1;
        }
        return toHex(node);
    }
}

/**
 * Full reconstruction from an ordered leaf list (level by level, O(n) memory).
 * Returns the root and, optionally, the inclusion proof for `targetIdx`.
 */
function buildTree(leavesHex, targetIdx = null, depth = IMT_MAX_DEPTH) {
    return core.buildTreeBuffers(leavesHex, targetIdx, depth);
}

/** Same root and proof in one pass with O(depth) memory. See imt-core.js. */
const streamRootAndProof = core.streamRootAndProof;

/** Recompute a root from a proof, exactly as _imtVerify does. */
function rootFromProof(leafHex, leafIndex, proofHex) {
    let node = toBuf(leafHex);
    let idx = leafIndex;
    for (let i = 0; i < proofHex.length; i++) {
        const sib = toBuf(proofHex[i]);
        node =
            (idx & 1) === 0
                ? keccak(Buffer.concat([node, sib]))
                : keccak(Buffer.concat([sib, node]));
        idx >>= 1;
    }
    return toHex(node);
}

module.exports = {
    IMT_MAX_DEPTH,
    ZEROS: ZEROS.map(toHex),
    buildZeros,
    domainIdOf,
    leafOf,
    allocationLeafOf,
    IncrementalRoot,
    buildTree,
    streamRootAndProof,
    rootFromProof,
};
