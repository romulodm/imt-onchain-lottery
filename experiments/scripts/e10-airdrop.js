"use strict";
/**
 * E10 — The core instantiated in a second domain.
 *
 * The claim under test is not that airdrops are interesting; it is that
 * adapting the on-chain IMT to a new domain costs a leaf schema and an eligibility
 * rule, and nothing else. AirdropIMT reuses IncrementalMerkleTree
 * unchanged, so any cost difference here is domain logic, not mechanism.
 *
 * Output: data/raw/airdrop.csv
 */
const { ethers } = require("hardhat");
const { writeCsv, stats } = require("./_common");
const { allocationLeafOf, buildTree } = require("../../test/helpers/imt");

const RECIPIENTS = Number(process.env.E10_RECIPIENTS || 64);

async function main() {
    const signers = await ethers.getSigners();
    const operator = signers[0];

    const F = await ethers.getContractFactory("AirdropIMT");
    const a = await F.deploy(32, 1, operator.address);
    await a.waitForDeployment();
    const deployRec = await ethers.provider.getTransactionReceipt(
        a.deploymentTransaction().hash
    );

    const domainId = await a.domainId();
    const amount = ethers.parseEther("0.001");

    const leaves = [];
    const registerGas = [];
    for (let i = 0; i < RECIPIENTS; i++) {
        const account = signers[(i % (signers.length - 1)) + 1].address;
        leaves.push(allocationLeafOf(domainId, account, amount));
        const rec = await (await a.register(account, amount)).wait();
        registerGas.push(Number(rec.gasUsed));
    }

    await (await a.closeRegistration()).wait();
    await operator.sendTransaction({
        to: await a.getAddress(),
        value: amount * BigInt(RECIPIENTS),
    });

    // off-chain root must equal the derived root, exactly as in the lottery
    const { root, proof } = buildTree(leaves, 0, 32);
    if (root !== (await a.imtRoot())) throw new Error("airdrop root mismatch");

    const claimAccount = signers[1].address;
    const claimRec = await (await a.claim(claimAccount, amount, 0, proof)).wait();

    const s = stats(registerGas);
    const rows = [
        ["deploy", RECIPIENTS, Number(deployRec.gasUsed)],
        ["register_mean", RECIPIENTS, Math.round(s.mean)],
        ["register_median", RECIPIENTS, s.median],
        ["register_p99", RECIPIENTS, s.p99],
        ["register_max", RECIPIENTS, s.max],
        ["claim", RECIPIENTS, Number(claimRec.gasUsed)],
    ];

    console.log(`  deploy=${deployRec.gasUsed}  register(mean)=${Math.round(s.mean)}  claim=${claimRec.gasUsed}`);
    console.log(`  raiz off-chain confere com a raiz derivada on-chain: sim`);

    writeCsv("airdrop.csv", ["operation", "recipients", "gas"], rows);
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
