const { ethers } = require("hardhat");
const fs = require("fs");

// ─────────────────────────────────────────────────────────────────────────────
// IMT helpers — mesma lógica do benchmark original
// ─────────────────────────────────────────────────────────────────────────────

const { keccak256 } = ethers;

// ADR-0001: leaves are bound to chain, contract and round. Set from the
// deployed instance before any leaf is reconstructed off-chain.
let DOMAIN_ID = ethers.ZeroHash;


const ZERO_LEAF = "0x290decd9548b62a8d60345a988386fc84ba6bc95484008f6362f93160ef3e563";
const IMT_DEPTH = 32;

function buildIMTZeros() {
    const zeros = [ZERO_LEAF];
    for (let i = 1; i < IMT_DEPTH; i++) {
        zeros.push(keccak256(ethers.concat([
            ethers.getBytes(zeros[i - 1]),
            ethers.getBytes(zeros[i - 1]),
        ])));
    }
    return zeros;
}
const IMT_ZEROS = buildIMTZeros();

function imtBuildAndProve(leaves, targetIdx) {
    const sparse = new Map();
    const set = (l, i, v) => sparse.set(`${l}:${i}`, v);
    const get = (l, i) => sparse.get(`${l}:${i}`) ?? IMT_ZEROS[l];
    for (let i = 0; i < leaves.length; i++) set(0, i, leaves[i]);
    for (let level = 0; level < IMT_DEPTH - 1; level++) {
        const parents = new Set();
        for (const key of sparse.keys()) {
            const [l, i] = key.split(":").map(Number);
            if (l === level) parents.add(Math.floor(i / 2));
        }
        for (const parent of parents) {
            set(level + 1, parent, keccak256(ethers.concat([
                ethers.getBytes(get(level, parent * 2)),
                ethers.getBytes(get(level, parent * 2 + 1)),
            ])));
        }
    }
    const proof = [];
    let idx = targetIdx;
    for (let level = 0; level < IMT_DEPTH; level++) {
        proof.push(get(level, idx % 2 === 0 ? idx + 1 : idx - 1));
        idx = Math.floor(idx / 2);
    }
    let node = leaves[targetIdx];
    let pos = targetIdx;
    for (let i = 0; i < IMT_DEPTH; i++) {
        node = pos % 2 === 0
            ? keccak256(ethers.concat([ethers.getBytes(node), ethers.getBytes(proof[i])]))
            : keccak256(ethers.concat([ethers.getBytes(proof[i]), ethers.getBytes(node)]));
        pos = Math.floor(pos / 2);
    }
    return { proof, root: node };
}

function imtLeaf(startIndex, endIndex, account) {
    return keccak256(ethers.solidityPacked(
        ["bytes32", "uint256", "uint256", "address"],
        [DOMAIN_ID, startIndex, endIndex, account]
    ));
}

function buildSortedRangeTree(ranges) {
    const { MerkleTree } = require("merkletreejs");
    const keccak256js = require("keccak256");
    const leaves = ranges.map(r =>
        ethers.keccak256(ethers.solidityPacked(
            ["uint256", "uint256", "address"],
            [r.start, r.end, r.account]
        ))
    );
    const bufs = leaves.map(l => Buffer.from(l.slice(2), "hex"));
    const tree = new MerkleTree(bufs, keccak256js, { sortPairs: true });
    return { tree, leaves, bufs };
}

// ─────────────────────────────────────────────────────────────────────────────
// Estudo de caso 2: 1.000 bilhetes fixos, N compradores (1 bilhete cada)
// ─────────────────────────────────────────────────────────────────────────────

