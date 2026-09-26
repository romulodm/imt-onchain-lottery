"use strict";
/**
 * Núcleo off-chain da IMT, sem dependência de Hardhat.
 *
 * Duas formas de derivar a raiz a partir das folhas em ordem de inserção:
 *
 *   buildTreeBuffers   nível por nível: materializa todas as folhas e cada
 *                      nível intermediário. Memória O(n).
 *   streamRootAndProof incremental: consome as folhas uma a uma, como chegam
 *                      das páginas de eventos, e guarda apenas a fronteira de
 *                      D nós e os D irmãos da prova pedida. Memória O(D).
 *
 * As duas produzem a mesma raiz e a mesma prova que o contrato
 * (IncrementalMerkleTree.sol). E6 mede as duas para separar o custo inerente
 * à auditoria do custo de uma implementação particular do verificador.
 */
const keccak = require("keccak256");

const IMT_MAX_DEPTH = 32;

function buildZeros(depth = IMT_MAX_DEPTH) {
    const zeros = [keccak(Buffer.alloc(32))];
    for (let i = 1; i < depth; i++) {
        zeros.push(keccak(Buffer.concat([zeros[i - 1], zeros[i - 1]])));
    }
    return zeros;
}
const ZEROS = buildZeros(IMT_MAX_DEPTH);

const toBuf = (x) => (Buffer.isBuffer(x) ? x : Buffer.from(x.slice(2), "hex"));
const toHex = (buf) => "0x" + buf.toString("hex");
const h2 = (a, b) => keccak(Buffer.concat([a, b]));

/** Reconstrução nível por nível (memória O(n)). */
function buildTreeBuffers(leaves, targetIdx = null, depth = IMT_MAX_DEPTH, onLevel = null) {
    let level = leaves.map(toBuf);
    const proof = [];
    let idx = targetIdx;
    for (let d = 0; d < depth; d++) {
        if (targetIdx !== null) {
            const sib = idx ^ 1;
            proof.push(toHex(sib < level.length ? level[sib] : ZEROS[d]));
            idx >>= 1;
        }
        const next = [];
        for (let i = 0; i < level.length; i += 2) {
            next.push(h2(level[i], i + 1 < level.length ? level[i + 1] : ZEROS[d]));
        }
        if (onLevel) onLevel(); // os dois níveis ainda vivos: ponto de pico
        level = next.length > 0 ? next : [h2(ZEROS[d], ZEROS[d])];
    }
    return { root: toHex(level[0]), proof };
}

/**
 * Reconstrução incremental (memória O(D)), espelhando _imtInsert/_imtRoot.
 * `leaves` pode ser qualquer iterável, inclusive um gerador que lê páginas
 * de eventos sob demanda. Se `targetIdx` for dado, devolve também a prova.
 */
function streamRootAndProof(leaves, targetIdx = null, depth = IMT_MAX_DEPTH) {
    const branches = new Array(depth);
    const sib = targetIdx === null ? null : new Array(depth).fill(null);
    let count = 0;

    for (const raw of leaves) {
        let node = toBuf(raw);
        let index = count;
        for (let i = 0; i < depth; i++) {
            // `node` é o nó completo de índice `index` no nível i
            if (sib && index === ((targetIdx >> i) ^ 1)) sib[i] = node;
            if ((index & 1) === 0) {
                branches[i] = node;
                break;
            }
            node = h2(branches[i], node);
            index >>= 1;
            if (i === depth - 1) throw new Error("IMT: tree full");
        }
        count += 1;
    }

    // raiz, como _imtRoot: nó parcial da borda direita subindo com zeros
    let node = ZEROS[0];
    let index = count;
    for (let i = 0; i < depth; i++) {
        if (sib && sib[i] === null) {
            const s = (targetIdx >> i) ^ 1;
            // irmão ainda incompleto: é o nó parcial da borda, ou vazio
            sib[i] = s === index ? node : ZEROS[i];
        }
        node = (index & 1) === 1 ? h2(branches[i], node) : h2(node, ZEROS[i]);
        index >>= 1;
    }
    return { root: toHex(node), proof: sib ? sib.map(toHex) : [], count };
}

module.exports = { IMT_MAX_DEPTH, ZEROS, buildZeros, toBuf, toHex, buildTreeBuffers, streamRootAndProof };
