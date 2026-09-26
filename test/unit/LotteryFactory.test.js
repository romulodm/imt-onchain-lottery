const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("LotteryFactory - Testes Completos", function () {
    let vrf, Factory, factory;
    let owner, alice, bob;
    let subId;

    const BASE_FEE = ethers.parseEther("0.25");
    const GAS_PRICE_LINK = 1e9;
    const TICKET_PRICE = ethers.parseEther("0.01");
    const FEE_PERCENT = 5;
    const KEY_HASH = ethers.keccak256(ethers.toUtf8Bytes("key-hash"));

    // ✅ Usar nome totalmente qualificado para resolver conflito
    const FACTORY_CONTRACT = "contracts/factories/LotteryFactory.sol:LotteryFactory";
    const LOTTERY_CONTRACT = "contracts/baselines/Lottery.sol:Lottery";

    beforeEach(async () => {
        [owner, alice, bob] = await ethers.getSigners();

        // Deploy VRF Mock
        const VRFMock = await ethers.getContractFactory("VRFMockV2_5");
        vrf = await VRFMock.deploy(BASE_FEE, GAS_PRICE_LINK, -1);
        await vrf.waitForDeployment();

        // Criar subscription
        const tx = await vrf.createSubscription();
        const receipt = await tx.wait();
        subId = receipt.logs[0].args.subId;

        await vrf.fundSubscription(subId, ethers.parseEther("10"));

        // Deploy Factory usando nome qualificado
        Factory = await ethers.getContractFactory(FACTORY_CONTRACT);
        factory = await Factory.deploy();
        await factory.waitForDeployment();
    });

    describe("🏭 Deploy e Configuração", () => {
        it("Deve deployar com owner correto", async () => {
            expect(await factory.owner()).to.equal(owner.address);
        });

        it("Deve iniciar com array vazio de loterias", async () => {
            const lotteries = await factory.getAllLotteries();
            expect(lotteries.length).to.equal(0);
        });
    });

    describe("🎰 Criação de Loterias", () => {
        it("Owner deve conseguir criar loteria", async () => {
            const tx = await factory.connect(owner).createLottery(
                FEE_PERCENT,
                TICKET_PRICE,
                0,
                0,
                await vrf.getAddress(),
                KEY_HASH,
                subId
            );

            const receipt = await tx.wait();
            const event = receipt.logs.find(log => {
                try {
                    return factory.interface.parseLog(log).name === "LotteryCreated";
                } catch {
                    return false;
                }
            });

            expect(event).to.not.be.undefined;

            const parsedEvent = factory.interface.parseLog(event);
            const lotteryAddress = parsedEvent.args.lottery;
            const index = parsedEvent.args.index;

            expect(lotteryAddress).to.not.equal(ethers.ZeroAddress);
            expect(index).to.equal(0);
        });

        it("Deve emitir evento LotteryCreated com dados corretos", async () => {
            await expect(
                factory.connect(owner).createLottery(
                    FEE_PERCENT,
                    TICKET_PRICE,
                    0,
                    0,
                    await vrf.getAddress(),
                    KEY_HASH,
                    subId
                )
            ).to.emit(factory, "LotteryCreated");
        });

        it("Loteria criada deve ter parâmetros corretos", async () => {
            const tx = await factory.connect(owner).createLottery(
                FEE_PERCENT,
                TICKET_PRICE,
                0,
                100, // maxTickets
                await vrf.getAddress(),
                KEY_HASH,
                subId
            );

            const receipt = await tx.wait();
            const event = receipt.logs.find(log => {
                try {
                    return factory.interface.parseLog(log).name === "LotteryCreated";
                } catch {
                    return false;
                }
            });

            const lotteryAddress = factory.interface.parseLog(event).args.lottery;

            const Lottery = await ethers.getContractFactory(LOTTERY_CONTRACT);
            const lottery = Lottery.attach(lotteryAddress);

            expect(await lottery.ticketPrice()).to.equal(TICKET_PRICE);
            expect(await lottery.ownerFeePercent()).to.equal(FEE_PERCENT);
            expect(await lottery.maxTickets()).to.equal(100);
            expect(await lottery.lotteryOwner()).to.equal(owner.address);
            expect(await lottery.state()).to.equal(0); // Open
        });

        it("Não-owner não deve conseguir criar loteria", async () => {
            await expect(
                factory.connect(alice).createLottery(
                    FEE_PERCENT,
                    TICKET_PRICE,
                    0,
                    0,
                    await vrf.getAddress(),
                    KEY_HASH,
                    subId
                )
            ).to.be.revertedWith("Not factory owner");
        });

        it("Deve conseguir criar múltiplas loterias", async () => {
            await factory.connect(owner).createLottery(
                FEE_PERCENT,
                TICKET_PRICE,
                0,
                0,
                await vrf.getAddress(),
                KEY_HASH,
                subId
            );

            await factory.connect(owner).createLottery(
                10, // Diferente fee
                ethers.parseEther("0.02"), // Diferente price
                0,
                0,
                await vrf.getAddress(),
                KEY_HASH,
                subId
            );

            await factory.connect(owner).createLottery(
                3,
                ethers.parseEther("0.05"),
                0,
                0,
                await vrf.getAddress(),
                KEY_HASH,
                subId
            );

            const lotteries = await factory.getAllLotteries();
            expect(lotteries.length).to.equal(3);
        });

        it("Índices devem ser sequenciais", async () => {
            // Lottery 1
            const tx1 = await factory.connect(owner).createLottery(
                FEE_PERCENT, TICKET_PRICE, 0, 0,
                await vrf.getAddress(), KEY_HASH, subId
            );
            const receipt1 = await tx1.wait();
            const event1 = receipt1.logs.find(log => {
                try {
                    return factory.interface.parseLog(log).name === "LotteryCreated";
                } catch {
                    return false;
                }
            });
            const index1 = factory.interface.parseLog(event1).args.index;
            expect(index1).to.equal(0);

            // Lottery 2
            const tx2 = await factory.connect(owner).createLottery(
                FEE_PERCENT, TICKET_PRICE, 0, 0,
                await vrf.getAddress(), KEY_HASH, subId
            );
            const receipt2 = await tx2.wait();
            const event2 = receipt2.logs.find(log => {
                try {
                    return factory.interface.parseLog(log).name === "LotteryCreated";
                } catch {
                    return false;
                }
            });
            const index2 = factory.interface.parseLog(event2).args.index;
            expect(index2).to.equal(1);

            // Lottery 3
            const tx3 = await factory.connect(owner).createLottery(
                FEE_PERCENT, TICKET_PRICE, 0, 0,
                await vrf.getAddress(), KEY_HASH, subId
            );
            const receipt3 = await tx3.wait();
            const event3 = receipt3.logs.find(log => {
                try {
                    return factory.interface.parseLog(log).name === "LotteryCreated";
                } catch {
                    return false;
                }
            });
            const index3 = factory.interface.parseLog(event3).args.index;
            expect(index3).to.equal(2);
        });

        it("Cada loteria deve ter endereço único", async () => {
            const tx1 = await factory.connect(owner).createLottery(
                FEE_PERCENT, TICKET_PRICE, 0, 0,
                await vrf.getAddress(), KEY_HASH, subId
            );
            const receipt1 = await tx1.wait();
            const event1 = receipt1.logs.find(log => {
                try {
                    return factory.interface.parseLog(log).name === "LotteryCreated";
                } catch {
                    return false;
                }
            });
            const addr1 = factory.interface.parseLog(event1).args.lottery;

            const tx2 = await factory.connect(owner).createLottery(
                FEE_PERCENT, TICKET_PRICE, 0, 0,
                await vrf.getAddress(), KEY_HASH, subId
            );
            const receipt2 = await tx2.wait();
            const event2 = receipt2.logs.find(log => {
                try {
                    return factory.interface.parseLog(log).name === "LotteryCreated";
                } catch {
                    return false;
                }
            });
            const addr2 = factory.interface.parseLog(event2).args.lottery;

            expect(addr1).to.not.equal(addr2);
        });
    });

    describe("📋 getAllLotteries", () => {
        it("Deve retornar array vazio inicialmente", async () => {
            const lotteries = await factory.getAllLotteries();
            expect(lotteries).to.be.an("array");
            expect(lotteries.length).to.equal(0);
        });

        it("Deve retornar todos os endereços criados", async () => {
            const tx1 = await factory.connect(owner).createLottery(
                FEE_PERCENT, TICKET_PRICE, 0, 0,
                await vrf.getAddress(), KEY_HASH, subId
            );
            const receipt1 = await tx1.wait();
            const event1 = receipt1.logs.find(log => {
                try {
                    return factory.interface.parseLog(log).name === "LotteryCreated";
                } catch {
                    return false;
                }
            });
            const addr1 = factory.interface.parseLog(event1).args.lottery;

            const tx2 = await factory.connect(owner).createLottery(
                FEE_PERCENT, TICKET_PRICE, 0, 0,
                await vrf.getAddress(), KEY_HASH, subId
            );
            const receipt2 = await tx2.wait();
            const event2 = receipt2.logs.find(log => {
                try {
                    return factory.interface.parseLog(log).name === "LotteryCreated";
                } catch {
                    return false;
                }
            });
            const addr2 = factory.interface.parseLog(event2).args.lottery;

            const lotteries = await factory.getAllLotteries();

            expect(lotteries.length).to.equal(2);
            expect(lotteries[0]).to.equal(addr1);
            expect(lotteries[1]).to.equal(addr2);
        });

        it("Ordem deve ser mantida (FIFO)", async () => {
            const addresses = [];

            for (let i = 0; i < 5; i++) {
                const tx = await factory.connect(owner).createLottery(
                    FEE_PERCENT, TICKET_PRICE, 0, 0,
                    await vrf.getAddress(), KEY_HASH, subId
                );
                const receipt = await tx.wait();
                const event = receipt.logs.find(log => {
                    try {
                        return factory.interface.parseLog(log).name === "LotteryCreated";
                    } catch {
                        return false;
                    }
                });
                addresses.push(factory.interface.parseLog(event).args.lottery);
            }

            const lotteries = await factory.getAllLotteries();

            expect(lotteries.length).to.equal(5);
            for (let i = 0; i < 5; i++) {
                expect(lotteries[i]).to.equal(addresses[i]);
            }
        });
    });

    describe("🔗 Integração Completa", () => {
        it("Loteria criada deve ser funcional (comprar tickets)", async () => {
            const tx = await factory.connect(owner).createLottery(
                FEE_PERCENT,
                TICKET_PRICE,
                0,
                0,
                await vrf.getAddress(),
                KEY_HASH,
                subId
            );

            const receipt = await tx.wait();
            const event = receipt.logs.find(log => {
                try {
                    return factory.interface.parseLog(log).name === "LotteryCreated";
                } catch {
                    return false;
                }
            });
            const lotteryAddress = factory.interface.parseLog(event).args.lottery;

            const Lottery = await ethers.getContractFactory(LOTTERY_CONTRACT);
            const lottery = Lottery.attach(lotteryAddress);

            // Adiciona lottery como consumer do VRF
            await vrf.addConsumer(subId, lotteryAddress);

            // Alice compra tickets
            await expect(
                lottery.connect(alice).buyTickets(5, { value: TICKET_PRICE * 5n })
            ).to.emit(lottery, "TicketsPurchased");

            expect(await lottery.totalTicketsSold()).to.equal(5);
        });

        it("Loteria criada deve completar fluxo completo", async () => {
            // 1. Criar loteria
            const tx = await factory.connect(owner).createLottery(
                FEE_PERCENT,
                TICKET_PRICE,
                0,
                0,
                await vrf.getAddress(),
                KEY_HASH,
                subId
            );

            const receipt = await tx.wait();
            const event = receipt.logs.find(log => {
                try {
                    return factory.interface.parseLog(log).name === "LotteryCreated";
                } catch {
                    return false;
                }
            });
            const lotteryAddress = factory.interface.parseLog(event).args.lottery;

            const Lottery = await ethers.getContractFactory(LOTTERY_CONTRACT);
            const lottery = Lottery.attach(lotteryAddress);

            await vrf.addConsumer(subId, lotteryAddress);

            // 2. Comprar tickets
            await lottery.connect(alice).buyTickets(2, { value: TICKET_PRICE * 2n });
            await lottery.connect(bob).buyTickets(3, { value: TICKET_PRICE * 3n });

            // 3. Fechar
            await lottery.connect(owner).closeLottery();
            expect(await lottery.state()).to.equal(1); // Closed

            // 4. VRF responde
            const logs = await vrf.queryFilter("RandomWordsRequested");
            const requestId = logs[logs.length - 1].args.requestId;
            await vrf.fulfillRandomWords(requestId, lotteryAddress);

            expect(await lottery.state()).to.equal(2); // Completed

            // 5. Verificar winner index
            const winnerIdx = await lottery.winnerIndex();
            expect(winnerIdx).to.be.lessThan(5);
        });

        it("Múltiplas loterias devem funcionar independentemente", async () => {
            // Criar 2 loterias
            const tx1 = await factory.connect(owner).createLottery(
                FEE_PERCENT, TICKET_PRICE, 0, 0,
                await vrf.getAddress(), KEY_HASH, subId
            );
            const receipt1 = await tx1.wait();
            const event1 = receipt1.logs.find(log => {
                try {
                    return factory.interface.parseLog(log).name === "LotteryCreated";
                } catch {
                    return false;
                }
            });
            const addr1 = factory.interface.parseLog(event1).args.lottery;

            const tx2 = await factory.connect(owner).createLottery(
                FEE_PERCENT, TICKET_PRICE, 0, 0,
                await vrf.getAddress(), KEY_HASH, subId
            );
            const receipt2 = await tx2.wait();
            const event2 = receipt2.logs.find(log => {
                try {
                    return factory.interface.parseLog(log).name === "LotteryCreated";
                } catch {
                    return false;
                }
            });
            const addr2 = factory.interface.parseLog(event2).args.lottery;

            const Lottery = await ethers.getContractFactory(LOTTERY_CONTRACT);
            const lottery1 = Lottery.attach(addr1);
            const lottery2 = Lottery.attach(addr2);

            await vrf.addConsumer(subId, addr1);
            await vrf.addConsumer(subId, addr2);

            // Compras em cada loteria
            await lottery1.connect(alice).buyTickets(3, { value: TICKET_PRICE * 3n });
            await lottery2.connect(bob).buyTickets(5, { value: TICKET_PRICE * 5n });

            expect(await lottery1.totalTicketsSold()).to.equal(3);
            expect(await lottery2.totalTicketsSold()).to.equal(5);

            expect(await lottery1.state()).to.equal(0); // Open
            expect(await lottery2.state()).to.equal(0); // Open
        });
    });

    describe("⚡ Gas e Performance", () => {
        it("createLottery deve consumir gas razoável", async () => {
            const tx = await factory.connect(owner).createLottery(
                FEE_PERCENT, TICKET_PRICE, 0, 0,
                await vrf.getAddress(), KEY_HASH, subId
            );
            const receipt = await tx.wait();

            console.log("        Gas usado em createLottery:", receipt.gasUsed.toString());

            // Deploy de contrato consome bastante gas (~3M é normal)
            // Com otimizações immutable, deve ficar próximo de 3M
            expect(receipt.gasUsed).to.be.lessThan(3200000n);
        });

        it("getAllLotteries deve ser eficiente mesmo com muitas loterias", async () => {
            // Criar 10 loterias
            for (let i = 0; i < 10; i++) {
                await factory.connect(owner).createLottery(
                    FEE_PERCENT, TICKET_PRICE, 0, 0,
                    await vrf.getAddress(), KEY_HASH, subId
                );
            }

            // View functions não consomem gas on-chain, mas testamos que não reverte
            expect(await factory.getAllLotteries()).to.have.lengthOf(10);
        });
    });

    describe("🛡️ Edge Cases", () => {
        it("Deve aceitar fee de 0%", async () => {
            const tx = await factory.connect(owner).createLottery(
                0, // 0% fee
                TICKET_PRICE,
                0,
                0,
                await vrf.getAddress(),
                KEY_HASH,
                subId
            );

            await expect(tx).to.emit(factory, "LotteryCreated");
        });

        it("Deve aceitar fee de 100%", async () => {
            const tx = await factory.connect(owner).createLottery(
                100, // 100% fee
                TICKET_PRICE,
                0,
                0,
                await vrf.getAddress(),
                KEY_HASH,
                subId
            );

            await expect(tx).to.emit(factory, "LotteryCreated");
        });

        it("Deve aceitar deadline e maxTickets = 0", async () => {
            const tx = await factory.connect(owner).createLottery(
                FEE_PERCENT,
                TICKET_PRICE,
                0, // sem deadline
                0, // sem maxTickets
                await vrf.getAddress(),
                KEY_HASH,
                subId
            );

            await expect(tx).to.emit(factory, "LotteryCreated");
        });

        it("Deve aceitar valores altos de deadline e maxTickets", async () => {
            const futureDeadline = Math.floor(Date.now() / 1000) + (365 * 24 * 60 * 60); // +1 ano
            const maxTickets = 1000000;

            const tx = await factory.connect(owner).createLottery(
                FEE_PERCENT,
                TICKET_PRICE,
                futureDeadline,
                maxTickets,
                await vrf.getAddress(),
                KEY_HASH,
                subId
            );

            await expect(tx).to.emit(factory, "LotteryCreated");
        });

        it("Deve rejeitar fee > 100%", async () => {
            await expect(
                factory.connect(owner).createLottery(
                    101, // 101% - inválido
                    TICKET_PRICE,
                    0,
                    0,
                    await vrf.getAddress(),
                    KEY_HASH,
                    subId
                )
            ).to.be.revertedWith("Fee percent too high");
        });

        it("Deve rejeitar ticket price = 0", async () => {
            await expect(
                factory.connect(owner).createLottery(
                    FEE_PERCENT,
                    0, // preço zero
                    0,
                    0,
                    await vrf.getAddress(),
                    KEY_HASH,
                    subId
                )
            ).to.be.revertedWith("Ticket price must be positive");
        });

        it("Deve rejeitar VRF coordinator = address(0)", async () => {
            await expect(
                factory.connect(owner).createLottery(
                    FEE_PERCENT,
                    TICKET_PRICE,
                    0,
                    0,
                    ethers.ZeroAddress, // VRF zero
                    KEY_HASH,
                    subId
                )
            ).to.be.reverted;
        });
    });

    describe("📊 Estatísticas", () => {
        it("Deve rastrear número total de loterias criadas", async () => {
            expect((await factory.getAllLotteries()).length).to.equal(0);

            await factory.connect(owner).createLottery(
                FEE_PERCENT, TICKET_PRICE, 0, 0,
                await vrf.getAddress(), KEY_HASH, subId
            );
            expect((await factory.getAllLotteries()).length).to.equal(1);

            await factory.connect(owner).createLottery(
                FEE_PERCENT, TICKET_PRICE, 0, 0,
                await vrf.getAddress(), KEY_HASH, subId
            );
            expect((await factory.getAllLotteries()).length).to.equal(2);

            await factory.connect(owner).createLottery(
                FEE_PERCENT, TICKET_PRICE, 0, 0,
                await vrf.getAddress(), KEY_HASH, subId
            );
            expect((await factory.getAllLotteries()).length).to.equal(3);
        });
    });
});