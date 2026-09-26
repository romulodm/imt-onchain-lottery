"use strict";
/**
 * E2 — Efeito do otimizador do compilador.
 *
 * Reexecuta o estudo de caso 2 (1.000 bilhetes, 1 a 1.000 compradores) em cada
 * configuração de OPTIMIZER_RUNS e junta os resultados em data/raw/optimizer.csv.
 * Por compra, reporta a inclinação de mínimos quadrados de `buy` contra o
 * número de compras, que é a métrica de sobrecusto da Seção 5.2.
 *
 * O benchmark sempre grava data/raw/gas_buyers.csv; por isso a configuração 0
 * (a de referência do artigo) roda por ÚLTIMO, deixando gas_buyers.csv e os
 * artefatos compilados no estado sem otimizador.
 *
 * Uso: node experiments/scripts/e02-optimizer.js   (ou npm run exp:optimizer)
 */
const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { writeCsv, RAW } = require("./_common");

const RUNS = (process.env.E2_RUNS || "200,1000,10000,0").split(",").map(Number);
const ROOT = path.join(__dirname, "..", "..");

function readCsv(file) {
    const [head, ...lines] = fs.readFileSync(file, "utf8").trim().split("\n");
    const cols = head.split(",");
    return lines.map((l) => Object.fromEntries(l.split(",").map((v, i) => [cols[i], v])));
}

function slope(rows, contract) {
    const pts = rows.filter((r) => r.contract === contract).map((r) => [Number(r.buyers), Number(r.buy)]);
    const n = pts.length;
    const sx = pts.reduce((a, p) => a + p[0], 0), sy = pts.reduce((a, p) => a + p[1], 0);
    const sxx = pts.reduce((a, p) => a + p[0] * p[0], 0), sxy = pts.reduce((a, p) => a + p[0] * p[1], 0);
    return (n * sxy - sx * sy) / (n * sxx - sx * sx);
}

const out = [];
let header = null;
for (const runs of RUNS) {
    console.log(`\n== OPTIMIZER_RUNS=${runs}`);
    const env = { ...process.env, OPTIMIZER_RUNS: String(runs), REPORT_GAS: "false" };
    execSync("npx hardhat compile --force", { cwd: ROOT, env, stdio: "inherit" });
    execSync("npx hardhat test test/benchmarks/BenchmarkBuyers.js", { cwd: ROOT, env, stdio: "inherit" });
    const rows = readCsv(path.join(RAW, "gas_buyers.csv"));
    header = header || Object.keys(rows[0]);
    for (const r of rows) out.push([runs, ...header.map((k) => r[k])]);

    const base = slope(rows, "Lottery"), cg = slope(rows, "LotteryIMT");
    console.log(`   por compra: base=${Math.round(base)}  IMT=${Math.round(cg)}  ` +
        `sobrecusto=${Math.round(cg - base)} (${((cg - base) / base * 100).toFixed(1)}%)`);
}
writeCsv("optimizer.csv", ["optimizer_runs", ...header], out);
