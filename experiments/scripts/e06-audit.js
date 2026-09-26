"use strict";
/**
 * E6 — O custo de EXERCER a verificação (QP3).
 *
 * Um auditor precisa (a) recuperar os eventos IMTLeafInserted e (b) derivar a
 * raiz a partir das folhas em ordem, conferindo-a com imtRoot(). O experimento
 * separa as duas partes, porque elas têm estatuto diferente:
 *
 * (b) RECONSTRUÇÃO — medida, para 10^3 a 10^6 folhas, com duas
 *     implementações do verificador:
 *       nivel        materializa todas as folhas e cada nível (memória O(n));
 *       incremental  consome as folhas uma a uma e guarda D nós (memória O(D)).
 *     Cada ponto é repetido REPS vezes em processos separados; reportamos
 *     mediana, mínimo e máximo. Memória e tempo vêm de passagens distintas
 *     (ver e06-reconstruct-worker.js). A raiz das duas implementações tem de
 *     coincidir, senão o script aborta.
 *
 * (a) RECUPERAÇÃO — medida contra o nó Hardhat LOCAL num registro real de
 *     ONCHAIN_LEAVES folhas, com a auditoria concluída (raiz reconstruída a
 *     partir dos logs igual a imtRoot()). Para tamanhos maiores é PROJETADA a
 *     partir do custo por evento medido, com a densidade de eventos por bloco
 *     como parâmetro explícito (EVENTS_PER_BLOCK; o automine do Hardhat produz
 *     1). Nenhum provedor público foi medido: latência, limites de taxa e de
 *     resultados por chamada de provedores reais ficam fora desta medição.
 *
 * Saídas: data/raw/audit.csv (reconstrução) e data/raw/audit_retrieval.csv.
 */
const { ethers } = require("hardhat");
const { execFileSync } = require("child_process");
const path = require("path");
const { writeCsv } = require("./_common");
const { leafOf, buildTree } = require("../../test/helpers/imt");

const ONCHAIN_LEAVES = Number(process.env.E6_ONCHAIN || 1024);
const SIZES = (process.env.E6_SIZES || "1000,10000,100000,1000000").split(",").map(Number);
const REPS = Number(process.env.E6_REPS || 5);
const EVENTS_PER_BLOCK = Number(process.env.E6_EVENTS_PER_BLOCK || 1);
const ALGORITHMS = ["nivel", "incremental"];
const WORKER = path.join(__dirname, "e06-reconstruct-worker.js");

// Perfis de acesso definidos APENAS pelo tamanho de página, em blocos, que o
// provedor concede em eth_getLogs. São hipóteses de configuração, não
// provedores medidos.
const PROFILES = [
    { name: "servidor", pageBlocks: 100000 },
    { name: "cliente_leve", pageBlocks: 2000 },
    { name: "navegador", pageBlocks: 500 },
];

