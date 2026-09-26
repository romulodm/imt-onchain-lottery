const { ethers } = require("hardhat");
const { performance } = require("perf_hooks");
const fs = require("fs");

// ─────────────────────────────────────────────────────────────────────────────
// IMT PROOF GENERATION — must match the on-chain _imtInsert / _imtRoot logic
//
// The IMT is a fixed-depth (32) binary tree built left-to-right.
// Empty positions are filled with pre-computed zero nodes.
// Hashing is ORDERED: keccak256(left ++ right) — never sorted.
//
// To generate a proof for the leaf at `leafIndex`:
//   1. Reconstruct the array of inserted leaves in order.
//   2. Build the tree level by level using a sparse map.
//   3. For each level i, the sibling of the current node is proof[i].
//      - If bit i of leafIndex == 0 → current node is LEFT  → sibling on right
//      - If bit i of leafIndex == 1 → current node is RIGHT → sibling on left
// ─────────────────────────────────────────────────────────────────────────────

const { keccak256 } = ethers;

// ADR-0001: leaves are bound to chain, contract and round. Set from the
// deployed instance before any leaf is reconstructed off-chain.
let DOMAIN_ID = ethers.ZeroHash;


// Pre-compute zero nodes matching _initIMTZeros() on-chain
const ZERO_LEAF = "0x290decd9548b62a8d60345a988386fc84ba6bc95484008f6362f93160ef3e563";
const IMT_DEPTH = 32;

function buildIMTZeros() {
    const zeros = [ZERO_LEAF];
    for (let i = 1; i < IMT_DEPTH; i++) {
        zeros.push(keccak256(
            ethers.concat([
                ethers.getBytes(zeros[i - 1]),
                ethers.getBytes(zeros[i - 1]),
            ])
        ));
    }
    return zeros;
}

const IMT_ZEROS = buildIMTZeros();

/**
 * Build a sparse IMT from an ordered list of leaves and return the
 * membership proof for the leaf at `targetIdx`.
 *
 * @param {string[]} leaves    Leaves in insertion order (0x hex strings).
 * @param {number}   targetIdx Leaf position to prove (0-based).
 * @returns {{ proof: string[], root: string }}
 */
function imtBuildAndProve(leaves, targetIdx) {
    // sparse[level][nodeIndex] = hash
    const sparse = new Map();
    const set = (l, i, v) => sparse.set(`${l}:${i}`, v);
    const get = (l, i) => sparse.get(`${l}:${i}`) ?? IMT_ZEROS[l];

    // Insert leaves at level 0
    for (let i = 0; i < leaves.length; i++) {
        set(0, i, leaves[i]);
    }

    // Build each level upward
    for (let level = 0; level < IMT_DEPTH - 1; level++) {
        // Collect all parent indices that need updating
        const parentIndices = new Set();
        for (const key of sparse.keys()) {
            const [l, i] = key.split(":").map(Number);
            if (l === level) {
                parentIndices.add(Math.floor(i / 2));
            }
        }
        for (const parent of parentIndices) {
            const left = get(level, parent * 2);
            const right = get(level, parent * 2 + 1);
            set(level + 1, parent,
                keccak256(ethers.concat([
                    ethers.getBytes(left),
                    ethers.getBytes(right),
                ]))
            );
        }
    }

    // Extract proof: sibling at each level along the path from targetIdx to root
    const proof = [];
    let idx = targetIdx;
    for (let level = 0; level < IMT_DEPTH; level++) {
        const siblingIdx = idx % 2 === 0 ? idx + 1 : idx - 1;
        proof.push(get(level, siblingIdx));
        idx = Math.floor(idx / 2);
    }

    // Recompute root via proof to verify off-chain consistency
    let node = leaves[targetIdx];
    let pos = targetIdx;
    for (let i = 0; i < IMT_DEPTH; i++) {
        if (pos % 2 === 0) {
            // node is LEFT child
            node = keccak256(ethers.concat([
                ethers.getBytes(node),
                ethers.getBytes(proof[i]),
            ]));
        } else {
            // node is RIGHT child
            node = keccak256(ethers.concat([
                ethers.getBytes(proof[i]),
                ethers.getBytes(node),
            ]));
        }
        pos = Math.floor(pos / 2);
    }

    return { proof, root: node };
}

/** Leaf encoding matching buyTickets() on-chain. */
function imtLeaf(startIndex, endIndex, account) {
    return keccak256(
        ethers.solidityPacked(
            ["bytes32", "uint256", "uint256", "address"],
            [DOMAIN_ID, startIndex, endIndex, account]
        )
    );
}

// ─────────────────────────────────────────────────────────────────────────────

