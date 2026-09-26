"use strict";
/**
 * E6, processo filho: uma reconstrução, um algoritmo, um tamanho.
 *
 * Rodar cada medição em processo próprio isola a memória (nada herdado de
 * medições anteriores nem do Hardhat) e permite repetir. A memória reportada
 * é o PICO da memória viva (heapUsed + external + arrayBuffers), amostrada
 * durante a reconstrução logo após uma coleta forçada (--expose-gc), de modo
 * que lixo ainda não coletado não conta. Não é a diferença de RSS, que
 * depende de quando o coletor decide rodar e não se repete entre execuções.
 *
 * Duas passagens separadas por medição, porque a coleta forçada que torna a
 * memória confiável distorce o tempo:
 *   modo `mem`:   coleta antes de cada amostra; reporta só a memória;
 *   modo `tempo`: sem coleta forçada; reporta só o tempo.
 *
 * Uso: node --expose-gc e06-reconstruct-worker.js <nivel|incremental> <n> <mem|tempo>
 * Saída: uma linha JSON em stdout.
 */
const keccak = require("keccak256");
const core = require("../../test/helpers/imt-core");

const [algorithm, nArg, mode = "mem"] = process.argv.slice(2);
const MEM = mode === "mem";
const n = Number(nArg);
const SAMPLE_EVERY = 8192;

const live = () => {
    const m = process.memoryUsage();
    return m.heapUsed + m.external + m.arrayBuffers;
};

// Folhas sintéticas de 32 bytes. O custo de reconstrução depende do número e
// da largura das folhas, não da pré-imagem. Geradas sob demanda, como chegam
// das páginas de eventos.
function* leaves(count) {
    const buf = Buffer.alloc(8);
    for (let i = 0; i < count; i++) {
        buf.writeUInt32BE(i, 4);
        yield keccak(buf);
        if (i % SAMPLE_EVERY === 0) sample();
    }
}

if (!global.gc) throw new Error("rode com --expose-gc");
global.gc();
const base = live();
let peak = base;
function sample() {
    if (!MEM) return;
    global.gc();
    const v = live();
    if (v > peak) peak = v;
}

const target = Math.floor(n / 2);
const t0 = performance.now();
let out;
if (algorithm === "nivel") {
    // precisa de todas as folhas antes de começar
    const all = Array.from(leaves(n));
    sample();
    out = core.buildTreeBuffers(all, target, 32, sample);
} else if (algorithm === "incremental") {
    out = core.streamRootAndProof(leaves(n), target, 32);
} else {
    throw new Error(`algoritmo desconhecido: ${algorithm}`);
}
sample();
const wall = (performance.now() - t0) / 1000;

process.stdout.write(JSON.stringify({
    algorithm, n, mode,
    wall_s: MEM ? null : wall,
    peak_mb: MEM ? (peak - base) / 1048576 : null,
    root: out.root,
    proof_len: out.proof.length,
}) + "\n");
