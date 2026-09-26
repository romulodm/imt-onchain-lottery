"use strict";
/**
 * E9 — Economic viability: when does the guarantee disappear into the budget?
 *
 * QP2 is a decision, not a metric, so the output is a threshold rather than a
 * gas figure: below which ticket price does the integrity overhead stop being
 * affordable?
 *
 * SCOPE. E1 (public layer-2 deployment) has not been executed, so this is a
 * SENSITIVITY ANALYSIS over gas-price regimes, not a measurement of named
 * networks. The gas figures are measured; the price of gas is a parameter
 * swept across the range that separates layer 1 from layer 2 in practice.
 * Naming networks here would attach measured-looking numbers to prices nobody
 * measured.
 *
 * Output: data/raw/economics.csv
 */
const fs = require("fs");
const path = require("path");
const { writeCsv } = require("./_common");

const ETH_USD = Number(process.env.E9_ETH_USD || 3000);
const BUYERS = Number(process.env.E9_BUYERS || 1000);
const THRESHOLD = 0.01; // 1% of revenue

const GAS_REGIMES = [0.001, 0.01, 0.1, 1, 10, 30];
const TICKET_PRICES = [0.01, 0.05, 0.1, 0.5, 1, 5, 10, 50, 100];

function readCsv(name) {
    const file = path.join(__dirname, "..", "..", "data", "raw", name);
    const [head, ...lines] = fs.readFileSync(file, "utf8").trim().split("\n");
    const cols = head.split(",");
    return lines.map((l) => Object.fromEntries(l.split(",").map((v, i) => [cols[i], v])));
}

/** Least-squares slope of `buy` against buyer count. */
function marginal(rows, contract) {
    const pts = rows
        .filter((r) => r.contract === contract)
        .map((r) => [Number(r.buyers), Number(r.buy)]);
    const n = pts.length;
    const sx = pts.reduce((a, p) => a + p[0], 0);
    const sy = pts.reduce((a, p) => a + p[1], 0);
    const sxx = pts.reduce((a, p) => a + p[0] * p[0], 0);
    const sxy = pts.reduce((a, p) => a + p[0] * p[1], 0);
    return (n * sxy - sx * sy) / (n * sxx - sx * sx);
}

function main() {
    const buyers = readCsv("gas_buyers.csv");
    const deploy = readCsv("deployment.csv");

    const overheadPerPurchase =
        marginal(buyers, "LotteryIMT") - marginal(buyers, "Lottery");
    const g = (name) => Number(deploy.find((d) => d.contract === name).deploy_gas);
    const deployOverhead = g("LotteryIMT") - g("Lottery");

    console.log(`  sobrecusto por compra : ${Math.round(overheadPerPurchase).toLocaleString()} gas`);
    console.log(`  sobrecusto de implantacao: ${deployOverhead.toLocaleString()} gas`);
    console.log(`  ETH assumido: US$ ${ETH_USD}   compradores: ${BUYERS}   limiar: ${THRESHOLD * 100}%\n`);

    const usd = (gas, gwei) => (gas * gwei * 1e-9) * ETH_USD;
    const rows = [];
    const thresholds = [];

    for (const gwei of GAS_REGIMES) {
        const overheadUsd = usd(overheadPerPurchase * BUYERS, gwei);
        const deployUsd = usd(deployOverhead, gwei);
        let threshold = null;

        for (const price of TICKET_PRICES) {
            const revenue = price * BUYERS;
            const ratio = (overheadUsd + deployUsd) / revenue;
            rows.push([
                gwei, ETH_USD, price, BUYERS,
                overheadUsd.toFixed(4), revenue.toFixed(2),
                ratio.toFixed(6), (deployUsd / BUYERS).toFixed(6),
            ]);
            if (threshold === null && ratio <= THRESHOLD) threshold = price;
        }

        // exact threshold price: ratio(p) = overhead_total / (p * BUYERS) = THRESHOLD
        const exact = (overheadUsd + deployUsd) / (THRESHOLD * BUYERS);
        thresholds.push([gwei, exact]);
        console.log(
            `  ${String(gwei).padStart(6)} gwei -> sobrecusto total US$ ${(overheadUsd + deployUsd)
                .toFixed(2)
                .padStart(9)}   preco minimo de bilhete US$ ${exact.toFixed(4)}`
        );
    }

    writeCsv(
        "economics.csv",
        ["gas_price_gwei", "eth_usd", "ticket_price_usd", "buyers",
         "overhead_usd", "revenue_usd", "overhead_ratio", "deploy_amortized_usd"],
        rows
    );
    writeCsv(
        "economics_threshold.csv",
        ["gas_price_gwei", "min_ticket_price_usd"],
        thresholds.map(([g2, t]) => [g2, t.toFixed(6)])
    );
}

main();
