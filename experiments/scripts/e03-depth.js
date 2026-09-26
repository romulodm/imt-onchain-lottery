"use strict";
/**
 * E3 — Sensitivity to tree depth D.
 *
 * D fixes both the capacity (2^D insertions) and the inclusion-proof length
 * (D hashes), so it is a sizing decision with a cost on both sides: an
 * oversized tree makes every claim more expensive for the participant, an
 * undersized one caps the round.
 *
 * Output: data/raw/depth.csv
 */
const { ethers } = require("hardhat");
const { writeCsv, stats } = require("./_common");
const { leafOf, buildTree } = require("../../test/helpers/imt");

const DEPTHS = [16, 20, 24, 28, 32];
const INSERTIONS = 64;

async function main() {
    const [owner] = await ethers.getSigners();
    const H = await ethers.getContractFactory("IMTHarness");
    const rows = [];

    for (const depth of DEPTHS) {
        const h = await H.deploy(depth, 1);
        await h.waitForDeployment();
        const deployGas = (
            await ethers.provider.getTransactionReceipt(
                h.deploymentTransaction().hash
            )
        ).gasUsed;

        const code = await ethers.provider.getCode(await h.getAddress());
        const bytecodeBytes = (code.length - 2) / 2;

        const domainId = await h.domainId();
        const leaves = [];
        const insertGas = [];

        for (let i = 0; i < INSERTIONS; i++) {
            const leaf = leafOf(domainId, i, i, owner.address);
            leaves.push(leaf);
            const rec = await (await h.insert(leaf)).wait();
            insertGas.push(Number(rec.gasUsed));
        }

        const target = 0;
        const { root, proof } = buildTree(leaves, target, depth);
        const onChain = await h.imtRoot();
        if (root !== onChain) throw new Error(`root mismatch at depth ${depth}`);

        const vRec = await (await h.verifyTx(proof, target, leaves[target])).wait();

        const s = stats(insertGas);
        rows.push([depth, "deploy", Number(deployGas), 0, bytecodeBytes]);
        rows.push([depth, "insert_mean", Math.round(s.mean), 0, bytecodeBytes]);
        rows.push([depth, "insert_median", s.median, 0, bytecodeBytes]);
        rows.push([depth, "insert_p99", s.p99, 0, bytecodeBytes]);
        rows.push([depth, "insert_max", s.max, 0, bytecodeBytes]);
        rows.push([depth, "verify", Number(vRec.gasUsed), proof.length, bytecodeBytes]);

        console.log(
            `  D=${depth}  deploy=${deployGas}  insert(mean)=${Math.round(
                s.mean
            )}  verify=${vRec.gasUsed}  proof=${proof.length}`
        );
    }

    writeCsv("depth.csv", ["depth", "operation", "gas", "proof_length", "bytecode_bytes"], rows);
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
