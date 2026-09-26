const { expect } = require("chai");
const { ethers } = require("hardhat");
const { MerkleTree } = require("merkletreejs");
const keccak256 = require("keccak256");

describe("Lottery with VRF", function () {
    let vrfCoordinatorV2_5Mock;
    let Lottery, lottery;
    let owner, alice, bob;

    const BASE_FEE = ethers.parseEther("0.25");
    const GAS_PRICE_LINK = 1e9;
    const TICKET_PRICE = ethers.parseEther("0.01");
    const FEE_PERCENT = 5;
    const KEY_HASH = ethers.keccak256(ethers.toUtf8Bytes("any-key-hash"));

    beforeEach(async () => {
        [owner, alice, bob] = await ethers.getSigners();

        const VRFCoordinatorV2_5Mock = await ethers.getContractFactory("VRFMockV2_5");
        vrfCoordinatorV2_5Mock = await VRFCoordinatorV2_5Mock.deploy(
            BASE_FEE,
            GAS_PRICE_LINK,
            -1 // native ETH payments
        );
        await vrfCoordinatorV2_5Mock.waitForDeployment();

        const tx = await vrfCoordinatorV2_5Mock.createSubscription();
        const receipt = await tx.wait();
        const subId = receipt.logs[0].args.subId;

        await vrfCoordinatorV2_5Mock.fundSubscription(subId, ethers.parseEther("10"));

        Lottery = await ethers.getContractFactory("LotteryMerkle");
        lottery = await Lottery.deploy(
            FEE_PERCENT,
            TICKET_PRICE,
            0, // no deadline
            0, // no max tickets
            await vrfCoordinatorV2_5Mock.getAddress(),
            KEY_HASH,
            subId,
            owner.address
        );
        await lottery.waitForDeployment();

        await vrfCoordinatorV2_5Mock.addConsumer(subId, await lottery.getAddress());
    });

    it("Deve rodar o ciclo completo da loteria e validar claimPrize", async () => {
        // Compras de tickets
        await lottery.connect(alice).buyTickets(2, { value: TICKET_PRICE * 2n });
        await lottery.connect(bob).buyTickets(3, { value: TICKET_PRICE * 3n });

        // Fechar loteria
        await lottery.connect(owner).closeLottery();

        // Pegar requestId do evento do mock

        // Construir MerkleTree off-chain
        const leaves = [];
        for (let i = 0; i < 5; i++) {
            const account = i < 2 ? alice.address : bob.address;
            const leaf = ethers.keccak256(
                ethers.solidityPacked(["uint256", "address"], [i, account])
            );
            leaves.push(leaf);
        }

        console.log(leaves.length)
        const tree = new MerkleTree(leaves, keccak256, { sortPairs: true });
        const root = tree.getHexRoot();
        await lottery.connect(owner).commitMerkleRoot(root);

        // VRF responde
        const events = await vrfCoordinatorV2_5Mock.queryFilter("RandomWordsRequested");
        const requestId = events[0].args.requestId;

        await vrfCoordinatorV2_5Mock.fulfillRandomWords(requestId, await lottery.getAddress());
        const winnerIndex = await lottery.winnerIndex();

        // 1️⃣ Perdedor tenta primeiro
        const loser = winnerIndex < 2 ? bob : alice;
        const loserIndex = winnerIndex < 2 ? 0 : 2; // índice que não é sorteado
        const loserLeaf = leaves[loserIndex];
        const loserProof = tree.getHexProof(loserLeaf);

        await expect(
            lottery.connect(loser).claimPrize(loserIndex, loser.address, loserProof)
        ).to.be.revertedWith("Not the winning ticket");

        // 2️⃣ Vencedor clama depois
        const winner = winnerIndex < 2 ? alice : bob;
        const winnerLeaf = leaves[winnerIndex];
        const winnerProof = tree.getHexProof(winnerLeaf);

        const balBefore = await ethers.provider.getBalance(winner.address);
        await lottery.connect(winner).claimPrize(winnerIndex, winner.address, winnerProof);
        const balAfter = await ethers.provider.getBalance(winner.address);

        console.log("Prize recebido pelo vencedor:", ethers.formatEther(balAfter - balBefore));
    });
});
