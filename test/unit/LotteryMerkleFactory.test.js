const { expect } = require("chai");
const { ethers } = require("hardhat");
const { MerkleTree } = require("merkletreejs");
const keccak256 = require("keccak256");

describe("LotteryFactory + LotteryMerkle", function () {
    let vrfCoordinatorV2_5Mock, factory, lottery;
    let owner, alice, bob;

    const BASE_FEE = ethers.parseEther("0.25");
    const GAS_PRICE_LINK = 1e9;
    const TICKET_PRICE = ethers.parseEther("0.01");
    const FEE_PERCENT = 5;
    const KEY_HASH = ethers.keccak256(ethers.toUtf8Bytes("any-key-hash"));

    beforeEach(async () => {
        [owner, alice, bob] = await ethers.getSigners();

        // 1. Deploy do VRF mock
        const VRFCoordinatorV2_5Mock = await ethers.getContractFactory("VRFMockV2_5");
        vrfCoordinatorV2_5Mock = await VRFCoordinatorV2_5Mock.deploy(
            BASE_FEE,
            GAS_PRICE_LINK,
            -1 // native ETH payments
        );
        await vrfCoordinatorV2_5Mock.waitForDeployment();

        // 2. Criar subscription
        const tx = await vrfCoordinatorV2_5Mock.createSubscription();
        const receipt = await tx.wait();
        const subId = receipt.logs[0].args.subId;
        await vrfCoordinatorV2_5Mock.fundSubscription(subId, ethers.parseEther("10"));

        // 3. Deploy da Factory
        const Factory = await ethers.getContractFactory("LotteryMerkleFactory");
        factory = await Factory.deploy();
        await factory.waitForDeployment();

        // 4. Criar loteria pela factory
        const createTx = await factory.createLottery(
            FEE_PERCENT,
            TICKET_PRICE,
            0, // no deadline
            0, // no max tickets
            await vrfCoordinatorV2_5Mock.getAddress(),
            KEY_HASH,
            subId
        );
        const createReceipt = await createTx.wait();
        const lotteryAddr = createReceipt.logs[0].args.lottery;

        // 5. Conectar no contrato da loteria
        const Lottery = await ethers.getContractFactory("LotteryMerkle");
        lottery = Lottery.attach(lotteryAddr);

        // 6. Adicionar como consumer no VRF
        await vrfCoordinatorV2_5Mock.addConsumer(subId, lotteryAddr);
    });

    it("Deve rodar o ciclo completo da loteria criada pela factory", async () => {
        // Compras de tickets
        await lottery.connect(alice).buyTickets(2, { value: TICKET_PRICE * 2n });
        await lottery.connect(bob).buyTickets(3, { value: TICKET_PRICE * 3n });

        // Fechar loteria
        await lottery.connect(owner).closeLottery();

        // Construir MerkleTree off-chain
        const leaves = [];
        for (let i = 0; i < 5; i++) {
            const account = i < 2 ? alice.address : bob.address;
            const leaf = ethers.keccak256(
                ethers.solidityPacked(["uint256", "address"], [i, account])
            );
            leaves.push(leaf);
        }
        const tree = new MerkleTree(leaves, keccak256, { sortPairs: true });
        const root = tree.getHexRoot();
        await lottery.connect(owner).commitMerkleRoot(root);

        // VRF responde
        const events = await vrfCoordinatorV2_5Mock.queryFilter("RandomWordsRequested");
        const requestId = events[0].args.requestId;
        await vrfCoordinatorV2_5Mock.fulfillRandomWords(requestId, await lottery.getAddress());

        const winnerIndex = await lottery.winnerIndex();

        // Perdedor tenta
        const loser = winnerIndex < 2 ? bob : alice;
        const loserIndex = winnerIndex < 2 ? 2 : 0; // bilhete do perdedor (0-1: alice, 2-4: bob)
        const loserLeaf = leaves[loserIndex];
        const loserProof = tree.getHexProof(loserLeaf);

        await expect(
            lottery.connect(loser).claimPrize(loserIndex, loser.address, loserProof)
        ).to.be.revertedWith("Not the winning ticket");

        // Saldo do owner antes do claim
        const ownerBalBefore = await ethers.provider.getBalance(owner.address);

        // Vencedor clama
        const winner = winnerIndex < 2 ? alice : bob;
        const winnerLeaf = leaves[winnerIndex];
        const winnerProof = tree.getHexProof(winnerLeaf);

        const balBefore = await ethers.provider.getBalance(winner.address);
        await lottery.connect(winner).claimPrize(winnerIndex, winner.address, winnerProof);
        const balAfter = await ethers.provider.getBalance(winner.address);
        console.log("Prize recebido pelo vencedor:", ethers.formatEther(balAfter - balBefore));

        const ownerBalAfter = await ethers.provider.getBalance(owner.address);
        const ownerReceived = ownerBalAfter - ownerBalBefore;
        const totalGross = TICKET_PRICE * 5n; // 2+3 tickets
        const expectedFee = (totalGross * BigInt(FEE_PERCENT)) / 100n;

        console.log("Owner recebeu:", ethers.formatEther(ownerReceived));
        console.log("Esperado:", ethers.formatEther(expectedFee));
    });
});
