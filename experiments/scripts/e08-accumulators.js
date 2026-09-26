"use strict";
/**
 * E8 — Where the ~16k/purchase overhead sits among on-chain accumulators.
 *
 * Two measured rows (this artifact) plus published figures for comparable
 * on-chain IMTs. The hash chain is the lower bound on insertion cost and the
 * upper bound on verification cost: it is what the on-chain IMT would be if
 * inclusion proofs did not have to be cheap.
 *
 * Output: data/raw/accumulators.csv
 */
const { ethers } = require("hardhat");
const { writeCsv, stats } = require("./_common");
const { leafOf, buildTree } = require("../../test/helpers/imt");

// Same N for both structures, so the insertion ratio compares like with like.
// The mean over the first insertions includes the zero-to-nonzero writes of
// fresh slots; 4,096 dilutes them, as in E5.
const SIZES = (process.env.E8_SIZES || "64,4096").split(",").map(Number);

async function main() {
    const [owner] = await ethers.getSigners();
    const rows = [];

    for (const N of SIZES) {
        // ── IMT (this work) ──────────────────────────────────────────────────
        const H = await ethers.getContractFactory("IMTHarness");
        const h = await H.deploy(32, 1);
        await h.waitForDeployment();
        const hDomain = await h.domainId();
        const leaves = [];
        const imtInsert = [];
        for (let i = 0; i < N; i++) {
            const leaf = leafOf(hDomain, i, i, owner.address);
            leaves.push(leaf);
            imtInsert.push(Number((await (await h.insert(leaf)).wait()).gasUsed));
        }
        const { proof } = buildTree(leaves, 0, 32);
        const imtVerify = Number((await (await h.verifyTx(proof, 0, leaves[0])).wait()).gasUsed);
        const imtStats = stats(imtInsert);

        // ── Hash chain ───────────────────────────────────────────────────────
        const C = await ethers.getContractFactory("HashChainAccumulator");
        const c = await C.deploy(1);
        await c.waitForDeployment();
        const chainInsert = [];
        const chainLeaves = [];
        for (let i = 0; i < N; i++) {
            chainInsert.push(Number((await (await c.insertRange(i, i, owner.address)).wait()).gasUsed));
            chainLeaves.push(await c.leafOf(i, i, owner.address));
        }
        const replay = await c.verifyByReplay.estimateGas(chainLeaves, 0);
        const chainStats = stats(chainInsert);

        rows.push(["IMT D=32 (este trabalho)", N, Math.round(imtStats.mean), imtVerify,
            "O(D) branches", "medido", "0.8.28 / otimizador desligado"]);
        rows.push(["cadeia de hash", N, Math.round(chainStats.mean), Number(replay),
            "1 slot", "medido", "0.8.28 / otimizador desligado"]);

        console.log(`  N=${N}`);
        console.log(`    IMT       insert(mean)=${Math.round(imtStats.mean)}  verify=${imtVerify}`);
        console.log(`    cadeia    insert(mean)=${Math.round(chainStats.mean)}  replay=${replay}`);
        console.log(`    razao insercao: ${(imtStats.mean / chainStats.mean).toFixed(3)}x  ` +
            `razao verificacao: ${(Number(replay) / imtVerify).toFixed(2)}x`);
    }

    // ── Published reference points ───────────────────────────────────────────
    // Reported insertion costs for comparable on-chain incremental Merkle
    // trees. Configurations differ; the column is kept so the comparison is
    // not presented as like-for-like.
    rows.push(["Tornado Cash MerkleTreeWithHistory (D=20)", "~", "~", "~", "O(D) filledSubtrees", "publicado", "ver nota da tabela"]);
    rows.push(["Semaphore IncrementalBinaryTree (D=20)", "~", "~", "~", "O(D)", "publicado", "ver nota da tabela"]);

    writeCsv(
        "accumulators.csv",
        ["structure", "n", "insert_gas_mean", "proof_gas", "state", "measurement", "config"],
        rows
    );
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
