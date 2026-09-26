"use strict";
const fs = require("fs");
const path = require("path");

const RAW = path.join(__dirname, "..", "..", "data", "raw");

function writeCsv(name, header, rows) {
    fs.mkdirSync(RAW, { recursive: true });
    const file = path.join(RAW, name);
    const body = [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
    fs.writeFileSync(file, body + "\n");
    console.log(`  -> data/raw/${name}  (${rows.length} linhas)`);
    return file;
}

const stats = (xs) => {
    const s = [...xs].sort((a, b) => a - b);
    const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
    return {
        n: s.length,
        mean: s.reduce((a, b) => a + b, 0) / s.length,
        median: q(0.5),
        p99: q(0.99),
        max: s[s.length - 1],
        min: s[0],
    };
};

module.exports = { writeCsv, stats, RAW };
