const { expect } = require("chai");
const { ethers } = require("hardhat");
const { MerkleTree } = require("merkletreejs");
const keccak256 = require("keccak256");
const { performance } = require("perf_hooks");

describe("Lottery structure comparisons", function () {
    let owner, alice, bob;
    let vrfCoordinatorV2_5Mock;
    let subscriptionId;

    const BASE_FEE = ethers.parseEther("0.25");
    const GAS_PRICE_LINK = 1e9;
    const TICKET_PRICE = ethers.parseEther("0.01");
    const FEE_PERCENT = 5;
    const KEY_HASH = ethers.keccak256(ethers.toUtf8Bytes("any-key-hash"));
    const TICKET_BATCHES = [5, 10, 20, 40, 60];

    before(async () => {
        [owner, alice, bob] = await ethers.getSigners();

        const VRFCoordinatorV2_5Mock = await ethers.getContractFactory(
            "VRFMockV2_5"
        );
        vrfCoordinatorV2_5Mock = await VRFCoordinatorV2_5Mock.deploy(
            BASE_FEE,
            GAS_PRICE_LINK,
            -1
        );
        await vrfCoordinatorV2_5Mock.waitForDeployment();

        const tx = await vrfCoordinatorV2_5Mock.createSubscription();
        const receipt = await tx.wait();
        subscriptionId = receipt.logs[0].args.subId;

        await vrfCoordinatorV2_5Mock.fundSubscription(
            subscriptionId,
            ethers.parseEther("50")
        );
    });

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
        await vrfCoordinatorV2_5Mock.addConsumer(
            subscriptionId,
            await contract.getAddress()
        );
        return contract;
    }

    async function runScenario(contractName, totalTickets) {
        const contract = await deployLottery(contractName);
        const contractAddress = await contract.getAddress();

        const firstBuyerTickets = Math.ceil(totalTickets / 2);
        const secondBuyerTickets = totalTickets - firstBuyerTickets;

        const receipts = [];

        const timeStart = performance.now();

        if (firstBuyerTickets > 0) {
            const tx = await contract.connect(alice).buyTickets(firstBuyerTickets, {
                value: TICKET_PRICE * BigInt(firstBuyerTickets),
            });
            receipts.push(await tx.wait());
        }

        if (secondBuyerTickets > 0) {
            const tx = await contract.connect(bob).buyTickets(secondBuyerTickets, {
                value: TICKET_PRICE * BigInt(secondBuyerTickets),
            });
            receipts.push(await tx.wait());
        }

        const closeTx = await contract.connect(owner).closeLottery();
        const closeReceipt = await closeTx.wait();

        let root = ethers.ZeroHash;
        let leaves = [];
        let tree;

        if (contractName === "LotteryMerkle") {
            leaves = [];
            for (let i = 0; i < totalTickets; i++) {
                const ticketOwner = i < firstBuyerTickets ? alice.address : bob.address;
                const leaf = ethers.keccak256(
                    ethers.solidityPacked(
                        ["uint256", "address"],
                        [BigInt(i), ticketOwner]
                    )
                );
                leaves.push(leaf);
            }

            tree = new MerkleTree(leaves, keccak256, { sortPairs: true });
            root = tree.getHexRoot();
        }

        const commitTx = await contract
            .connect(owner)
            .commitMerkleRoot(root);
        const commitReceipt = await commitTx.wait();

        const requestId = await contract.randomRequestId();
        const fulfillTx = await vrfCoordinatorV2_5Mock.fulfillRandomWords(
            requestId,
            contractAddress
        );
        const fulfillReceipt = await fulfillTx.wait();

        const winnerIndex = Number(await contract.winnerIndex());
        const winnerSigner =
            winnerIndex < firstBuyerTickets ? alice : bob;

        let proof = [];
        if (contractName === "LotteryMerkle") {
            const winnerLeaf = leaves[winnerIndex];
            proof = tree.getHexProof(winnerLeaf);
        }

        const claimTx = await contract
            .connect(winnerSigner)
            .claimPrize(winnerIndex, winnerSigner.address, proof);
        const claimReceipt = await claimTx.wait();

        const timeEnd = performance.now();

        const buyGas = receipts.reduce(
            (acc, receipt) => acc + receipt.gasUsed,
            0n
        );

        const totalGas =
            buyGas +
            closeReceipt.gasUsed +
            commitReceipt.gasUsed +
            fulfillReceipt.gasUsed +
            claimReceipt.gasUsed;

        return {
            contract: contractName,
            tickets: totalTickets,
            gas: {
                buy: buyGas,
                close: closeReceipt.gasUsed,
                commit: commitReceipt.gasUsed,
                fulfill: fulfillReceipt.gasUsed,
                claim: claimReceipt.gasUsed,
                total: totalGas,
            },
            durationMs: timeEnd - timeStart,
        };
    }

    it("should compare gas usage across implementations", async function () {
        this.timeout(0);

        const contracts = ["LotteryMerkle", "LotteryArray", "LotteryIndexed"];
        const gasResults = {
            LotteryMerkle: [],
            LotteryArray: [],
            LotteryIndexed: [],
        };

        for (const name of contracts) {
            for (const ticketCount of TICKET_BATCHES) {
                const result = await runScenario(name, ticketCount);
                gasResults[name].push(result);
            }
        }

        for (const name of contracts) {
            expect(gasResults[name]).to.have.lengthOf(TICKET_BATCHES.length);
        }

        console.log("\n=== Gas usage comparison ===");
        for (const name of contracts) {
            console.log(`\n${name}`);
            console.table(
                gasResults[name].map((entry) => ({
                    tickets: entry.tickets,
                    buy: entry.gas.buy.toString(),
                    close: entry.gas.close.toString(),
                    commit: entry.gas.commit.toString(),
                    fulfill: entry.gas.fulfill.toString(),
                    claim: entry.gas.claim.toString(),
                    total: entry.gas.total.toString(),
                }))
            );
        }
    });

    it("should gather timing information for each implementation", async function () {
        this.timeout(0);

        const contracts = ["LotteryMerkle", "LotteryArray", "LotteryIndexed"];
        const timingResults = [];

        for (const name of contracts) {
            for (const ticketCount of TICKET_BATCHES) {
                const result = await runScenario(name, ticketCount);
                timingResults.push({
                    contract: name,
                    tickets: ticketCount,
                    durationMs: result.durationMs,
                });
            }
        }

        expect(timingResults).to.have.lengthOf(
            contracts.length * TICKET_BATCHES.length
        );

        console.log("\n=== Execution time (ms) ===");
        console.table(
            timingResults.map((entry) => ({
                contract: entry.contract,
                tickets: entry.tickets,
                durationMs: entry.durationMs.toFixed(3),
            }))
        );
    });
});