describe("Lottery Gas Benchmark", function () {
    let owner, alice, bob;
    let vrf;
    let subId;

    const BASE_FEE = ethers.parseEther("0.25");
    const GAS_PRICE_LINK = 1e9;
    const TICKET_PRICE = ethers.parseEther("0.0001");
    const FEE_PERCENT = 5;
    const KEY_HASH = ethers.keccak256(ethers.toUtf8Bytes("key-hash"));

    const BATCHES_FULL = [5, 50, 500, 5_000, 50_000, 100_000];
    // Array/Indexed: O(N) SSTORE per buyTickets → cap at 500 to avoid block gas limit
    const BATCHES_HEAVY = [5, 50, 500];

    const CONTRACT_BATCHES = {
        "Lottery": BATCHES_FULL,
        "LotteryIMT": BATCHES_FULL,
        "LotteryArray": BATCHES_HEAVY,
        "LotteryIndexed": BATCHES_HEAVY,
    };

    before(async () => {
        [owner, alice, bob] = await ethers.getSigners();

        const VRFMock = await ethers.getContractFactory("VRFMockV2_5");
        vrf = await VRFMock.deploy(BASE_FEE, GAS_PRICE_LINK, -1);
        await vrf.waitForDeployment();

        const tx = await vrf.createSubscription();
        const receipt = await tx.wait();
        subId = receipt.logs[0].args.subId;

        await vrf.fundSubscription(subId, ethers.parseEther("100"));
    });

    // ── Helpers ───────────────────────────────────────────────────────────────

    async function deploy(name) {
        const F = await ethers.getContractFactory(name);
        const c = await F.deploy(
            FEE_PERCENT, TICKET_PRICE, 0, 0,
            await vrf.getAddress(), KEY_HASH, subId, owner.address
        );
        await c.waitForDeployment();
        await vrf.addConsumer(subId, await c.getAddress());
        return c;
    }

    // Standard sortPairs Merkle tree used by the original Lottery contract
    function buildSortedRangeTree(ranges) {
        const { MerkleTree } = require("merkletreejs");
        const keccak256js = require("keccak256");

        const leaves = ranges.map(r =>
            ethers.keccak256(
                ethers.solidityPacked(
                    ["uint256", "uint256", "address"],
                    [r.start, r.end, r.account]
                )
            )
        );
        const bufs = leaves.map(l => Buffer.from(l.slice(2), "hex"));
        const tree = new MerkleTree(bufs, keccak256js, { sortPairs: true });
        return { tree, leaves, bufs };
    }

    // ── Core scenario ─────────────────────────────────────────────────────────

    async function runScenario(contractName, totalTickets) {
        const contract = await deploy(contractName);
        const addr = await contract.getAddress();
        const aliceCount = Math.ceil(totalTickets / 2);
        const bobCount = totalTickets - aliceCount;
        const buyReceipts = [];
        const t0 = performance.now();

        // Phase 1 — buy tickets
        {
            const tx = await contract.connect(alice).buyTickets(aliceCount, {
                value: TICKET_PRICE * BigInt(aliceCount),
            });
            buyReceipts.push(await tx.wait());
        }
        if (bobCount > 0) {
            const tx = await contract.connect(bob).buyTickets(bobCount, {
                value: TICKET_PRICE * BigInt(bobCount),
            });
            buyReceipts.push(await tx.wait());
        }
        const tBuy = performance.now();

        // Phase 2 — close
        const closeTx = await contract.connect(owner).closeLottery();
        const closeRec = await closeTx.wait();
        const tClose = performance.now();

        // Phase 3 — commit root
        // Ranges shared across Lottery and LotteryIMT (2 buyers = 2 ranges max)
        const ranges = [
            { start: 0, end: aliceCount - 1, account: alice.address },
            { start: aliceCount, end: totalTickets - 1, account: bob.address },
        ].filter(r => r.start <= r.end);

        let commitRoot = ethers.ZeroHash;
        let sortedTree, sortedLeaves;

        if (contractName === "Lottery") {
            ({ tree: sortedTree, leaves: sortedLeaves } = buildSortedRangeTree(ranges));
            commitRoot = sortedTree.getHexRoot();

        } else if (contractName === "LotteryIMT") {
            // Optional for LotteryIMT (claimPrize verifies against the derived
            // root). Measured so the cost of publishing is reported, and
            // excluded from total_required.
            DOMAIN_ID = await contract.domainId();
            commitRoot = await contract.imtRoot();
        }
        // Array / Indexed: argument ignored, ZeroHash is fine

        const commitTx = await contract.connect(owner).commitMerkleRoot(commitRoot);
        const commitRec = await commitTx.wait();
        const tCommit = performance.now();

        // Phase 4 — VRF fulfil
        const requestId = await contract.randomRequestId();
        const fulfillTx = await vrf.fulfillRandomWords(requestId, addr);
        const fulfillRec = await fulfillTx.wait();
        const tFulfil = performance.now();

        // Phase 5 — claim
        const winnerIdx = Number(await contract.winnerIndex());
        const winnerSigner = winnerIdx < aliceCount ? alice : bob;
        let claimTx;

        if (contractName === "Lottery") {
            const winRange = ranges.find(r => winnerIdx >= r.start && winnerIdx <= r.end);
            const leafIdx = ranges.indexOf(winRange);
            const leafBuf = Buffer.from(sortedLeaves[leafIdx].slice(2), "hex");
            const proof = sortedTree.getHexProof(leafBuf);

            claimTx = await contract
                .connect(winnerSigner)
                .claimPrize(winRange.start, winRange.end, winnerSigner.address, proof);

        } else if (contractName === "LotteryIMT") {
            // Build IMT leaves in insertion order (one per buyTickets call)
            const imtLeaves = ranges.map(r => imtLeaf(r.start, r.end, r.account));
            const winRange = ranges.find(r => winnerIdx >= r.start && winnerIdx <= r.end);
            const winLeafIdx = ranges.indexOf(winRange); // leaf position in IMT

            const { proof, root } = imtBuildAndProve(imtLeaves, winLeafIdx);

            // Sanity check: off-chain root must match on-chain
            const onChainRoot = await contract.imtRoot();
            if (root !== onChainRoot) {
                throw new Error(`IMT root mismatch!\n  off-chain: ${root}\n  on-chain:  ${onChainRoot}`);
            }

            // claimPrize(startIndex, endIndex, account, leafIndex, proof[])
            claimTx = await contract
                .connect(winnerSigner)
                .claimPrize(
                    winRange.start,
                    winRange.end,
                    winnerSigner.address,
                    winLeafIdx,
                    proof
                );

        } else {
            // LotteryArray / LotteryIndexed — claimPrize(index, account, proof[])
            claimTx = await contract
                .connect(winnerSigner)
                .claimPrize(winnerIdx, winnerSigner.address, []);
        }

        const claimRec = await claimTx.wait();
        const tEnd = performance.now();

        const buyGas = buyReceipts.reduce((a, r) => a + r.gasUsed, 0n);
        const totalGas = buyGas
            + closeRec.gasUsed
            + commitRec.gasUsed
            + fulfillRec.gasUsed
            + claimRec.gasUsed;

        return {
            contract: contractName,
            tickets: totalTickets,
            gas: {
                buy: Number(buyGas),
                close: Number(closeRec.gasUsed),
                commit: Number(commitRec.gasUsed),
                fulfill: Number(fulfillRec.gasUsed),
                claim: Number(claimRec.gasUsed),
                total: Number(totalGas),
                // LotteryIMT: commitMerkleRoot is optional publication, not a
                // precondition for claiming, so the cycle a round actually needs
                // excludes it. For the baselines the commit is required.
                total_required: Number(totalGas) - (contractName === "LotteryIMT" ? Number(commitRec.gasUsed) : 0),
            },
            timing: { total: tEnd - t0 },
        };
    }

    // ── Main test ─────────────────────────────────────────────────────────────

    it("benchmark all implementations and export CSV", async function () {
        this.timeout(0);

        const allResults = [];

        console.log("\n╔══════════════════════════════════════════════════════════════╗");
        console.log("║           LOTTERY GAS BENCHMARK — 4 IMPLEMENTATIONS         ║");
        console.log("╚══════════════════════════════════════════════════════════════╝");

        for (const [name, batches] of Object.entries(CONTRACT_BATCHES)) {
            console.log(`\n▶ ${name}`);
            for (const n of batches) {
                process.stdout.write(`  → ${String(n).padStart(7)} tickets ... `);
                try {
                    const r = await runScenario(name, n);
                    allResults.push(r);
                    console.log(`done  [total gas: ${r.gas.total.toLocaleString()}]`);
                } catch (err) {
                    console.log(`FAILED: ${err.message}`);
                }
            }
        }

        // Console tables
        console.log("\n\n═══ GAS PER PHASE ═══");
        for (const name of Object.keys(CONTRACT_BATCHES)) {
            const rows = allResults.filter(r => r.contract === name);
            if (!rows.length) continue;
            console.log(`\n${name}`);
            console.table(rows.map(r => ({
                tickets: r.tickets,
                buy: r.gas.buy.toLocaleString(),
                close: r.gas.close.toLocaleString(),
                commit: r.gas.commit.toLocaleString(),
                fulfill: r.gas.fulfill.toLocaleString(),
                claim: r.gas.claim.toLocaleString(),
                total: r.gas.total.toLocaleString(),
                "ms": r.timing.total.toFixed(1),
            })));
        }

        // CSV
        const header = "contract,tickets,buy,close,commit,fulfill,claim,total,total_required,durationMs";
        const lines = allResults.map(r =>
            [r.contract, r.tickets,
            r.gas.buy, r.gas.close, r.gas.commit,
            r.gas.fulfill, r.gas.claim, r.gas.total, r.gas.total_required,
            r.timing.total.toFixed(3)].join(",")
        );
        fs.writeFileSync("data/raw/gas_comparison.csv", [header, ...lines].join("\n"));
        console.log("\n✅  gas_comparison.csv written");
    });
});