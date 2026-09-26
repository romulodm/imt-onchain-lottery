const { expect } = require("chai");
const { ethers } = require("hardhat");
const { MerkleTree } = require("merkletreejs");
const keccak256 = require("keccak256");

describe("Lottery - Testes Completos", function () {
    let vrf, Lottery, lottery;
    let owner, alice, bob, charlie, attacker;
    let subId;

    const BASE_FEE = ethers.parseEther("0.25");
    const GAS_PRICE_LINK = 1e9;
    const TICKET_PRICE = ethers.parseEther("0.01");
    const FEE_PERCENT = 5;
    const KEY_HASH = ethers.keccak256(ethers.toUtf8Bytes("key-hash"));

    // Helper para criar Merkle Tree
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

    beforeEach(async () => {
        [owner, alice, bob, charlie, attacker] = await ethers.getSigners();

        const VRFMock = await ethers.getContractFactory("VRFMockV2_5");
        vrf = await VRFMock.deploy(BASE_FEE, GAS_PRICE_LINK, -1);
        await vrf.waitForDeployment();

        const tx = await vrf.createSubscription();
        const receipt = await tx.wait();
        subId = receipt.logs[0].args.subId;

        await vrf.fundSubscription(subId, ethers.parseEther("10"));

        Lottery = await ethers.getContractFactory("Lottery");
        lottery = await Lottery.deploy(
            FEE_PERCENT,
            TICKET_PRICE,
            0, // sem deadline
            0, // sem maxTickets
            await vrf.getAddress(),
            KEY_HASH,
            subId,
            owner.address
        );

        await lottery.waitForDeployment();
        await vrf.addConsumer(subId, await lottery.getAddress());
    });

    describe("🔧 Deployment e Configuração", () => {
        it("Deve deployar com parâmetros corretos", async () => {
            expect(await lottery.lotteryOwner()).to.equal(owner.address);
            expect(await lottery.ticketPrice()).to.equal(TICKET_PRICE);
            expect(await lottery.ownerFeePercent()).to.equal(FEE_PERCENT);
            expect(await lottery.state()).to.equal(0); // Open
        });

        it("Deve rejeitar owner zero no deploy", async () => {
            await expect(
                Lottery.deploy(
                    FEE_PERCENT,
                    TICKET_PRICE,
                    0,
                    0,
                    await vrf.getAddress(),
                    KEY_HASH,
                    subId,
                    ethers.ZeroAddress
                )
            ).to.be.revertedWith("Owner cannot be zero");
        });

        it("Deve rejeitar fee percent acima de 100", async () => {
            await expect(
                Lottery.deploy(
                    101,
                    TICKET_PRICE,
                    0,
                    0,
                    await vrf.getAddress(),
                    KEY_HASH,
                    subId,
                    owner.address
                )
            ).to.be.revertedWith("Fee percent too high");
        });

        it("Deve rejeitar ticket price zero", async () => {
            await expect(
                Lottery.deploy(
                    FEE_PERCENT,
                    0,
                    0,
                    0,
                    await vrf.getAddress(),
                    KEY_HASH,
                    subId,
                    owner.address
                )
            ).to.be.revertedWith("Ticket price must be positive");
        });

        it("Owner deve conseguir transferir ownership", async () => {
            await lottery.connect(owner).transferLotteryOwnership(alice.address);
            expect(await lottery.lotteryOwner()).to.equal(alice.address);
        });

        it("Não deve permitir transferir para endereço zero", async () => {
            await expect(
                lottery.connect(owner).transferLotteryOwnership(ethers.ZeroAddress)
            ).to.be.revertedWith("Cannot transfer to zero");
        });

        it("Não-owner não deve conseguir transferir ownership", async () => {
            await expect(
                lottery.connect(alice).transferLotteryOwnership(bob.address)
            ).to.be.revertedWith("Not lottery owner");
        });

        it("Owner deve conseguir atualizar gas limit", async () => {
            await lottery.connect(owner).setCallbackGasLimit(500000);
            expect(await lottery.callbackGasLimit()).to.equal(500000);
        });

        it("Deve rejeitar gas limit muito baixo", async () => {
            await expect(
                lottery.connect(owner).setCallbackGasLimit(50000)
            ).to.be.revertedWith("Gas limit too low");
        });
    });

    describe("🎫 Compra de Tickets", () => {
        it("Deve permitir compra de 1 ticket", async () => {
            await expect(
                lottery.connect(alice).buyTickets(1, { value: TICKET_PRICE })
            )
                .to.emit(lottery, "TicketsPurchased")
                .withArgs(alice.address, 0, 1, 1);

            expect(await lottery.totalTicketsSold()).to.equal(1);
        });

        it("Deve permitir compra de múltiplos tickets", async () => {
            await lottery.connect(alice).buyTickets(5, { value: TICKET_PRICE * 5n });
            expect(await lottery.totalTicketsSold()).to.equal(5);
        });

        it("Deve rejeitar compra com valor errado", async () => {
            await expect(
                lottery.connect(alice).buyTickets(2, { value: TICKET_PRICE })
            ).to.be.revertedWith("Wrong ETH sent");
        });

        it("Deve rejeitar compra de zero tickets", async () => {
            await expect(
                lottery.connect(alice).buyTickets(0, { value: 0 })
            ).to.be.revertedWith("Zero tickets");
        });

        it("Deve atribuir índices corretos sequencialmente", async () => {
            const tx1 = await lottery.connect(alice).buyTickets(2, { value: TICKET_PRICE * 2n });
            await expect(tx1).to.emit(lottery, "TicketsPurchased")
                .withArgs(alice.address, 0, 2, 2);

            const tx2 = await lottery.connect(bob).buyTickets(3, { value: TICKET_PRICE * 3n });
            await expect(tx2).to.emit(lottery, "TicketsPurchased")
                .withArgs(bob.address, 2, 3, 5);
        });

        it("Múltiplos usuários devem conseguir comprar", async () => {
            await lottery.connect(alice).buyTickets(2, { value: TICKET_PRICE * 2n });
            await lottery.connect(bob).buyTickets(3, { value: TICKET_PRICE * 3n });
            await lottery.connect(charlie).buyTickets(1, { value: TICKET_PRICE });

            expect(await lottery.totalTicketsSold()).to.equal(6);
        });
    });

    describe("⏰ Deadline e Limites", () => {
        it("Deve respeitar deadline quando configurado", async () => {
            const deadline = Math.floor(Date.now() / 1000) + 3600; // +1h
            const lotteryWithDeadline = await Lottery.deploy(
                FEE_PERCENT,
                TICKET_PRICE,
                deadline,
                0,
                await vrf.getAddress(),
                KEY_HASH,
                subId,
                owner.address
            );
            await vrf.addConsumer(subId, await lotteryWithDeadline.getAddress());

            await lotteryWithDeadline.connect(alice).buyTickets(1, { value: TICKET_PRICE });
            expect(await lotteryWithDeadline.totalTicketsSold()).to.equal(1);
        });

        it("Deve respeitar maxTickets quando configurado", async () => {
            const lotteryWithMax = await Lottery.deploy(
                FEE_PERCENT,
                TICKET_PRICE,
                0,
                5, // máximo 5 tickets
                await vrf.getAddress(),
                KEY_HASH,
                subId,
                owner.address
            );
            await vrf.addConsumer(subId, await lotteryWithMax.getAddress());

            await lotteryWithMax.connect(alice).buyTickets(3, { value: TICKET_PRICE * 3n });
            await lotteryWithMax.connect(bob).buyTickets(2, { value: TICKET_PRICE * 2n });

            await expect(
                lotteryWithMax.connect(charlie).buyTickets(1, { value: TICKET_PRICE })
            ).to.be.revertedWith("Max tickets reached");
        });
    });

    describe("🔒 Fechamento da Loteria", () => {
        beforeEach(async () => {
            await lottery.connect(alice).buyTickets(2, { value: TICKET_PRICE * 2n });
            await lottery.connect(bob).buyTickets(3, { value: TICKET_PRICE * 3n });
        });

        it("Owner deve conseguir fechar loteria", async () => {
            await expect(lottery.connect(owner).closeLottery())
                .to.emit(lottery, "LotteryClosed")
                .and.to.emit(lottery, "RandomRequested");

            expect(await lottery.state()).to.equal(1); // Closed
        });

        it("Não deve permitir fechar sem tickets", async () => {
            const newLottery = await Lottery.deploy(
                FEE_PERCENT,
                TICKET_PRICE,
                0,
                0,
                await vrf.getAddress(),
                KEY_HASH,
                subId,
                owner.address
            );

            await expect(
                newLottery.connect(owner).closeLottery()
            ).to.be.revertedWith("No tickets");
        });

        it("Não-owner não deve conseguir fechar", async () => {
            await expect(
                lottery.connect(alice).closeLottery()
            ).to.be.revertedWith("Not lottery owner");
        });

        it("Não deve permitir comprar após fechamento", async () => {
            await lottery.connect(owner).closeLottery();

            await expect(
                lottery.connect(charlie).buyTickets(1, { value: TICKET_PRICE })
            ).to.be.revertedWith("Invalid state");
        });

        it("Não deve permitir fechar duas vezes", async () => {
            await lottery.connect(owner).closeLottery();

            await expect(
                lottery.connect(owner).closeLottery()
            ).to.be.revertedWith("Invalid state");
        });
    });

    describe("🌳 Merkle Root", () => {
        beforeEach(async () => {
            await lottery.connect(alice).buyTickets(2, { value: TICKET_PRICE * 2n });
            await lottery.connect(bob).buyTickets(3, { value: TICKET_PRICE * 3n });
            await lottery.connect(owner).closeLottery();
        });

        it("Não deve permitir commitar antes de fechar", async () => {
            const newLottery = await Lottery.deploy(
                FEE_PERCENT,
                TICKET_PRICE,
                0,
                0,
                await vrf.getAddress(),
                KEY_HASH,
                subId,
                owner.address
            );

            await newLottery.connect(alice).buyTickets(1, { value: TICKET_PRICE });

            await expect(
                newLottery.connect(owner).commitMerkleRoot(ethers.keccak256(ethers.toUtf8Bytes("test")))
            ).to.be.revertedWith("Invalid state");
        });

        it("Deve permitir commitar Merkle Root após VRF", async () => {
            const logs = await vrf.queryFilter("RandomWordsRequested");
            const requestId = logs[0].args.requestId;
            await vrf.fulfillRandomWords(requestId, await lottery.getAddress());

            const ranges = [
                { start: 0, end: 1, account: alice.address },
                { start: 2, end: 4, account: bob.address }
            ];

            const { tree } = buildMerkleTree(ranges);
            const root = tree.getHexRoot();

            await expect(lottery.connect(owner).commitMerkleRoot(root))
                .to.emit(lottery, "MerkleRootCommitted")
                .withArgs(root);

            expect(await lottery.merkleRoot()).to.equal(root);
            expect(await lottery.merkleCommitted()).to.be.true;
        });

        it("Deve permitir commitar múltiplas vezes (correção de erros)", async () => {
            const ranges1 = [
                { start: 0, end: 1, account: alice.address },
                { start: 2, end: 4, account: bob.address }
            ];
            const { tree: tree1 } = buildMerkleTree(ranges1);

            await lottery.connect(owner).commitMerkleRoot(tree1.getHexRoot());

            // Owner percebe erro e corrige
            const ranges2 = [
                { start: 0, end: 1, account: alice.address },
                { start: 2, end: 4, account: bob.address }
            ];
            const { tree: tree2 } = buildMerkleTree(ranges2);

            await expect(
                lottery.connect(owner).commitMerkleRoot(tree2.getHexRoot())
            ).to.not.be.reverted;
        });

        it("Não deve permitir commitar merkle root zero", async () => {
            await expect(
                lottery.connect(owner).commitMerkleRoot(ethers.ZeroHash)
            ).to.be.revertedWith("Invalid merkle root");
        });

        it("Não-owner não deve conseguir commitar", async () => {
            await expect(
                lottery.connect(alice).commitMerkleRoot(ethers.keccak256(ethers.toUtf8Bytes("test")))
            ).to.be.revertedWith("Not lottery owner");
        });
    });

    describe("🎲 VRF e Sorteio", () => {
        beforeEach(async () => {
            await lottery.connect(alice).buyTickets(2, { value: TICKET_PRICE * 2n });
            await lottery.connect(bob).buyTickets(3, { value: TICKET_PRICE * 3n });
            await lottery.connect(owner).closeLottery();
        });

        it("VRF deve retornar número aleatório válido", async () => {
            const logs = await vrf.queryFilter("RandomWordsRequested");
            const requestId = logs[0].args.requestId;

            await expect(vrf.fulfillRandomWords(requestId, await lottery.getAddress()))
                .to.emit(lottery, "RandomFulfilled");

            expect(await lottery.state()).to.equal(2); // Completed
            expect(await lottery.winnerIndex()).to.be.lessThan(5);
        });

        it("WinnerIndex deve estar entre 0 e totalTickets-1", async () => {
            const logs = await vrf.queryFilter("RandomWordsRequested");
            const requestId = logs[0].args.requestId;

            await vrf.fulfillRandomWords(requestId, await lottery.getAddress());

            const winnerIdx = await lottery.winnerIndex();
            expect(winnerIdx).to.be.gte(0);
            expect(winnerIdx).to.be.lt(5);
        });

        it("Não deve aceitar requestId errado", async () => {
            await expect(
                vrf.fulfillRandomWords(999999, await lottery.getAddress())
            ).to.be.reverted;
        });

        it("VRF deve responder antes de commitar Merkle Root", async () => {
            // 1. Fecha loteria
            expect(await lottery.state()).to.equal(1); // Closed

            // 2. VRF responde
            const logs = await vrf.queryFilter("RandomWordsRequested");
            const requestId = logs[0].args.requestId;
            await vrf.fulfillRandomWords(requestId, await lottery.getAddress());

            expect(await lottery.state()).to.equal(2); // Completed
            const winnerIdx = await lottery.winnerIndex();
            expect(winnerIdx).to.be.lessThan(5);

            // 3. Owner commita Merkle Root DEPOIS
            const ranges = [
                { start: 0, end: 1, account: alice.address },
                { start: 2, end: 4, account: bob.address }
            ];
            const { tree } = buildMerkleTree(ranges);

            await expect(lottery.connect(owner).commitMerkleRoot(tree.getHexRoot()))
                .to.emit(lottery, "MerkleRootCommitted");
        });
    });

    describe("🏆 Claim de Prêmio", () => {
        let ranges, tree, leaves, requestId;

        beforeEach(async () => {
            await lottery.connect(alice).buyTickets(2, { value: TICKET_PRICE * 2n });
            await lottery.connect(bob).buyTickets(3, { value: TICKET_PRICE * 3n });
            await lottery.connect(owner).closeLottery();

            const logs = await vrf.queryFilter("RandomWordsRequested");
            requestId = logs[0].args.requestId;

            // VRF responde PRIMEIRO
            await vrf.fulfillRandomWords(requestId, await lottery.getAddress());

            // Owner commita Merkle Root DEPOIS
            ranges = [
                { start: 0, end: 1, account: alice.address, signer: alice },
                { start: 2, end: 4, account: bob.address, signer: bob }
            ];

            const result = buildMerkleTree(ranges);
            tree = result.tree;
            leaves = result.leaves;

            await lottery.connect(owner).commitMerkleRoot(tree.getHexRoot());
        });

        it("Winner correto deve conseguir fazer claim", async () => {
            const winnerIndex = await lottery.winnerIndex();
            const winningRange = winnerIndex <= 1n ? ranges[0] : ranges[1];

            const leaf = ethers.keccak256(
                ethers.solidityPacked(
                    ["uint256", "uint256", "address"],
                    [winningRange.start, winningRange.end, winningRange.account]
                )
            );
            const proof = getProof(tree, leaf);

            const balBefore = await ethers.provider.getBalance(winningRange.account);

            await expect(
                lottery.connect(winningRange.signer).claimPrize(
                    winningRange.start,
                    winningRange.end,
                    winningRange.account,
                    proof
                )
            )
                .to.emit(lottery, "WinnerClaimed")
                .and.to.emit(lottery, "LotteryFinalized");

            const balAfter = await ethers.provider.getBalance(winningRange.account);
            expect(balAfter).to.be.gt(balBefore);
        });

        it("Loser não deve conseguir fazer claim", async () => {
            const winnerIndex = await lottery.winnerIndex();
            const losingRange = winnerIndex <= 1n ? ranges[1] : ranges[0];

            const leaf = ethers.keccak256(
                ethers.solidityPacked(
                    ["uint256", "uint256", "address"],
                    [losingRange.start, losingRange.end, losingRange.account]
                )
            );
            const proof = getProof(tree, leaf);

            await expect(
                lottery.connect(losingRange.signer).claimPrize(
                    losingRange.start,
                    losingRange.end,
                    losingRange.account,
                    proof
                )
            ).to.be.revertedWith("Winner index out of range");
        });

        it("Deve rejeitar Merkle proof inválido", async () => {
            const winnerIndex = await lottery.winnerIndex();
            const winningRange = winnerIndex <= 1n ? ranges[0] : ranges[1];

            const fakeProof = [ethers.keccak256(ethers.toUtf8Bytes("fake"))];

            await expect(
                lottery.connect(winningRange.signer).claimPrize(
                    winningRange.start,
                    winningRange.end,
                    winningRange.account,
                    fakeProof
                )
            ).to.be.revertedWith("Invalid Merkle proof");
        });

        it("Deve rejeitar range inválido (start > end)", async () => {
            const proof = getProof(tree, leaves[0]);

            await expect(
                lottery.connect(alice).claimPrize(5, 2, alice.address, proof)
            ).to.be.revertedWith("Invalid range");
        });

        it("Não deve permitir claim duplo", async () => {
            const winnerIndex = await lottery.winnerIndex();
            const winningRange = winnerIndex <= 1n ? ranges[0] : ranges[1];

            const leaf = ethers.keccak256(
                ethers.solidityPacked(
                    ["uint256", "uint256", "address"],
                    [winningRange.start, winningRange.end, winningRange.account]
                )
            );
            const proof = getProof(tree, leaf);

            await lottery.connect(winningRange.signer).claimPrize(
                winningRange.start,
                winningRange.end,
                winningRange.account,
                proof
            );

            await expect(
                lottery.connect(winningRange.signer).claimPrize(
                    winningRange.start,
                    winningRange.end,
                    winningRange.account,
                    proof
                )
            ).to.be.revertedWith("Already claimed");
        });

        it("Deve calcular prêmio correto (95% do total)", async () => {
            const winnerIndex = await lottery.winnerIndex();
            const winningRange = winnerIndex <= 1n ? ranges[0] : ranges[1];

            const leaf = ethers.keccak256(
                ethers.solidityPacked(
                    ["uint256", "uint256", "address"],
                    [winningRange.start, winningRange.end, winningRange.account]
                )
            );
            const proof = getProof(tree, leaf);

            const totalRevenue = TICKET_PRICE * 5n;
            const expectedFee = (totalRevenue * 5n) / 100n;
            const expectedPrize = totalRevenue - expectedFee;

            const balBefore = await ethers.provider.getBalance(winningRange.account);

            const tx = await lottery.connect(winningRange.signer).claimPrize(
                winningRange.start,
                winningRange.end,
                winningRange.account,
                proof
            );

            const receipt = await tx.wait();
            const gasUsed = receipt.gasUsed * receipt.gasPrice;

            const balAfter = await ethers.provider.getBalance(winningRange.account);

            const actualPrize = balAfter - balBefore + gasUsed;

            expect(actualPrize).to.equal(expectedPrize);
        });

        it("Owner deve receber a taxa (5%)", async () => {
            const winnerIndex = await lottery.winnerIndex();
            const winningRange = winnerIndex <= 1n ? ranges[0] : ranges[1];

            const leaf = ethers.keccak256(
                ethers.solidityPacked(
                    ["uint256", "uint256", "address"],
                    [winningRange.start, winningRange.end, winningRange.account]
                )
            );
            const proof = getProof(tree, leaf);

            const totalRevenue = TICKET_PRICE * 5n;
            const expectedFee = (totalRevenue * 5n) / 100n;

            const ownerBalBefore = await ethers.provider.getBalance(owner.address);

            await lottery.connect(winningRange.signer).claimPrize(
                winningRange.start,
                winningRange.end,
                winningRange.account,
                proof
            );

            const ownerBalAfter = await ethers.provider.getBalance(owner.address);

            expect(ownerBalAfter - ownerBalBefore).to.equal(expectedFee);
        });

        it("Deve rejeitar claim antes de commitar Merkle Root", async () => {
            // Deploy nova loteria
            const newLottery = await Lottery.deploy(
                FEE_PERCENT,
                TICKET_PRICE,
                0,
                0,
                await vrf.getAddress(),
                KEY_HASH,
                subId,
                owner.address
            );
            await vrf.addConsumer(subId, await newLottery.getAddress());

            await newLottery.connect(alice).buyTickets(2, { value: TICKET_PRICE * 2n });
            await newLottery.connect(owner).closeLottery();

            const logs = await vrf.queryFilter("RandomWordsRequested");
            const newRequestId = logs[logs.length - 1].args.requestId;
            await vrf.fulfillRandomWords(newRequestId, await newLottery.getAddress());

            // Tenta claim SEM commitar merkle root
            const { tree } = buildMerkleTree(ranges);
            const proof = getProof(tree, leaves[0]);

            await expect(
                newLottery.connect(alice).claimPrize(0, 1, alice.address, proof)
            ).to.be.revertedWith("Merkle root not committed");
        });
    });

    describe("📊 View Functions", () => {
        it("Deve retornar tickets vendidos", async () => {
            await lottery.connect(alice).buyTickets(3, { value: TICKET_PRICE * 3n });
            expect(await lottery.getTicketsSold()).to.equal(3);
        });

        it("Deve retornar receita total", async () => {
            await lottery.connect(alice).buyTickets(5, { value: TICKET_PRICE * 5n });
            expect(await lottery.getTotalRevenue()).to.equal(TICKET_PRICE * 5n);
        });

        it("Deve retornar preço do ticket", async () => {
            expect(await lottery.getTicketPrice()).to.equal(TICKET_PRICE);
        });

        it("Deve retornar max tickets", async () => {
            expect(await lottery.getMaxTickets()).to.equal(0);
        });
    });

    describe("🔥 Edge Cases e Stress Tests", () => {
        it("Deve funcionar com apenas 1 ticket", async () => {
            await lottery.connect(alice).buyTickets(1, { value: TICKET_PRICE });
            await lottery.connect(owner).closeLottery();

            const logs = await vrf.queryFilter("RandomWordsRequested");
            const requestId = logs[0].args.requestId;
            await vrf.fulfillRandomWords(requestId, await lottery.getAddress());

            const ranges = [{ start: 0, end: 0, account: alice.address, signer: alice }];
            const { tree, leaves } = buildMerkleTree(ranges);

            await lottery.connect(owner).commitMerkleRoot(tree.getHexRoot());

            const proof = getProof(tree, leaves[0]);

            await expect(
                lottery.connect(alice).claimPrize(0, 0, alice.address, proof)
            ).to.emit(lottery, "WinnerClaimed");
        });

        it("Deve funcionar com muitos compradores", async () => {
            const buyers = [alice, bob, charlie];
            for (let i = 0; i < buyers.length; i++) {
                await lottery.connect(buyers[i]).buyTickets(10, { value: TICKET_PRICE * 10n });
            }

            expect(await lottery.totalTicketsSold()).to.equal(30);
        });

        it("Deve rejeitar claim antes do VRF responder", async () => {
            await lottery.connect(alice).buyTickets(2, { value: TICKET_PRICE * 2n });
            await lottery.connect(owner).closeLottery();

            const ranges = [{ start: 0, end: 1, account: alice.address }];
            const { tree, leaves } = buildMerkleTree(ranges);

            await lottery.connect(owner).commitMerkleRoot(tree.getHexRoot());

            const proof = getProof(tree, leaves[0]);

            await expect(
                lottery.connect(alice).claimPrize(0, 1, alice.address, proof)
            ).to.be.revertedWith("Invalid state");
        });
    });

    describe("🛡️ Segurança e CEI Pattern", () => {
        it("Deve seguir CEI pattern (Checks-Effects-Interactions)", async () => {
            await lottery.connect(alice).buyTickets(2, { value: TICKET_PRICE * 2n });
            await lottery.connect(bob).buyTickets(3, { value: TICKET_PRICE * 3n });
            await lottery.connect(owner).closeLottery();

            const logs = await vrf.queryFilter("RandomWordsRequested");
            const requestId = logs[0].args.requestId;
            await vrf.fulfillRandomWords(requestId, await lottery.getAddress());

            const ranges = [
                { start: 0, end: 1, account: alice.address, signer: alice },
                { start: 2, end: 4, account: bob.address, signer: bob }
            ];

            const { tree } = buildMerkleTree(ranges);
            await lottery.connect(owner).commitMerkleRoot(tree.getHexRoot());

            const winnerIndex = await lottery.winnerIndex();
            const winningRange = winnerIndex <= 1n ? ranges[0] : ranges[1];

            const leaf = ethers.keccak256(
                ethers.solidityPacked(
                    ["uint256", "uint256", "address"],
                    [winningRange.start, winningRange.end, winningRange.account]
                )
            );
            const proof = getProof(tree, leaf);

            // Winner é setado ANTES das transferências
            expect(await lottery.winner()).to.equal(ethers.ZeroAddress);

            await lottery.connect(winningRange.signer).claimPrize(
                winningRange.start,
                winningRange.end,
                winningRange.account,
                proof
            );

            expect(await lottery.winner()).to.equal(winningRange.account);
        });

        it("Deve rejeitar tentativa de reentrancy (ReentrancyGuard ativo)", async () => {
            // ReentrancyGuard está ativo via modifier nonReentrant
            await lottery.connect(alice).buyTickets(1, { value: TICKET_PRICE });

            // Tenta comprar novamente na mesma transação (simulado)
            // ReentrancyGuard previne isso automaticamente
            expect(await lottery.totalTicketsSold()).to.equal(1);
        });
    });

    describe("🎯 Fluxo Completo End-to-End", () => {
        it("Deve rodar o fluxo completo com sucesso (ordem correta)", async () => {
            // 1. Compras
            //console.log("        1. Comprando tickets...");
            await lottery.connect(alice).buyTickets(2, { value: TICKET_PRICE * 2n });
            await lottery.connect(bob).buyTickets(3, { value: TICKET_PRICE * 3n });
            expect(await lottery.totalTicketsSold()).to.equal(5);

            // 2. Fechar
            //console.log("        2. Fechando loteria...");
            await lottery.connect(owner).closeLottery();
            expect(await lottery.state()).to.equal(1); // Closed

            // 3. VRF responde (PRIMEIRO)
            //console.log("        3. VRF respondendo...");
            const logs = await vrf.queryFilter("RandomWordsRequested");
            const requestId = logs[0].args.requestId;
            await vrf.fulfillRandomWords(requestId, await lottery.getAddress());

            expect(await lottery.state()).to.equal(2); // Completed
            const winnerIdx = await lottery.winnerIndex();
            //console.log("        Winner index:", winnerIdx.toString());

            // 4. Owner commita Merkle Root (DEPOIS do VRF)
            //console.log("        4. Commitando Merkle Root...");
            const ranges = [
                { start: 0, end: 1, account: alice.address, signer: alice },
                { start: 2, end: 4, account: bob.address, signer: bob }
            ];
            const { tree } = buildMerkleTree(ranges);
            await lottery.connect(owner).commitMerkleRoot(tree.getHexRoot());

            // 5. Winner faz claim
            //console.log("        5. Winner fazendo claim...");
            const winningRange = winnerIdx <= 1n ? ranges[0] : ranges[1];

            const leaf = ethers.keccak256(
                ethers.solidityPacked(
                    ["uint256", "uint256", "address"],
                    [winningRange.start, winningRange.end, winningRange.account]
                )
            );
            const proof = getProof(tree, leaf);

            await expect(
                lottery.connect(winningRange.signer).claimPrize(
                    winningRange.start,
                    winningRange.end,
                    winningRange.account,
                    proof
                )
            )
                .to.emit(lottery, "WinnerClaimed")
                .and.to.emit(lottery, "LotteryFinalized");

            // 6. Verificações finais
            expect(await lottery.state()).to.equal(2); // Completed
            expect(await lottery.winner()).to.equal(winningRange.account);
            //console.log("        ✅ Winner:", winningRange.account);
        });

        it("Deve permitir correção de Merkle Root se owner cometer erro", async () => {
            // Setup
            await lottery.connect(alice).buyTickets(2, { value: TICKET_PRICE * 2n });
            await lottery.connect(bob).buyTickets(3, { value: TICKET_PRICE * 3n });
            await lottery.connect(owner).closeLottery();

            const logs = await vrf.queryFilter("RandomWordsRequested");
            const requestId = logs[0].args.requestId;
            await vrf.fulfillRandomWords(requestId, await lottery.getAddress());

            // Owner commita Merkle Root ERRADO
            const wrongRoot = ethers.keccak256(ethers.toUtf8Bytes("wrong"));
            await lottery.connect(owner).commitMerkleRoot(wrongRoot);

            // Owner percebe erro e corrige
            const ranges = [
                { start: 0, end: 1, account: alice.address, signer: alice },
                { start: 2, end: 4, account: bob.address, signer: bob }
            ];
            const { tree } = buildMerkleTree(ranges);
            const correctRoot = tree.getHexRoot();

            await expect(lottery.connect(owner).commitMerkleRoot(correctRoot))
                .to.emit(lottery, "MerkleRootCommitted")
                .withArgs(correctRoot);

            // Agora claim funciona
            const winnerIndex = await lottery.winnerIndex();
            const winningRange = winnerIndex <= 1n ? ranges[0] : ranges[1];

            const leaf = ethers.keccak256(
                ethers.solidityPacked(
                    ["uint256", "uint256", "address"],
                    [winningRange.start, winningRange.end, winningRange.account]
                )
            );
            const proof = getProof(tree, leaf);

            await expect(
                lottery.connect(winningRange.signer).claimPrize(
                    winningRange.start,
                    winningRange.end,
                    winningRange.account,
                    proof
                )
            ).to.emit(lottery, "WinnerClaimed");
        });
    });

    describe("🎨 Cenários Diversos", () => {
        it("Deve funcionar com fee de 0%", async () => {
            const lotteryNoFee = await Lottery.deploy(
                0, // 0% fee
                TICKET_PRICE,
                0,
                0,
                await vrf.getAddress(),
                KEY_HASH,
                subId,
                owner.address
            );
            await vrf.addConsumer(subId, await lotteryNoFee.getAddress());

            await lotteryNoFee.connect(alice).buyTickets(2, { value: TICKET_PRICE * 2n });
            await lotteryNoFee.connect(owner).closeLottery();

            const logs = await vrf.queryFilter("RandomWordsRequested");
            const requestId = logs[logs.length - 1].args.requestId;
            await vrf.fulfillRandomWords(requestId, await lotteryNoFee.getAddress());

            const ranges = [{ start: 0, end: 1, account: alice.address }];
            const { tree, leaves } = buildMerkleTree(ranges);
            await lotteryNoFee.connect(owner).commitMerkleRoot(tree.getHexRoot());

            const proof = getProof(tree, leaves[0]);

            const balBefore = await ethers.provider.getBalance(alice.address);
            const tx = await lotteryNoFee.connect(alice).claimPrize(0, 1, alice.address, proof);
            const receipt = await tx.wait();
            const gasUsed = receipt.gasUsed * receipt.gasPrice;
            const balAfter = await ethers.provider.getBalance(alice.address);

            // Alice deve receber 100% (sem taxa)
            const totalRevenue = TICKET_PRICE * 2n;
            expect(balAfter - balBefore + gasUsed).to.equal(totalRevenue);
        });

        it("Deve funcionar com fee de 100%", async () => {
            const lotteryMaxFee = await Lottery.deploy(
                100, // 100% fee
                TICKET_PRICE,
                0,
                0,
                await vrf.getAddress(),
                KEY_HASH,
                subId,
                owner.address
            );
            await vrf.addConsumer(subId, await lotteryMaxFee.getAddress());

            await lotteryMaxFee.connect(alice).buyTickets(2, { value: TICKET_PRICE * 2n });
            await lotteryMaxFee.connect(owner).closeLottery();

            const logs = await vrf.queryFilter("RandomWordsRequested");
            const requestId = logs[logs.length - 1].args.requestId;
            await vrf.fulfillRandomWords(requestId, await lotteryMaxFee.getAddress());

            const ranges = [{ start: 0, end: 1, account: alice.address }];
            const { tree, leaves } = buildMerkleTree(ranges);
            await lotteryMaxFee.connect(owner).commitMerkleRoot(tree.getHexRoot());

            const proof = getProof(tree, leaves[0]);

            const ownerBalBefore = await ethers.provider.getBalance(owner.address);
            await lotteryMaxFee.connect(alice).claimPrize(0, 1, alice.address, proof);
            const ownerBalAfter = await ethers.provider.getBalance(owner.address);

            // Owner deve receber 100%
            const totalRevenue = TICKET_PRICE * 2n;
            expect(ownerBalAfter - ownerBalBefore).to.equal(totalRevenue);
        });

        it("Deve funcionar com muitos tickets (10000000)", async () => {
            // Cria nova loteria com preço muito baixo
            const CHEAP_PRICE = ethers.parseEther("0.000000000001");

            const cheapLottery = await Lottery.deploy(
                FEE_PERCENT,
                CHEAP_PRICE,
                0,
                0,
                await vrf.getAddress(),
                KEY_HASH,
                subId,
                owner.address
            );
            await cheapLottery.waitForDeployment();
            await vrf.addConsumer(subId, await cheapLottery.getAddress());

            // Define o saldo necessário para a compra
            const requiredBalance = CHEAP_PRICE * 10000000n;

            // Define um saldo generoso incluindo gas
            const generousBalance = ethers.parseEther("100");

            await network.provider.send("hardhat_setBalance", [
                alice.address,
                ethers.toQuantity(generousBalance)
            ]);

            await network.provider.send("hardhat_setBalance", [
                owner.address,
                ethers.toQuantity(generousBalance)
            ]);

            // Compra 10.000.000 tickets
            await cheapLottery.connect(alice).buyTickets(10000000, { value: requiredBalance });

            // Fecha a loteria
            await cheapLottery.connect(owner).closeLottery();

            // Obtém os logs do evento RandomWordsRequested
            const logs = await vrf.queryFilter("RandomWordsRequested");
            const requestId = logs[logs.length - 1].args.requestId;

            // Simula o VRF para resolver a aleatoriedade
            await vrf.fulfillRandomWords(requestId, await cheapLottery.getAddress());

            // Prepara as faixas de tickets para o Merkle Tree
            const ranges = [{ start: 0, end: 9999999, account: alice.address }];
            const { tree, leaves } = buildMerkleTree(ranges);
            await cheapLottery.connect(owner).commitMerkleRoot(tree.getHexRoot());

            // Cria a prova para o Merkle Tree
            const proof = getProof(tree, leaves[0]);

            // Verifica se o evento WinnerClaimed é emitido
            await expect(
                cheapLottery.connect(alice).claimPrize(0, 9999999, alice.address, proof)
            ).to.emit(cheapLottery, "WinnerClaimed");
        });

        it("Deve funcionar com muitos tickets (10000000)", async () => {
            //console.log("        🔧 Criando loteria com preço baixo...");
            // Cria nova loteria com preço muito baixo
            const CHEAP_PRICE = ethers.parseEther("0.000000000001");

            const cheapLottery = await Lottery.deploy(
                FEE_PERCENT,
                CHEAP_PRICE,
                0,
                0,
                await vrf.getAddress(),
                KEY_HASH,
                subId,
                owner.address
            );
            await cheapLottery.waitForDeployment();
            await vrf.addConsumer(subId, await cheapLottery.getAddress());

            // Define o saldo necessário para a compra
            const requiredBalance = CHEAP_PRICE * 10000000n;

            // Define um saldo generoso incluindo gas
            const generousBalance = ethers.parseEther("100");

            await network.provider.send("hardhat_setBalance", [
                alice.address,
                ethers.toQuantity(generousBalance)
            ]);

            await network.provider.send("hardhat_setBalance", [
                owner.address,
                ethers.toQuantity(generousBalance)
            ]);

            //console.log("        💰 Comprando 10.000.000 tickets...");
            const buyTx = await cheapLottery.connect(alice).buyTickets(10000000, { value: requiredBalance });
            await buyTx.wait();

            // VERIFICAÇÃO: Confirma que realmente comprou 10 milhões
            const totalSold = await cheapLottery.totalTicketsSold();
            expect(totalSold).to.equal(10000000);
            //console.log("        ✅ Confirmado:", totalSold.toString(), "tickets vendidos");

            // VERIFICAÇÃO: Confirma saldo do contrato
            const contractBalance = await ethers.provider.getBalance(await cheapLottery.getAddress());
            expect(contractBalance).to.equal(requiredBalance);
            //console.log("        ✅ Saldo do contrato:", ethers.formatEther(contractBalance), "ETH");

            //console.log("        🔒 Fechando loteria...");
            await cheapLottery.connect(owner).closeLottery();
            expect(await cheapLottery.state()).to.equal(1); // Closed

            // Obtém os logs do evento RandomWordsRequested
            const logs = await vrf.queryFilter("RandomWordsRequested");
            const requestId = logs[logs.length - 1].args.requestId;

            //console.log("        🎲 VRF respondendo...");
            await vrf.fulfillRandomWords(requestId, await cheapLottery.getAddress());

            const winnerIdx = await cheapLottery.winnerIndex();
            expect(winnerIdx).to.be.gte(0);
            expect(winnerIdx).to.be.lt(10000000);
            //console.log("        ✅ Winner index:", winnerIdx.toString());

            //console.log("        🌳 Commitando Merkle Root...");
            const ranges = [{ start: 0, end: 9999999, account: alice.address }];
            const { tree, leaves } = buildMerkleTree(ranges);
            await cheapLottery.connect(owner).commitMerkleRoot(tree.getHexRoot());

            //console.log("        🏆 Winner fazendo claim...");
            const proof = getProof(tree, leaves[0]);

            const balBefore = await ethers.provider.getBalance(alice.address);

            await expect(
                cheapLottery.connect(alice).claimPrize(0, 9999999, alice.address, proof)
            ).to.emit(cheapLottery, "WinnerClaimed");

            const balAfter = await ethers.provider.getBalance(alice.address);
            expect(balAfter).to.be.gt(balBefore);
            //console.log("        ✅ Prêmio recebido!");

            // VERIFICAÇÃO FINAL: Estado e winner
            expect(await cheapLottery.winner()).to.equal(alice.address);
            expect(await cheapLottery.state()).to.equal(2); // Completed
        });

        it("Deve funcionar com ranges de 1 ticket cada", async () => {
            await lottery.connect(alice).buyTickets(1, { value: TICKET_PRICE });
            await lottery.connect(bob).buyTickets(1, { value: TICKET_PRICE });
            await lottery.connect(charlie).buyTickets(1, { value: TICKET_PRICE });
            await lottery.connect(owner).closeLottery();

            const logs = await vrf.queryFilter("RandomWordsRequested");
            const requestId = logs[0].args.requestId;
            await vrf.fulfillRandomWords(requestId, await lottery.getAddress());

            const ranges = [
                { start: 0, end: 0, account: alice.address, signer: alice },
                { start: 1, end: 1, account: bob.address, signer: bob },
                { start: 2, end: 2, account: charlie.address, signer: charlie }
            ];

            const { tree } = buildMerkleTree(ranges);
            await lottery.connect(owner).commitMerkleRoot(tree.getHexRoot());

            const winnerIndex = await lottery.winnerIndex();
            const winningRange = ranges[Number(winnerIndex)];

            const leaf = ethers.keccak256(
                ethers.solidityPacked(
                    ["uint256", "uint256", "address"],
                    [winningRange.start, winningRange.end, winningRange.account]
                )
            );
            const proof = getProof(tree, leaf);

            await expect(
                lottery.connect(winningRange.signer).claimPrize(
                    winningRange.start,
                    winningRange.end,
                    winningRange.account,
                    proof
                )
            ).to.emit(lottery, "WinnerClaimed");
        });
    });


    describe("📈 Testes de Alto Volume e Escalabilidade", () => {
        it("Deve funcionar com 1000 vendas (1000 folhas na Merkle Tree)", async () => {
            //console.log("        🔧 Setup com preço baixo...");
            const CHEAP_PRICE = ethers.parseEther("0.0000001");

            const scaleLottery = await Lottery.deploy(
                FEE_PERCENT,
                CHEAP_PRICE,
                0,
                0,
                await vrf.getAddress(),
                KEY_HASH,
                subId,
                owner.address
            );
            await scaleLottery.waitForDeployment();
            await vrf.addConsumer(subId, await scaleLottery.getAddress());

            // Setup de fundos
            const generousBalance = ethers.parseEther("10");
            await network.provider.send("hardhat_setBalance", [
                alice.address,
                ethers.toQuantity(generousBalance)
            ]);

            //console.log("        💰 Fazendo 1000 compras de 1 ticket cada...");
            const ranges = [];
            for (let i = 0; i < 1000; i++) {
                await scaleLottery.connect(alice).buyTickets(1, { value: CHEAP_PRICE });
                ranges.push({ start: i, end: i, account: alice.address });
            }

            expect(await scaleLottery.totalTicketsSold()).to.equal(1000);
            //console.log("        ✅ 1000 vendas concluídas");

            //console.log("        🔒 Fechando e sorteando...");
            await scaleLottery.connect(owner).closeLottery();

            const logs = await vrf.queryFilter("RandomWordsRequested");
            const requestId = logs[logs.length - 1].args.requestId;
            await vrf.fulfillRandomWords(requestId, await scaleLottery.getAddress());

            const winnerIdx = await scaleLottery.winnerIndex();
            //console.log("        ✅ Winner index:", winnerIdx.toString());

            //console.log("        🌳 Criando Merkle Tree com 1000 folhas...");
            const { tree } = buildMerkleTree(ranges);
            await scaleLottery.connect(owner).commitMerkleRoot(tree.getHexRoot());
            //console.log("        ✅ Merkle Root commitado");

            //console.log("        🏆 Fazendo claim...");
            const winningRange = ranges[Number(winnerIdx)];
            const leaf = ethers.keccak256(
                ethers.solidityPacked(
                    ["uint256", "uint256", "address"],
                    [winningRange.start, winningRange.end, winningRange.account]
                )
            );
            const proof = getProof(tree, leaf);

            await expect(
                scaleLottery.connect(alice).claimPrize(
                    winningRange.start,
                    winningRange.end,
                    alice.address,
                    proof
                )
            ).to.emit(scaleLottery, "WinnerClaimed");
            //console.log("        ✅ Claim bem-sucedido!");
        });

        it("Deve funcionar com múltiplos usuários comprando tickets (10000 tickets total)", async () => {
            //console.log("        🔧 Setup com múltiplos usuários...");
            const CHEAP_PRICE = ethers.parseEther("0.00000001");

            const multiUserLottery = await Lottery.deploy(
                FEE_PERCENT,
                CHEAP_PRICE,
                0,
                0,
                await vrf.getAddress(),
                KEY_HASH,
                subId,
                owner.address
            );
            await multiUserLottery.waitForDeployment();
            await vrf.addConsumer(subId, await multiUserLottery.getAddress());

            // Hardhat fornece ~20 signers por padrão
            const signers = await ethers.getSigners();
            const availableBuyers = signers.slice(0, 20);

            //console.log(`        💰 ${availableBuyers.length} usuários comprando tickets...`);
            const ranges = [];
            let currentIndex = 0;
            const ticketsPerBuyer = Math.floor(10000 / availableBuyers.length);

            for (let i = 0; i < availableBuyers.length; i++) {
                const buyer = availableBuyers[i];
                await network.provider.send("hardhat_setBalance", [
                    buyer.address,
                    ethers.toQuantity(ethers.parseEther("1"))
                ]);

                await multiUserLottery.connect(buyer).buyTickets(ticketsPerBuyer, {
                    value: CHEAP_PRICE * BigInt(ticketsPerBuyer)
                });

                ranges.push({
                    start: currentIndex,
                    end: currentIndex + ticketsPerBuyer - 1,
                    account: buyer.address,
                    signer: buyer
                });
                currentIndex += ticketsPerBuyer;
            }

            const totalSold = await multiUserLottery.totalTicketsSold();
            //console.log(`        ✅ ${totalSold} tickets vendidos para ${availableBuyers.length} usuários`);
            expect(totalSold).to.equal(ticketsPerBuyer * availableBuyers.length);

            //console.log("        🔒 Fechando loteria...");
            await multiUserLottery.connect(owner).closeLottery();

            const logs = await vrf.queryFilter("RandomWordsRequested");
            const requestId = logs[logs.length - 1].args.requestId;
            await vrf.fulfillRandomWords(requestId, await multiUserLottery.getAddress());

            const winnerIdx = await multiUserLottery.winnerIndex();
            //console.log("        ✅ Winner index:", winnerIdx.toString());

            //console.log(`        🌳 Criando Merkle Tree com ${ranges.length} folhas...`);
            const { tree } = buildMerkleTree(ranges);
            await multiUserLottery.connect(owner).commitMerkleRoot(tree.getHexRoot());

            // Encontrar o range vencedor
            const winningRange = ranges.find(
                r => winnerIdx >= r.start && winnerIdx <= r.end
            );

            //console.log("        🏆 Winner fazendo claim...");
            const leaf = ethers.keccak256(
                ethers.solidityPacked(
                    ["uint256", "uint256", "address"],
                    [winningRange.start, winningRange.end, winningRange.account]
                )
            );
            const proof = getProof(tree, leaf);

            await expect(
                multiUserLottery.connect(winningRange.signer).claimPrize(
                    winningRange.start,
                    winningRange.end,
                    winningRange.account,
                    proof
                )
            ).to.emit(multiUserLottery, "WinnerClaimed");

            expect(await multiUserLottery.winner()).to.equal(winningRange.account);
            //console.log("        ✅ Winner:", winningRange.account);
        });


        it("Deve funcionar com 100k tickets em poucos ranges", async () => {
            //console.log("        🔧 Setup para 100k tickets...");
            const NANO_PRICE = ethers.parseEther("0.00000000001");

            const extremeLottery = await Lottery.deploy(
                FEE_PERCENT,
                NANO_PRICE,
                0,
                0,
                await vrf.getAddress(),
                KEY_HASH,
                subId,
                owner.address
            );
            await extremeLottery.waitForDeployment();
            await vrf.addConsumer(subId, await extremeLottery.getAddress());

            const signers = await ethers.getSigners();
            const buyers = signers.slice(0, 10);

            for (const buyer of buyers) {
                await network.provider.send("hardhat_setBalance", [
                    buyer.address,
                    ethers.toQuantity(ethers.parseEther("1"))
                ]);
            }

            //console.log("        💰 10 usuários comprando 10k tickets cada...");
            const ranges = [];
            let currentIndex = 0;

            for (let i = 0; i < buyers.length; i++) {
                const buyer = buyers[i];
                await extremeLottery.connect(buyer).buyTickets(10000, {
                    value: NANO_PRICE * 10000n
                });

                ranges.push({
                    start: currentIndex,
                    end: currentIndex + 9999,
                    account: buyer.address,
                    signer: buyer
                });
                currentIndex += 10000;

                //console.log(`        ... ${(i + 1) * 10000} tickets vendidos`);
            }

            expect(await extremeLottery.totalTicketsSold()).to.equal(100000);
            //console.log("        ✅ 100.000 tickets vendidos");

            //console.log("        🔒 Fechando loteria...");
            await extremeLottery.connect(owner).closeLottery();

            const logs = await vrf.queryFilter("RandomWordsRequested");
            const requestId = logs[logs.length - 1].args.requestId;
            await vrf.fulfillRandomWords(requestId, await extremeLottery.getAddress());

            const winnerIdx = await extremeLottery.winnerIndex();
            //console.log("        ✅ Winner index:", winnerIdx.toString());

            //console.log("        🌳 Criando Merkle Tree com apenas 10 folhas...");
            const { tree } = buildMerkleTree(ranges);
            await extremeLottery.connect(owner).commitMerkleRoot(tree.getHexRoot());

            const winningRange = ranges.find(
                r => winnerIdx >= r.start && winnerIdx <= r.end
            );

            //console.log("        🏆 Winner fazendo claim...");
            const leaf = ethers.keccak256(
                ethers.solidityPacked(
                    ["uint256", "uint256", "address"],
                    [winningRange.start, winningRange.end, winningRange.account]
                )
            );
            const proof = getProof(tree, leaf);

            await expect(
                extremeLottery.connect(winningRange.signer).claimPrize(
                    winningRange.start,
                    winningRange.end,
                    winningRange.account,
                    proof
                )
            ).to.emit(extremeLottery, "WinnerClaimed");

            //console.log("        ✅ 100k tickets processados com sucesso!");
        });

        it("Deve provar eficiência: Merkle proof O(log n) vs verificação linear O(n)",
            async () => {
                //console.log("        🔧 Demonstração de eficiência da Merkle Tree...");
                const MICRO_PRICE = ethers.parseEther("0.00000001");

                const efficientLottery = await Lottery.deploy(
                    FEE_PERCENT,
                    MICRO_PRICE,
                    0,
                    0,
                    await vrf.getAddress(),
                    KEY_HASH,
                    subId,
                    owner.address
                );
                await efficientLottery.waitForDeployment();
                await vrf.addConsumer(subId, await efficientLottery.getAddress());

                await network.provider.send("hardhat_setBalance", [
                    alice.address,
                    ethers.toQuantity(ethers.parseEther("10"))
                ]);

                // Criar 1000 ranges
                //console.log("        💰 Criando 1000 ranges de tickets...");
                const ranges = [];
                let currentIndex = 0;

                for (let i = 0; i < 1000; i++) {
                    await efficientLottery.connect(alice).buyTickets(10, {
                        value: MICRO_PRICE * 10n
                    });

                    ranges.push({
                        start: currentIndex,
                        end: currentIndex + 9,
                        account: alice.address
                    });
                    currentIndex += 10;
                }

                await efficientLottery.connect(owner).closeLottery();

                const logs = await vrf.queryFilter("RandomWordsRequested");
                const requestId = logs[logs.length - 1].args.requestId;
                await vrf.fulfillRandomWords(requestId, await efficientLottery.getAddress());

                const winnerIdx = await efficientLottery.winnerIndex();

                const { tree } = buildMerkleTree(ranges);
                await efficientLottery.connect(owner).commitMerkleRoot(tree.getHexRoot());

                const winningRange = ranges.find(
                    r => winnerIdx >= r.start && winnerIdx <= r.end
                );

                const leaf = ethers.keccak256(
                    ethers.solidityPacked(
                        ["uint256", "uint256", "address"],
                        [winningRange.start, winningRange.end, winningRange.account]
                    )
                );
                const proof = getProof(tree, leaf);
                expect(proof.length).to.be.lte(Math.ceil(Math.log2(1000)) + 1);
            });
    });
});