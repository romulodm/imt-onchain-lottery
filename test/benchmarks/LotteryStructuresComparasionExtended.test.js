const { expect } = require("chai");
const { ethers } = require("hardhat");
const { MerkleTree } = require("merkletreejs");
const keccak256 = require("keccak256");
const { performance } = require("perf_hooks");
const fs = require("fs");

describe("Lottery structure comparisons (Merkle vs Array vs Indexed)", function () {
    let owner, alice, bob;
    let vrfCoordinatorV2_5Mock;
    let subscriptionId;

    const BASE_FEE = ethers.parseEther("0.25");
    const GAS_PRICE_LINK = 1e9;
    const TICKET_PRICE = ethers.parseEther("0.0001");
    const FEE_PERCENT = 5;
    const KEY_HASH = ethers.keccak256(ethers.toUtf8Bytes("any-key-hash"));

    // ⚙️ Tamanhos de lote para o benchmark
    const TICKET_BATCHES = [5, 100, 500, 1000, 10000, 100000];

    before(async () => {
        [owner, alice, bob] = await ethers.getSigners();

        // Mock VRF Coordinator
        const VRFCoordinatorV2_5Mock = await ethers.getContractFactory("VRFMockV2_5");
        vrfCoordinatorV2_5Mock = await VRFCoordinatorV2_5Mock.deploy(BASE_FEE, GAS_PRICE_LINK, -1);
        await vrfCoordinatorV2_5Mock.waitForDeployment();

        const tx = await vrfCoordinatorV2_5Mock.createSubscription();
        const receipt = await tx.wait();
        subscriptionId = receipt.logs[0].args.subId;

        await vrfCoordinatorV2_5Mock.fundSubscription(subscriptionId, ethers.parseEther("50"));
    });

    // 🚀 Função genérica para deploy de qualquer contrato de loteria
    async function deployLottery(contractName) {
        const Factory = await ethers.getContractFactory(contractName);
        const contract = await Factory.deploy(
            FEE_PERCENT,
            TICKET_PRICE,
            0,
            0,
            await vrfCoordinatorV2_5Mock.getAddress(),
            KEY_HASH,
            subscriptionId,
            owner.address
        );
        await contract.waitForDeployment();
        await vrfCoordinatorV2_5Mock.addConsumer(subscriptionId, await contract.getAddress());
        return contract;
    }

    // 🎲 Executa um cenário completo
    async function runScenario(contractName, totalTickets) {
        const contract = await deployLottery(contractName);
        const contractAddress = await contract.getAddress();

        const buyers = [owner, alice, bob, ...(await ethers.getSigners()).slice(3, 15)];
        const receipts = [];
        const timeStart = performance.now();

        // 🎯 Define número de compradores reais (5–15 aleatórios)
        const numBuyers = Math.min(
            buyers.length,
            Math.floor(Math.random() * 10) + 5
        );

        let remainingTickets = totalTickets;
        let purchases = [];

        // 🎟️ Gera compras aleatórias
        for (let i = 0; i < numBuyers && remainingTickets > 0; i++) {
            const maxPerBuyer = Math.max(1, Math.floor(totalTickets * 0.1));
            const quantity =
                i === numBuyers - 1
                    ? remainingTickets // o último compra o resto
                    : Math.min(
                        remainingTickets,
                        Math.floor(Math.random() * maxPerBuyer) + 1
                    );

            purchases.push({ buyer: buyers[i], quantity });
            remainingTickets -= quantity;
        }

        // 💸 Cada comprador compra sua parte
        for (const { buyer, quantity } of purchases) {
            const tx = await contract.connect(buyer).buyTickets(quantity, {
                value: TICKET_PRICE * BigInt(quantity),
            });
            receipts.push(await tx.wait());
        }

        // 🔒 Fecha a loteria
        const closeTx = await contract.connect(owner).closeLottery();
        const closeReceipt = await closeTx.wait();

        // 🌳 Calcula Merkle root (apenas se for a versão Merkle)
        let root = ethers.ZeroHash;
        let leaves = [];
        let tree;

        if (contractName === "LotteryMerkle") {
            let ticketCounter = 0n;

            for (const { buyer, quantity } of purchases) {
                for (let i = 0; i < quantity; i++) {
                    leaves.push(ethers.keccak256(
                        ethers.solidityPacked(["uint256", "address"], [ticketCounter, buyer.address])
                    ));
                    ticketCounter++;
                }
            }

            tree = new MerkleTree(leaves, keccak256, { sortPairs: true });
            root = tree.getHexRoot();
        }

        // 📦 Commit do Merkle root
        const commitTx = await contract.connect(owner).commitMerkleRoot(root);
        const commitReceipt = await commitTx.wait();

        // 🎲 Cumpre a requisição VRF
        const requestId = await contract.randomRequestId();
        const fulfillTx = await vrfCoordinatorV2_5Mock.fulfillRandomWords(
            requestId,
            contractAddress
        );
        const fulfillReceipt = await fulfillTx.wait();

        // 🏆 Recupera índice e comprador vencedor
        const winnerIndex = Number(await contract.winnerIndex());
        let winnerBuyer;
        let counter = 0;

        for (const { buyer, quantity } of purchases) {
            if (winnerIndex >= counter && winnerIndex < counter + quantity) {
                winnerBuyer = buyer;
                break;
            }
            counter += quantity;
        }

        let proof = [];
        if (contractName === "LotteryMerkle" && tree) {
            const winnerLeaf = leaves[winnerIndex];
            proof = tree.getHexProof(winnerLeaf);
        }

        // 💰 Reivindica o prêmio
        const claimTx = await contract
            .connect(winnerBuyer)
            .claimPrize(winnerIndex, winnerBuyer.address, proof);
        const claimReceipt = await claimTx.wait();

        const timeEnd = performance.now();

        const buyGas = receipts.reduce((acc, r) => acc + r.gasUsed, 0n);
        const totalGas =
            buyGas +
            closeReceipt.gasUsed +
            commitReceipt.gasUsed +
            fulfillReceipt.gasUsed +
            claimReceipt.gasUsed;

        return {
            contract: contractName,
            tickets: totalTickets,
            buyers: numBuyers,
            gas: {
                buy: buyGas,
                close: closeReceipt.gasUsed,
                commit: commitReceipt.gasUsed,
                fulfill: fulfillReceipt.gasUsed,
                claim: claimReceipt.gasUsed,
                total: totalGas,
            },
            durationMs: (timeEnd - timeStart).toFixed(3),
        };
    }

    // 📊 Executa a comparação entre todos os contratos e gera o CSV
    it("should compare gas usage and export CSV", async function () {
        this.timeout(0);

        const contracts = ["LotteryMerkle", "LotteryArray", "LotteryIndexed"];
        const allResults = [];

        console.log("\n=== ⛽ GAS BENCHMARK START ===");

        for (const name of contracts) {
            const results = [];

            // 🔥 Limita tamanhos conforme o tipo de contrato
            const filteredBatches =
                name === "LotteryMerkle"
                    ? [5, 50, 500, 5000, 50000, 100000]
                    : [5, 50, 500, 5000, 50000, 100000];

            console.log(`\n--- ${name} ---`);
            for (const ticketCount of filteredBatches) {
                console.log(`→ Running ${ticketCount} tickets...`);
                try {
                    const res = await runScenario(name, ticketCount);
                    results.push(res);
                    allResults.push(res);
                } catch (err) {
                    console.error(`⚠️ Error at ${name} with ${ticketCount} tickets:`, err.message);
                    break; // evita travar toda a suite se um teste falhar
                }
            }

            console.table(
                results.map((r) => ({
                    tickets: r.tickets,
                    buy: r.gas.buy.toString(),
                    close: r.gas.close.toString(),
                    commit: r.gas.commit.toString(),
                    fulfill: r.gas.fulfill.toString(),
                    claim: r.gas.claim.toString(),
                    total: r.gas.total.toString(),
                    durationMs: r.durationMs,
                }))
            );
        }

        // 🧾 Gera CSV completo
        const csvLines = [
            "contract,tickets,buy,close,commit,fulfill,claim,total,durationMs",
            ...allResults.map(
                (r) =>
                    `${r.contract},${r.tickets},${r.gas.buy},${r.gas.close},${r.gas.commit},${r.gas.fulfill},${r.gas.claim},${r.gas.total},${r.durationMs}`
            ),
        ];

        fs.writeFileSync("./gas_comparison.csv", csvLines.join("\n"));
        console.log("\n✅ CSV file generated: gas_comparison.csv");
        console.log("\n=== ✅ GAS BENCHMARK FINISHED ===");
    });
});