describe("Gas Benchmark — Buyers (Estudo de Caso 2)", function () {
    let owner, signers;
    let vrf, subId;

    const BASE_FEE = ethers.parseEther("0.25");
    const GAS_PRICE = 1e9;
    const TICKET_PRICE = ethers.parseEther("0.0001");
    const FEE_PERCENT = 5;
    const KEY_HASH = ethers.keccak256(ethers.toUtf8Bytes("key-hash"));
    const TOTAL_TICKETS = 1000;

    // Número de compradores a testar (cada um compra 1 bilhete)
    // Array/Indexed param não é afetado pelo número de compradores, só por bilhetes
    const BUYER_COUNTS_MERKLE = [1, 2, 5, 10, 20, 50, 100, 177, 250, 500, 1000];
    const BUYER_COUNTS_HEAVY = [1, 2, 5, 10, 20, 50, 100, 177, 250, 500, 1000];

    before(async () => {
        signers = await ethers.getSigners();
        owner = signers[0];

        const VRFMock = await ethers.getContractFactory("VRFMockV2_5");
        vrf = await VRFMock.deploy(BASE_FEE, GAS_PRICE, -1);
        await vrf.waitForDeployment();

        const tx = await vrf.createSubscription();
        const receipt = await tx.wait();
        subId = receipt.logs[0].args.subId;
        await vrf.fundSubscription(subId, ethers.parseEther("100"));
    });

    async function deploy(name) {
        const F = await ethers.getContractFactory(name);
        const c = await F.deploy(
            FEE_PERCENT, TICKET_PRICE, 0, 0,
            await vrf.getAddress(), KEY_HASH, subId, owner.address
        );
        await c.waitForDeployment();
        await vrf.addConsumer(subId, await c.getAddress());
        return c;
    }

    async function runScenario(contractName, numBuyers) {
        // Distribui 1000 bilhetes entre numBuyers compradores (distribuição uniforme)
        const contract = await deploy(contractName);
        const addr = await contract.getAddress();
        const buyerSigners = signers.slice(1, numBuyers + 1);

        // Calcula quantos bilhetes cada comprador recebe
        const ticketsPerBuyer = Math.floor(TOTAL_TICKETS / numBuyers);
        const remainder = TOTAL_TICKETS % numBuyers;

        const ranges = [];
        const buyReceipts = [];
        let cursor = 0;

        for (let i = 0; i < numBuyers; i++) {
            const count = ticketsPerBuyer + (i < remainder ? 1 : 0);
            const buyer = buyerSigners[i];
            const start = cursor;
            const end = cursor + count - 1;
            cursor += count;

            const tx = await contract.connect(buyer).buyTickets(count, {
                value: TICKET_PRICE * BigInt(count),
            });
            buyReceipts.push(await tx.wait());
            ranges.push({ start, end, account: buyer.address });
        }

        // Close
        const closeTx = await contract.connect(owner).closeLottery();
        const closeRec = await closeTx.wait();

        // Commit root
        let commitRoot = ethers.ZeroHash;
        let sortedTree, sortedLeaves;

        if (contractName === "Lottery") {
            ({ tree: sortedTree, leaves: sortedLeaves } = buildSortedRangeTree(ranges));
            commitRoot = sortedTree.getHexRoot();
        } else if (contractName === "LotteryIMT") {
            DOMAIN_ID = await contract.domainId();
            commitRoot = await contract.imtRoot();
        }

        const commitTx = await contract.connect(owner).commitMerkleRoot(commitRoot);
        const commitRec = await commitTx.wait();

        // VRF fulfill
        const requestId = await contract.randomRequestId();
        const fulfillTx = await vrf.fulfillRandomWords(requestId, addr);
        const fulfillRec = await fulfillTx.wait();

        // Claim
        const winnerIdx = Number(await contract.winnerIndex());
        const winRange = ranges.find(r => winnerIdx >= r.start && winnerIdx <= r.end);
        const winnerSigner = buyerSigners[ranges.indexOf(winRange)];
        let claimTx;

        if (contractName === "Lottery") {
            const leafIdx = ranges.indexOf(winRange);
            const leafBuf = Buffer.from(sortedLeaves[leafIdx].slice(2), "hex");
            const proof = sortedTree.getHexProof(leafBuf);
            claimTx = await contract.connect(winnerSigner)
                .claimPrize(winRange.start, winRange.end, winnerSigner.address, proof);

        } else if (contractName === "LotteryIMT") {
            const imtLeaves = ranges.map(r => imtLeaf(r.start, r.end, r.account));
            const winLeafIdx = ranges.indexOf(winRange);
            const { proof } = imtBuildAndProve(imtLeaves, winLeafIdx);
            claimTx = await contract.connect(winnerSigner)
                .claimPrize(winRange.start, winRange.end, winnerSigner.address, winLeafIdx, proof);

        } else {
            claimTx = await contract.connect(winnerSigner)
                .claimPrize(winnerIdx, winnerSigner.address, []);
        }

        const claimRec = await claimTx.wait();

        const buyGas = buyReceipts.reduce((a, r) => a + r.gasUsed, 0n);
        const totalGas = buyGas + closeRec.gasUsed + commitRec.gasUsed
            + fulfillRec.gasUsed + claimRec.gasUsed;

        return {
            contract: contractName,
            buyers: numBuyers,
            tickets: TOTAL_TICKETS,
            gas: {
                buy: Number(buyGas),
                close: Number(closeRec.gasUsed),
                commit: Number(commitRec.gasUsed),
                fulfill: Number(fulfillRec.gasUsed),
                claim: Number(claimRec.gasUsed),
                total: Number(totalGas),
                // LotteryIMT: commitMerkleRoot is optional publication, not a
                // precondition for claiming, so the cycle a round actually needs
                // excludes it. For the baselines the commit is required.
                total_required: Number(totalGas) - (contractName === "LotteryIMT" ? Number(commitRec.gasUsed) : 0),
            },
        };
    }

    it("benchmark compradores e exporta CSV", async function () {
        this.timeout(0);
        const allResults = [];

        const CONTRACTS = {
            "Lottery": BUYER_COUNTS_MERKLE,
            "LotteryIMT": BUYER_COUNTS_MERKLE,
            "LotteryArray": BUYER_COUNTS_HEAVY,
            "LotteryIndexed": BUYER_COUNTS_HEAVY,
        };

        for (const [name, counts] of Object.entries(CONTRACTS)) {
            console.log(`\n▶ ${name}`);
            for (const n of counts) {
                // Precisa de signers suficientes (1 owner + N buyers)
                if (n + 1 > signers.length) {
                    console.log(`  → ${n} buyers: SKIP (adicione mais contas no hardhat.config)`);
                    continue;
                }
                process.stdout.write(`  → ${String(n).padStart(5)} buyers ... `);
                try {
                    const r = await runScenario(name, n);
                    allResults.push(r);
                    console.log(`done  [total: ${r.gas.total.toLocaleString()}]`);
                } catch (err) {
                    console.log(`ERRO: ${err.message}`);
                }
            }
        }

        const header = "contract,buyers,tickets,buy,close,commit,fulfill,claim,total,total_required";
        const lines = allResults.map(r =>
            [r.contract, r.buyers, r.tickets,
            r.gas.buy, r.gas.close, r.gas.commit,
            r.gas.fulfill, r.gas.claim, r.gas.total, r.gas.total_required].join(",")
        );
        fs.writeFileSync("data/raw/gas_buyers.csv", [header, ...lines].join("\n"));
        console.log("\n✅  gas_buyers.csv escrito");
    });
});