const median = (xs) => {
    const s = [...xs].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const r3 = (x) => Math.round(x * 1000) / 1000;
const r1 = (x) => Math.round(x * 10) / 10;

function runWorker(algorithm, n, mode) {
    const out = execFileSync(process.execPath, ["--expose-gc", WORKER, algorithm, String(n), mode],
        { encoding: "utf8", maxBuffer: 1 << 20 });
    return JSON.parse(out.trim().split("\n").pop());
}

async function measureRetrieval(address, fromBlock, toBlock, pageBlocks, topic) {
    let rpcCalls = 0, bytes = 0, events = 0;
    const t0 = performance.now();
    for (let from = fromBlock; from <= toBlock; from += pageBlocks) {
        const to = Math.min(from + pageBlocks - 1, toBlock);
        const logs = await ethers.provider.getLogs({ address, topics: [topic], fromBlock: from, toBlock: to });
        rpcCalls += 1;
        events += logs.length;
        bytes += Buffer.byteLength(JSON.stringify(logs), "utf8");
    }
    return { rpcCalls, bytes, events, wall: (performance.now() - t0) / 1000 };
}

async function main() {
    // ── (b) Reconstrução ────────────────────────────────────────────────────
    const recon = [];
    for (const n of SIZES) {
        const roots = new Set();
        for (const algorithm of ALGORITHMS) {
            const mem = [], wall = [];
            for (let k = 0; k < REPS; k++) {
                const m = runWorker(algorithm, n, "mem");
                const t = runWorker(algorithm, n, "tempo");
                roots.add(m.root); roots.add(t.root);
                mem.push(m.peak_mb); wall.push(t.wall_s);
            }
            recon.push([algorithm, n, REPS,
                r1(median(mem)), r1(Math.min(...mem)), r1(Math.max(...mem)),
                r3(median(wall)), r3(Math.min(...wall)), r3(Math.max(...wall))]);
            console.log(`  ${algorithm.padEnd(11)} n=${String(n).padStart(7)}  ` +
                `memoria mediana=${r1(median(mem))} MB  tempo mediano=${r3(median(wall))} s  (${REPS} rep.)`);
        }
        if (roots.size !== 1) throw new Error(`raizes divergentes em n=${n}`);
    }
    writeCsv("audit.csv",
        ["algorithm", "leaves", "reps", "peak_mb_median", "peak_mb_min", "peak_mb_max",
         "wall_s_median", "wall_s_min", "wall_s_max"], recon);

    // ── (a) Recuperação ─────────────────────────────────────────────────────
    const [owner] = await ethers.getSigners();
    const H = await ethers.getContractFactory("IMTHarness");
    const h = await H.deploy(32, 1);
    await h.waitForDeployment();
    const address = await h.getAddress();
    const domainId = await h.domainId();
    const fromBlock = (await ethers.provider.getBlockNumber()) + 1;
    for (let i = 0; i < ONCHAIN_LEAVES; i++) await h.insert(leafOf(domainId, i, i, owner.address));
    const toBlock = await ethers.provider.getBlockNumber();
    const topic = h.interface.getEvent("IMTLeafInserted").topicHash;
    const onChainRoot = await h.imtRoot();

    // aquecimento: a primeira chamada paga JIT e conexão
    await measureRetrieval(address, fromBlock, toBlock, 100000, topic);

    const rows = [];
    for (const p of PROFILES) {
        const ret = await measureRetrieval(address, fromBlock, toBlock, p.pageBlocks, topic);
        const logs = await ethers.provider.getLogs({ address, topics: [topic], fromBlock, toBlock });
        const recovered = logs.map((l) => h.interface.parseLog(l).args)
            .sort((a, b) => Number(a.leafIndex) - Number(b.leafIndex)).map((a) => a.leaf);
        if (buildTree(recovered, null, 32).root !== onChainRoot) throw new Error("auditoria falhou");

        const eventsPerBlockMeasured = ret.events / (toBlock - fromBlock + 1);
        rows.push([p.name, p.pageBlocks, ONCHAIN_LEAVES, r3(eventsPerBlockMeasured), ret.rpcCalls,
            ret.bytes, r3(ret.wall), "medido (no Hardhat local)"]);
        const bytesPerEvent = ret.bytes / ret.events;
        const wallPerEvent = ret.wall / ret.events;
        for (const n of SIZES) {
            const blocks = Math.ceil(n / EVENTS_PER_BLOCK);
            rows.push([p.name, p.pageBlocks, n, EVENTS_PER_BLOCK, Math.ceil(blocks / p.pageBlocks),
                Math.round(bytesPerEvent * n), r3(wallPerEvent * n), "projetado"]);
        }
        console.log(`  ${p.name.padEnd(13)} recuperacao medida (${ONCHAIN_LEAVES} folhas): ` +
            `${ret.rpcCalls} chamadas, ${(ret.bytes / 1048576).toFixed(2)} MB, ${ret.wall.toFixed(3)} s, raiz confere`);
    }
    writeCsv("audit_retrieval.csv",
        ["profile", "page_blocks", "leaves", "events_per_block", "rpc_calls",
         "bytes_transferred", "wall_s", "measurement"], rows);
}

main().catch((e) => { console.error(e); process.exit(1); });
