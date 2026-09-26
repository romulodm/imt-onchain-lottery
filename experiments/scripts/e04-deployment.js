"use strict";
/**
 * E4 — Deployment cost of every variant.
 *
 * Paid once per round, so it is diluted in a large lottery and dominant in a
 * small one. Feeds the amortisation term of E9.
 *
 * Output: data/raw/deployment.csv
 */
const { ethers } = require("hardhat");
const { writeCsv } = require("./_common");

const OPT = process.env.OPTIMIZER_RUNS || "0";
const NAMES = [
    "Lottery",
    "LotteryIMT",
    "LotteryArray",
    "LotteryIndexed",
    "LotteryMerkle",
];

async function main() {
    const [owner] = await ethers.getSigners();

    const VRFMock = await ethers.getContractFactory("VRFMockV2_5");
    const vrf = await VRFMock.deploy(ethers.parseEther("0.25"), 1e9, -1);
    await vrf.waitForDeployment();
    const sub = await (await vrf.createSubscription()).wait();
    const subId = sub.logs[0].args.subId;
    await vrf.fundSubscription(subId, ethers.parseEther("100"));

    const args = [
        5,
        ethers.parseEther("0.0001"),
        0,
        0,
        await vrf.getAddress(),
        ethers.keccak256(ethers.toUtf8Bytes("key-hash")),
        subId,
        owner.address,
    ];

    const rows = [];
    for (const name of NAMES) {
        const F = await ethers.getContractFactory(name);
        const c = await F.deploy(...args);
        await c.waitForDeployment();
        const rec = await ethers.provider.getTransactionReceipt(
            c.deploymentTransaction().hash
        );
        const code = await ethers.provider.getCode(await c.getAddress());
        const bytes = (code.length - 2) / 2;
        rows.push([name, OPT, Number(rec.gasUsed), bytes]);
        console.log(`  ${name.padEnd(20)} deploy=${rec.gasUsed}  bytecode=${bytes}B`);
    }

    writeCsv("deployment.csv", ["contract", "optimizer_runs", "deploy_gas", "bytecode_bytes"], rows);
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
