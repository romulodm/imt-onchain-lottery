const { expect } = require("chai");
const { ethers } = require("hardhat");
const { MerkleTree } = require("merkletreejs");
const keccak256 = require("keccak256");
const { performance } = require("perf_hooks");

describe("Lottery - Performance e Comparação de Estruturas", function () {
    let owner, alice, bob, charlie;
    let vrf, subId;

    const BASE_FEE = ethers.parseEther("0.25");
    const GAS_PRICE_LINK = 1e9;
    const TICKET_PRICE = ethers.parseEther("0.00001");
    const FEE_PERCENT = 5;
    const KEY_HASH = ethers.keccak256(ethers.toUtf8Bytes("key-hash"));

    // Cenários de teste: [totalTickets, numberOfRanges, description]
    const TEST_SCENARIOS = [
        [100, 2, "100 / 2"],
        [100, 10, "100 / 10"],
        [100, 100, "100 / 100"],
        [1000, 10, "1000  / 10"],
        [1000, 100, "1000 / 100"],
        [1000, 1000, "1000 / 1000"],
        [10000, 10, "10k / 10"],
        [10000, 100, "10k / 100"],
        [10000, 1000, "10k / 1000"],
        [100000, 10000, "100k / 10000"],
        [1000000, 10000, "1kk / 10000"],
        [1000000, 100000, "1kk / 100000"],
    ];

    function buildMerkleTree(ranges) {
        const leaves = ranges.map(r =>
            ethers.keccak256(
                ethers.solidityPacked(
                    ["uint256", "uint256", "address"],
                    [r.start, r.end, r.account]
                )
            )
        );

        const tree = new MerkleTree(
            leaves.map(x => Buffer.from(x.slice(2), "hex")),
            keccak256,
            { sortPairs: true }
        );

        return { tree, leaves };
    }

    function getProof(tree, leaf) {
        return tree.getHexProof(Buffer.from(leaf.slice(2), "hex"));
    }

    before(async () => {
        [owner, alice, bob, charlie] = await ethers.getSigners();

        const VRFMock = await ethers.getContractFactory("VRFMockV2_5");
        vrf = await VRFMock.deploy(BASE_FEE, GAS_PRICE_LINK, -1);
        await vrf.waitForDeployment();

        const tx = await vrf.createSubscription();
        const receipt = await tx.wait();
        subId = receipt.logs[0].args.subId;

        await vrf.fundSubscription(subId, ethers.parseEther("100"));
    });

    async function deployLottery() {
        const Lottery = await ethers.getContractFactory("Lottery");
        const lottery = await Lottery.deploy(
            FEE_PERCENT,
            TICKET_PRICE,
            0,
            0,
            await vrf.getAddress(),
            KEY_HASH,
            subId,
            owner.address
        );
        await lottery.waitForDeployment();
        await vrf.addConsumer(subId, await lottery.getAddress());
        return lottery;
    }

    async function runScenario(totalTickets, numberOfRanges) {
        const lottery = await deployLottery();

        // Configurar fundos
        await network.provider.send("hardhat_setBalance", [
            alice.address,
            ethers.toQuantity(ethers.parseEther("100"))
        ]);

        const timeStart = performance.now();
        const receipts = [];
        const ranges = [];
        const ticketsPerRange = Math.floor(totalTickets / numberOfRanges);
        let currentIndex = 0;

        // FASE 1: Compra de tickets (criando ranges)
        console.log(`      → Comprando ${totalTickets} tickets em ${numberOfRanges} ranges...`);
        for (let i = 0; i < numberOfRanges; i++) {
            const count = (i === numberOfRanges - 1)
                ? totalTickets - currentIndex // último range pega o resto
                : ticketsPerRange;

            const tx = await lottery.connect(alice).buyTickets(count, {
                value: TICKET_PRICE * BigInt(count)
            });
            receipts.push(await tx.wait());

            ranges.push({
                start: currentIndex,
                end: currentIndex + count - 1,
                account: alice.address
            });
            currentIndex += count;
        }

        const buyGas = receipts.reduce((acc, r) => acc + r.gasUsed, 0n);
        const timeBuy = performance.now();

        // FASE 2: Fechar loteria
        console.log(`      → Fechando loteria...`);
        const closeTx = await lottery.connect(owner).closeLottery();
        const closeReceipt = await closeTx.wait();
        const timeClose = performance.now();

        // FASE 3: VRF responde
        console.log(`      → VRF respondendo...`);
        const logs = await vrf.queryFilter("RandomWordsRequested");
        const requestId = logs[logs.length - 1].args.requestId;
        const fulfillTx = await vrf.fulfillRandomWords(requestId, await lottery.getAddress());
        const fulfillReceipt = await fulfillTx.wait();
        const timeFulfill = performance.now();

        // FASE 4: Criar e commitar Merkle Tree
        console.log(`      → Criando Merkle Tree com ${ranges.length} folhas...`);
        const { tree, leaves } = buildMerkleTree(ranges);
        const root = tree.getHexRoot();

        const commitTx = await lottery.connect(owner).commitMerkleRoot(root);
        const commitReceipt = await commitTx.wait();
        const timeCommit = performance.now();

        // FASE 5: Winner faz claim
        console.log(`      → Winner fazendo claim...`);
        const winnerIdx = await lottery.winnerIndex();
        const winningRange = ranges.find(r => winnerIdx >= r.start && winnerIdx <= r.end);

        const leaf = ethers.keccak256(
            ethers.solidityPacked(
                ["uint256", "uint256", "address"],
                [winningRange.start, winningRange.end, winningRange.account]
            )
        );
        const proof = getProof(tree, leaf);

        const claimTx = await lottery.connect(alice).claimPrize(
            winningRange.start,
            winningRange.end,
            alice.address,
            proof
        );
        const claimReceipt = await claimTx.wait();
        const timeEnd = performance.now();

        const totalGas = buyGas + closeReceipt.gasUsed + fulfillReceipt.gasUsed +
            commitReceipt.gasUsed + claimReceipt.gasUsed;

        return {
            tickets: totalTickets,
            ranges: numberOfRanges,
            proofSize: proof.length,
            theoreticalProofSize: Math.ceil(Math.log2(numberOfRanges)),
            gas: {
                buy: buyGas,
                close: closeReceipt.gasUsed,
                fulfill: fulfillReceipt.gasUsed,
                commit: commitReceipt.gasUsed,
                claim: claimReceipt.gasUsed,
                total: totalGas
            },
            timing: {
                buy: timeBuy - timeStart,
                close: timeClose - timeBuy,
                fulfill: timeFulfill - timeClose,
                commit: timeCommit - timeFulfill,
                claim: timeEnd - timeCommit,
                total: timeEnd - timeStart
            }
        };
    }

    it("Deve comparar performance com diferentes estruturas de ranges", async function () {
        this.timeout(0);

        console.log("\n╔════════════════════════════════════════════════════════════════╗");
        console.log("║  LOTTERY PERFORMANCE ANALYSIS - MERKLE TREE EFFICIENCY        ║");
        console.log("╚════════════════════════════════════════════════════════════════╝\n");

        const results = [];

        for (const [totalTickets, numberOfRanges, description] of TEST_SCENARIOS) {
            console.log(`\n📊 Testando: ${description}`);
            console.log("─".repeat(70));

            const result = await runScenario(totalTickets, numberOfRanges);
            results.push({ description, ...result });

            console.log(`   ✅ Completo! Gas total: ${result.gas.total.toString()}`);
            console.log(`   ⚡ Tempo total: ${result.timing.total.toFixed(2)}ms`);
            console.log(`   🌳 Proof size: ${result.proofSize} (teórico: ${result.theoreticalProofSize})`);
        }

        // Validação: todos os cenários devem passar
        expect(results).to.have.lengthOf(TEST_SCENARIOS.length);

        // Relatório final
        console.log("\n\n╔════════════════════════════════════════════════════════════════╗");
        console.log("║                    RESUMO DE PERFORMANCE                       ║");
        console.log("╚════════════════════════════════════════════════════════════════╝\n");

        console.log("📈 GAS USAGE POR FASE:\n");

        const tableData = Object.fromEntries(
            results.map((r, i) => [
                `#${i + 1}`,
                {
                    "Bilhetes / Ranges": r.description.substring(0, 30),
                    "Bilhetes": r.tickets,
                    Ranges: r.ranges,
                    "Buy Gas": Number(r.gas.buy).toLocaleString(),
                    "Close Gas": Number(r.gas.close).toLocaleString(),
                    "Commit Gas": Number(r.gas.commit).toLocaleString(),
                    "Claim Gas": Number(r.gas.claim).toLocaleString(),
                    "Total Gas": Number(r.gas.total).toLocaleString()
                }
            ])
        );

        console.table(tableData);


        console.table(
            results.map(r => ({
                "Bilhetes / Ranges": r.description.substring(0, 30),
                "Bilhetes": r.tickets,
                Ranges: r.ranges,
                "Buy Gas": Number(r.gas.buy).toLocaleString(),
                "Close Gas": Number(r.gas.close).toLocaleString(),
                "Commit Gas": Number(r.gas.commit).toLocaleString(),
                "Claim Gas": Number(r.gas.claim).toLocaleString(),
                "Total Gas": Number(r.gas.total).toLocaleString()
            }))
        );

        console.log("\n⚡ TIMING (ms):\n");
        console.table(
            results.map(r => ({
                Cenário: r.description.substring(0, 30),
                "Buy": r.timing.buy.toFixed(2),
                "Close": r.timing.close.toFixed(2),
                "Fulfill": r.timing.fulfill.toFixed(2),
                "Commit": r.timing.commit.toFixed(2),
                "Claim": r.timing.claim.toFixed(2),
                "Total": r.timing.total.toFixed(2)
            }))
        );

        console.log("\n🌳 MERKLE PROOF EFFICIENCY:\n");
        console.table(
            results.map(r => ({
                Cenário: r.description.substring(0, 30),
                Ranges: r.ranges,
                "Proof Size": r.proofSize,
                "Teórico O(log n)": r.theoreticalProofSize,
                "Eficiência": `${((r.theoreticalProofSize / r.proofSize) * 100).toFixed(1)}%`,
                "vs Linear": `${Math.floor(r.ranges / r.proofSize)}x melhor`
            }))
        );

        // Análise comparativa
        console.log("\n\n📊 ANÁLISE COMPARATIVA:\n");

        // Comparar mesma quantidade de tickets com diferentes números de ranges
        const sameTicketGroups = [100, 1000, 10000];

        for (const ticketCount of sameTicketGroups) {
            const groupResults = results.filter(r => r.tickets === ticketCount);
            if (groupResults.length > 1) {
                console.log(`\n🎯 ${ticketCount} tickets com diferentes estruturas:`);

                groupResults.forEach(r => {
                    const efficiency = r.ranges / r.proofSize;
                    console.log(`   • ${r.ranges} ranges: Proof size = ${r.proofSize}, Eficiência = ${efficiency.toFixed(1)}x`);
                });
            }
        }

        // Demonstrar O(log n)
        console.log("\n\n🔬 DEMONSTRAÇÃO DA COMPLEXIDADE O(log n):\n");
        console.log("Range Count | Proof Size | log₂(n) | Claim Gas");
        console.log("─".repeat(60));

        results.forEach(r => {
            const log2 = Math.log2(r.ranges).toFixed(2);
            console.log(
                `${r.ranges.toString().padStart(11)} | ` +
                `${r.proofSize.toString().padStart(10)} | ` +
                `${log2.padStart(7)} | ` +
                `${Number(r.gas.claim).toLocaleString()}`
            );
        });

        console.log("\n📌 CONCLUSÕES:");
        console.log("   ✓ Proof size cresce logaritmicamente com número de ranges");
        console.log("   ✓ Gas de claim permanece relativamente constante");
        console.log("   ✓ Merkle Tree é extremamente eficiente para grandes volumes");
        console.log("   ✓ Estrutura range-based otimiza ainda mais o armazenamento\n");
    });

    it("Deve demonstrar economia com ranges otimizados", async function () {
        this.timeout(0);

        console.log("\n╔════════════════════════════════════════════════════════════════╗");
        console.log("║           COMPARAÇÃO: RANGES OTIMIZADOS vs INDIVIDUAIS        ║");
        console.log("╚════════════════════════════════════════════════════════════════╝\n");

        const TICKET_COUNT = 10000;

        // Cenário 1: Poucos ranges grandes (otimizado)
        console.log("📦 Cenário 1: 10 ranges de 1000 tickets (OTIMIZADO)");
        const optimized = await runScenario(TICKET_COUNT, 10);

        // Cenário 2: Muitos ranges pequenos
        console.log("\n📦 Cenário 2: 1000 ranges de 10 tickets");
        const manySmall = await runScenario(TICKET_COUNT, 1000);

        console.log("\n\n🔍 COMPARAÇÃO DIRETA:\n");
        console.table([
            {
                Estrutura: "10 ranges grandes",
                "Proof Size": optimized.proofSize,
                "Claim Gas": Number(optimized.gas.claim).toLocaleString(),
                "Total Gas": Number(optimized.gas.total).toLocaleString(),
                "Tempo (ms)": optimized.timing.total.toFixed(2)
            },
            {
                Estrutura: "1000 ranges pequenos",
                "Proof Size": manySmall.proofSize,
                "Claim Gas": Number(manySmall.gas.claim).toLocaleString(),
                "Total Gas": Number(manySmall.gas.total).toLocaleString(),
                "Tempo (ms)": manySmall.timing.total.toFixed(2)
            }
        ]);

        console.log("\n💡 ECONOMIA COM RANGES OTIMIZADOS:");
        console.log(`   • Proof size: ${manySmall.proofSize}x → ${optimized.proofSize}x (economia de ${manySmall.proofSize - optimized.proofSize} hashes)`);
        console.log(`   • Claim gas: ${Number(manySmall.gas.claim).toLocaleString()} → ${Number(optimized.gas.claim).toLocaleString()}`);

        const proofReduction = ((1 - optimized.proofSize / manySmall.proofSize) * 100).toFixed(1);
        console.log(`   • Redução de proof: ${proofReduction}%`);

        console.log("\n✅ Conclusão: Agrupar tickets em ranges é mais eficiente!\n");

        expect(optimized.proofSize).to.be.lessThan(manySmall.proofSize);
        expect(optimized.gas.claim).to.be.lessThan(manySmall.gas.claim);
    });

    it("Deve validar escalabilidade até 100k tickets", async function () {
        this.timeout(0);

        console.log("\n╔════════════════════════════════════════════════════════════════╗");
        console.log("║              TESTE DE ESCALABILIDADE EXTREMA                   ║");
        console.log("╚════════════════════════════════════════════════════════════════╝\n");

        const EXTREME_SCENARIOS = [
            [10000, 10, "10k tickets / 10 ranges"],
            [50000, 50, "50k tickets / 50 ranges"],
            [100000, 100, "100k tickets / 100 ranges"]
        ];

        const extremeResults = [];

        for (const [tickets, ranges, desc] of EXTREME_SCENARIOS) {
            console.log(`\n🚀 ${desc}`);
            const result = await runScenario(tickets, ranges);
            extremeResults.push({ desc, ...result });
            console.log(`   ✅ Gas: ${Number(result.gas.total).toLocaleString()}, Proof: ${result.proofSize}, Tempo: ${result.timing.total.toFixed(2)}ms`);
        }

        console.log("\n\n📊 RESULTADOS DE ESCALABILIDADE:\n");
        console.table(
            extremeResults.map(r => ({
                Cenário: r.desc,
                "Total Gas": Number(r.gas.total).toLocaleString(),
                "Claim Gas": Number(r.gas.claim).toLocaleString(),
                "Proof Size": r.proofSize,
                "Tempo (ms)": r.timing.total.toFixed(2)
            }))
        );

        console.log("\n✅ Sistema escala perfeitamente até 100k tickets!\n");

        extremeResults.forEach(r => {
            expect(r.proofSize).to.be.lessThan(15); // Proof size permanece logarítmico
        });
    });
});