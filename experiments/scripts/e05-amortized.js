"use strict";
/**
 * E5 — Empirical amortised insertion cost.
 *
 * The structure is chosen for an amortised-constant insertion: the loop stops
 * at the first even index, so it touches k levels with probability 2^-k. This
 * confronts that claim with measured gas, and reports the tail, which is what
 * an operator has to provision as a gas limit.
 *
 * Output: data/raw/amortized.csv
 */
const { ethers } = require("hardhat");
const { writeCsv, stats } = require("./_common");
const { leafOf } = require("../../test/helpers/imt");

const N = Number(process.env.E5_INSERTIONS || 4096);

async function main() {
    const [owner] = await ethers.getSigners();
    const H = await ethers.getContractFactory("IMTHarness");
    const h = await H.deploy(32, 1);
    await h.waitForDeployment();
    const domainId = await h.domainId();

    const rows = [];
    const byLevel = new Map();

    for (let i = 0; i < N; i++) {
        const levels = Number(await h.levelsForNextInsertion());
        const rec = await (await h.insert(leafOf(domainId, i, i, owner.address))).wait();
        const gas = Number(rec.gasUsed);
        rows.push([i, levels, gas]);
        if (!byLevel.has(levels)) byLevel.set(levels, []);
        byLevel.get(levels).push(gas);
    }

    const s = stats(rows.map((r) => r[2]));
    console.log(`\n  n=${N}  media=${Math.round(s.mean)}  mediana=${s.median}  p99=${s.p99}  max=${s.max}`);
    console.log("\n  niveis  freq_obs    2^-k esperado   gas medio");
    for (const k of [...byLevel.keys()].sort((a, b) => a - b)) {
        const obs = byLevel.get(k).length / N;
        const exp = Math.pow(2, -k);
        const g = byLevel.get(k).reduce((a, b) => a + b, 0) / byLevel.get(k).length;
        console.log(
            `  ${String(k).padStart(5)}  ${obs.toFixed(5)}     ${exp.toFixed(5)}       ${Math.round(g)}`
        );
    }

    writeCsv("amortized.csv", ["insertion_index", "levels_updated", "gas"], rows);
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
