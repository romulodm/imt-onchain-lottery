"use strict";
/**
 * Testes unitários do contrato de referência da IMT on-chain
 * (contracts/core/LotteryIMT.sol).
 *
 * Cobrem, na ordem da máquina de estados: compra e registro na IMT,
 * fechamento (com e sem prazo), aleatoriedade e política de timeout,
 * pagamento do prêmio, devolução, exclusão mútua entre os dois caminhos,
 * destinatário hostil e publicação opcional da raiz.
 */
const { expect } = require("chai");
const { ethers, network } = require("hardhat");
const { leafOf, domainIdOf, buildTree, streamRootAndProof } = require("../helpers/imt");

const TICKET = ethers.parseEther("0.0001");
const KEY_HASH = ethers.keccak256(ethers.toUtf8Bytes("key-hash"));
const FEE = 5;
const HOUR = 3600;
const TWO_32 = 2n ** 32n;

const jump = async (s) => {
    await network.provider.send("evm_increaseTime", [s]);
    await network.provider.send("evm_mine");
};
const now = async () => (await ethers.provider.getBlock("latest")).timestamp;
const balance = (a) => ethers.provider.getBalance(a);

/**
 * Implanta VRF e loteria e registra `counts.length` compras, uma por signer.
 * deadlineIn = 0 implanta sem prazo.
 */
async function deploy({ deadlineIn = 60, counts = [1, 1, 1, 1], maxTickets = 0 } = {}) {
    const s = await ethers.getSigners();
    const [owner] = s;
    const VRF = await ethers.getContractFactory("VRFMockV2_5");
    const vrf = await VRF.deploy(ethers.parseEther("0.25"), 1e9, -1);
    const subId = (await (await vrf.createSubscription()).wait()).logs[0].args.subId;
    await vrf.fundSubscription(subId, ethers.parseEther("100"));

    const deadline = deadlineIn === 0 ? 0 : (await now()) + deadlineIn;
    const F = await ethers.getContractFactory("LotteryIMT");
    const c = await F.deploy(FEE, TICKET, deadline, maxTickets,
        await vrf.getAddress(), KEY_HASH, subId, owner.address);
    await vrf.addConsumer(subId, await c.getAddress());

    const domainId = await c.domainId();
    const ranges = [];
    let cursor = 0;
    for (let i = 0; i < counts.length; i++) {
        const buyer = s[i + 1];
        await c.connect(buyer).buyTickets(counts[i], { value: TICKET * BigInt(counts[i]) });
        ranges.push({ start: cursor, end: cursor + counts[i] - 1, account: buyer.address, signer: buyer });
        cursor += counts[i];
    }
    const leaves = ranges.map((r) => leafOf(domainId, r.start, r.end, r.account));
    return { c, vrf, s, owner, ranges, leaves, stranger: s[900] };
}

const proofFor = (leaves, i) => buildTree(leaves, i, 32).proof;

async function toCompleted(ctx) {
    await jump(120);
    await ctx.c.closeLottery();
    await ctx.vrf.fulfillRandomWords(await ctx.c.randomRequestId(), await ctx.c.getAddress());
    const idx = Number(await ctx.c.winnerIndex());
    const leafIdx = ctx.ranges.findIndex((r) => idx >= r.start && idx <= r.end);
    return { idx, leafIdx, range: ctx.ranges[leafIdx] };
}

async function toRefunding(ctx) {
    await jump(120);
    await ctx.c.closeLottery();
    for (let a = 1; a < 3; a++) {
        await jump(3 * HOUR);
        await ctx.c.connect(ctx.stranger).retryRandomness();
    }
    await jump(3 * HOUR);
    await ctx.c.connect(ctx.stranger).enableRefunds();
}

describe("LotteryIMT (IMT on-chain)", function () {
    // ── Implantação ─────────────────────────────────────────────────────────
    describe("implantação", () => {
        it("fixa D = 32 e deriva o identificador de domínio de (chainid, endereço, rodada 1)", async () => {
            const { c } = await deploy({ counts: [] });
            expect(await c.imtDepth()).to.equal(32n);
            const { chainId } = await ethers.provider.getNetwork();
            expect(await c.domainId()).to.equal(domainIdOf(chainId, await c.getAddress(), 1));
            expect(await c.state()).to.equal(0n);
        });

        it("rejeita owner zero, taxa acima de 100% e preço zero", async () => {
            const s = await ethers.getSigners();
            const F = await ethers.getContractFactory("LotteryIMT");
            const a = s[5].address;
            await expect(F.deploy(5, TICKET, 0, 0, a, KEY_HASH, 1, ethers.ZeroAddress)).to.be.revertedWith("Owner cannot be zero");
            await expect(F.deploy(101, TICKET, 0, 0, a, KEY_HASH, 1, a)).to.be.revertedWith("Fee percent too high");
            await expect(F.deploy(5, 0, 0, 0, a, KEY_HASH, 1, a)).to.be.revertedWith("Ticket price must be positive");
        });
    });

    // ── Compra ──────────────────────────────────────────────────────────────
    describe("buyTickets", () => {
        it("insere uma folha por compra, emite a folha e a posição, e a raiz confere com a reconstrução off-chain", async () => {
            const ctx = await deploy({ counts: [3, 1, 5] });
            expect(await ctx.c.imtLeafCount()).to.equal(3n);
            expect(await ctx.c.totalTicketsSold()).to.equal(9n);
            expect(await ctx.c.imtRoot()).to.equal(buildTree(ctx.leaves, null, 32).root);

            const buyer = ctx.s[10];
            const leaf = leafOf(await ctx.c.domainId(), 9, 10, buyer.address);
            await expect(ctx.c.connect(buyer).buyTickets(2, { value: TICKET * 2n }))
                .to.emit(ctx.c, "IMTLeafInserted").withArgs(leaf, 3)
                .and.to.emit(ctx.c, "TicketsPurchased").withArgs(buyer.address, 9, 2, 11);
        });

        it("o custo não depende do número de bilhetes da compra", async () => {
            const ctx = await deploy({ counts: [1, 1] });
            const a = await (await ctx.c.connect(ctx.s[20]).buyTickets(1, { value: TICKET })).wait();
            const b = await (await ctx.c.connect(ctx.s[21]).buyTickets(1000, { value: TICKET * 1000n })).wait();
            // posições 2 e 3: a segunda percorre um nível a mais da fronteira
            expect(b.gasUsed - a.gasUsed).to.be.lessThan(30000n);
        });

        it("rejeita valor errado, zero bilhetes, compra após o prazo e acima do limite", async () => {
            const ctx = await deploy({ counts: [1], maxTickets: 3 });
            await expect(ctx.c.buyTickets(1, { value: 1n })).to.be.revertedWith("Wrong ETH sent");
            await expect(ctx.c.buyTickets(0)).to.be.revertedWith("Zero tickets");
            await expect(ctx.c.buyTickets(3, { value: TICKET * 3n })).to.be.revertedWith("Max tickets reached");
            await jump(120);
            await expect(ctx.c.buyTickets(1, { value: TICKET })).to.be.revertedWith("Lottery time is over");
        });
    });

    // ── Fechamento ──────────────────────────────────────────────────────────
    describe("closeLottery", () => {
        it("com prazo: ninguém fecha antes, nem o operador", async () => {
            const ctx = await deploy({ deadlineIn: HOUR });
            await expect(ctx.c.connect(ctx.owner).closeLottery()).to.be.revertedWith("Deadline not reached");
            await expect(ctx.c.connect(ctx.stranger).closeLottery()).to.be.revertedWith("Deadline not reached");
        });

        it("com prazo: qualquer endereço fecha depois, e a 1ª aleatoriedade é pedida na mesma transação", async () => {
            const ctx = await deploy();
            await jump(120);
            await expect(ctx.c.connect(ctx.stranger).closeLottery())
                .to.emit(ctx.c, "LotteryClosed")
                .and.to.emit(ctx.c, "RandomRequested");
            expect(await ctx.c.state()).to.equal(1n);
            expect(await ctx.c.vrfAttempts()).to.equal(1n);
        });

        it("sem prazo: só o operador fecha, a qualquer momento", async () => {
            const ctx = await deploy({ deadlineIn: 0 });
            await expect(ctx.c.connect(ctx.stranger).closeLottery()).to.be.revertedWith("Only owner can close");
            await ctx.c.connect(ctx.owner).closeLottery();
            expect(await ctx.c.state()).to.equal(1n);
        });

        it("não fecha rodada sem bilhetes nem fecha duas vezes", async () => {
            const empty = await deploy({ counts: [] });
            await jump(120);
            await expect(empty.c.closeLottery()).to.be.revertedWith("No tickets");
            const ctx = await deploy();
            await jump(120);
            await ctx.c.closeLottery();
            await expect(ctx.c.closeLottery()).to.be.revertedWith("Invalid state");
        });
    });

    // ── Aleatoriedade e timeout ─────────────────────────────────────────────
    describe("oráculo e timeout", () => {
        it("fulfillRandomWords leva a Completed e define winnerIndex < total", async () => {
            const ctx = await deploy({ counts: [3, 2] });
            const { idx } = await toCompleted(ctx);
            expect(await ctx.c.state()).to.equal(2n);
            expect(idx).to.be.lessThan(5);
        });

        it("retryRandomness exige 3 h e permite no máximo duas reemissões", async () => {
            const ctx = await deploy();
            await jump(120);
            await ctx.c.closeLottery();
            await expect(ctx.c.retryRandomness()).to.be.revertedWith("Oracle window not elapsed");
            await jump(3 * HOUR);
            await ctx.c.connect(ctx.stranger).retryRandomness();
            await jump(3 * HOUR);
            await ctx.c.connect(ctx.stranger).retryRandomness();
            expect(await ctx.c.vrfAttempts()).to.equal(3n);
            await jump(3 * HOUR);
            await expect(ctx.c.retryRandomness()).to.be.revertedWith("Attempts exhausted");
        });

        it("resposta a uma solicitação substituída é ignorada sem reverter", async () => {
            const ctx = await deploy();
            await jump(120);
            await ctx.c.closeLottery();
            const first = await ctx.c.randomRequestId();
            await jump(3 * HOUR);
            await ctx.c.retryRandomness();
            await ctx.vrf.fulfillRandomWords(first, await ctx.c.getAddress());
            expect(await ctx.c.state()).to.equal(1n);
            await ctx.vrf.fulfillRandomWords(await ctx.c.randomRequestId(), await ctx.c.getAddress());
            expect(await ctx.c.state()).to.equal(2n);
        });

        it("enableRefunds exige as três solicitações e a janela após a última", async () => {
            const ctx = await deploy();
            await jump(120);
            await ctx.c.closeLottery();
            await jump(3 * HOUR);
            await expect(ctx.c.enableRefunds()).to.be.revertedWith("Attempts not exhausted");
            await ctx.c.retryRandomness();
            await jump(3 * HOUR);
            await ctx.c.retryRandomness();
            await expect(ctx.c.enableRefunds()).to.be.revertedWith("Oracle window not elapsed");
            await jump(3 * HOUR);
            await expect(ctx.c.connect(ctx.stranger).enableRefunds()).to.emit(ctx.c, "RefundsEnabled").withArgs(3);
            expect(await ctx.c.state()).to.equal(3n);
        });

        it("resposta que chega depois de Refunding é ignorada", async () => {
            const ctx = await deploy();
            await toRefunding(ctx);
            await ctx.vrf.fulfillRandomWords(await ctx.c.randomRequestId(), await ctx.c.getAddress());
            expect(await ctx.c.state()).to.equal(3n);
        });
    });

    // ── Prêmio ──────────────────────────────────────────────────────────────
    describe("claimPrize", () => {
        it("paga contra a raiz derivada, sem commitMerkleRoot, a pedido de terceiro, e não muda o estado", async () => {
            const ctx = await deploy({ counts: [2, 3, 1] });
            const { leafIdx, range } = await toCompleted(ctx);
            expect(await ctx.c.merkleCommitted()).to.equal(false);

            const gross = TICKET * 6n;
            const fee = (gross * BigInt(FEE)) / 100n;
            const before = await balance(range.account);
            await expect(ctx.c.connect(ctx.stranger).claimPrize(
                range.start, range.end, range.account, leafIdx, proofFor(ctx.leaves, leafIdx)))
                .to.emit(ctx.c, "WinnerClaimed").withArgs(range.account, gross - fee);
            expect((await balance(range.account)) - before).to.equal(gross - fee);
            expect(await ctx.c.state()).to.equal(2n);
            expect(await ctx.c.winner()).to.equal(range.account);
            expect(await balance(await ctx.c.getAddress())).to.equal(0n);
        });

        it("aceita a prova produzida pela reconstrução incremental (memória O(D))", async () => {
            const ctx = await deploy({ counts: [1, 2, 1, 3, 1] });
            const { leafIdx, range } = await toCompleted(ctx);
            const { root, proof } = streamRootAndProof(ctx.leaves, leafIdx, 32);
            expect(root).to.equal(await ctx.c.imtRoot());
            await expect(ctx.c.claimPrize(range.start, range.end, range.account, leafIdx, proof))
                .to.emit(ctx.c, "WinnerClaimed");
        });

        it("rejeita segundo resgate", async () => {
            const ctx = await deploy();
            const { leafIdx, range } = await toCompleted(ctx);
            const p = proofFor(ctx.leaves, leafIdx);
            await ctx.c.claimPrize(range.start, range.end, range.account, leafIdx, p);
            await expect(ctx.c.claimPrize(range.start, range.end, range.account, leafIdx, p))
                .to.be.revertedWith("Already claimed");
        });

        it("verifica o índice sorteado antes da prova", async () => {
            const ctx = await deploy();
            const { leafIdx, range } = await toCompleted(ctx);
            const other = (leafIdx + 1) % ctx.ranges.length;
            const r = ctx.ranges[other];
            // folha válida, mas fora do intervalo sorteado
            await expect(ctx.c.claimPrize(r.start, r.end, r.account, other, proofFor(ctx.leaves, other)))
                .to.be.revertedWith("Winner index out of range");
            // intervalo certo, prova inválida
            await expect(ctx.c.claimPrize(range.start, range.end, range.account, leafIdx,
                Array(32).fill(ethers.ZeroHash))).to.be.revertedWith("Invalid IMT proof");
            // endereço trocado
            await expect(ctx.c.claimPrize(range.start, range.end, ctx.stranger.address, leafIdx,
                proofFor(ctx.leaves, leafIdx))).to.be.revertedWith("Invalid IMT proof");
        });

        it("rejeita índice de folha fora do registro (leafIndex + 2^32)", async () => {
            const ctx = await deploy();
            const { leafIdx, range } = await toCompleted(ctx);
            await expect(ctx.c.claimPrize(range.start, range.end, range.account,
                BigInt(leafIdx) + TWO_32, proofFor(ctx.leaves, leafIdx)))
                .to.be.revertedWith("IMT: index out of range");
        });

        it("rejeita prova de comprimento diferente de D", async () => {
            const ctx = await deploy();
            const { leafIdx, range } = await toCompleted(ctx);
            await expect(ctx.c.claimPrize(range.start, range.end, range.account, leafIdx,
                proofFor(ctx.leaves, leafIdx).slice(0, 31))).to.be.revertedWith("IMT: wrong proof length");
        });
    });

    // ── Devolução ───────────────────────────────────────────────────────────
    describe("refund", () => {
        it("devolve cada compra uma única vez e esvazia o contrato exatamente", async () => {
            const ctx = await deploy({ counts: [2, 1, 3, 1] });
            await toRefunding(ctx);
            for (let i = 0; i < ctx.ranges.length; i++) {
                const r = ctx.ranges[i];
                const before = await balance(r.account);
                await ctx.c.connect(ctx.stranger).refund(r.start, r.end, r.account, i, proofFor(ctx.leaves, i));
                expect((await balance(r.account)) - before).to.equal(TICKET * BigInt(r.end - r.start + 1));
            }
            expect(await balance(await ctx.c.getAddress())).to.equal(0n);
        });

        it("rejeita segunda devolução da mesma folha", async () => {
            const ctx = await deploy();
            await toRefunding(ctx);
            const r = ctx.ranges[0];
            const p = proofFor(ctx.leaves, 0);
            await ctx.c.refund(r.start, r.end, r.account, 0, p);
            await expect(ctx.c.refund(r.start, r.end, r.account, 0, p)).to.be.revertedWith("Already refunded");
        });

        it("rejeita devolução pela mesma folha sob índice com alias (regressão da devolução dupla)", async () => {
            const ctx = await deploy();
            await toRefunding(ctx);
            const r = ctx.ranges[0];
            const p = proofFor(ctx.leaves, 0);
            await ctx.c.refund(r.start, r.end, r.account, 0, p);
            for (const k of [1n, 2n, 5n]) {
                await expect(ctx.c.refund(r.start, r.end, r.account, k * TWO_32, p))
                    .to.be.revertedWith("IMT: index out of range");
            }
        });

        it("rejeita intervalo inflado (o intervalo faz parte da folha)", async () => {
            const ctx = await deploy();
            await toRefunding(ctx);
            const r = ctx.ranges[0];
            await expect(ctx.c.refund(r.start, r.end + 3, r.account, 0, proofFor(ctx.leaves, 0)))
                .to.be.revertedWith("Invalid IMT proof");
        });
    });

    // ── Exclusão mútua ──────────────────────────────────────────────────────
    describe("exclusão mútua entre prêmio e devolução", () => {
        it("claimPrize é rejeitado em Refunding", async () => {
            const ctx = await deploy();
            await toRefunding(ctx);
            const r = ctx.ranges[0];
            await expect(ctx.c.claimPrize(r.start, r.end, r.account, 0, proofFor(ctx.leaves, 0)))
                .to.be.revertedWith("Invalid state");
        });

        it("refund e enableRefunds são rejeitados em Completed", async () => {
            const ctx = await deploy();
            await toCompleted(ctx);
            const r = ctx.ranges[0];
            await expect(ctx.c.refund(r.start, r.end, r.account, 0, proofFor(ctx.leaves, 0)))
                .to.be.revertedWith("Invalid state");
            await expect(ctx.c.enableRefunds()).to.be.revertedWith("Invalid state");
            await expect(ctx.c.retryRandomness()).to.be.revertedWith("Invalid state");
        });
    });

    // ── Destinatário hostil ─────────────────────────────────────────────────
    describe("destinatário que recusa ETH", () => {
        it("o prêmio vira crédito e é sacado com withdraw()", async () => {
            const s = await ethers.getSigners();
            const VRF = await ethers.getContractFactory("VRFMockV2_5");
            const vrf = await VRF.deploy(ethers.parseEther("0.25"), 1e9, -1);
            const subId = (await (await vrf.createSubscription()).wait()).logs[0].args.subId;
            await vrf.fundSubscription(subId, ethers.parseEther("100"));
            const F = await ethers.getContractFactory("LotteryIMT");
            const c = await F.deploy(FEE, TICKET, (await now()) + 60, 0,
                await vrf.getAddress(), KEY_HASH, subId, s[0].address);
            await vrf.addConsumer(subId, await c.getAddress());

            const R = await ethers.getContractFactory("RejectingReceiver");
            const rej = await R.deploy();
            await rej.buy(await c.getAddress(), 3, { value: TICKET * 3n });

            await jump(120);
            await c.closeLottery();
            await vrf.fulfillRandomWords(await c.randomRequestId(), await c.getAddress());
            const leaf = leafOf(await c.domainId(), 0, 2, await rej.getAddress());
            const gross = TICKET * 3n;
            const payout = gross - (gross * BigInt(FEE)) / 100n;

            await expect(c.claimPrize(0, 2, await rej.getAddress(), 0, buildTree([leaf], 0, 32).proof))
                .to.emit(c, "PaymentDeferred").withArgs(await rej.getAddress(), payout);
            expect(await c.pendingWithdrawals(await rej.getAddress())).to.equal(payout);

            await rej.setAccept(true);
            await rej.withdrawFrom(await c.getAddress());
            expect(await c.pendingWithdrawals(await rej.getAddress())).to.equal(0n);
            expect(await balance(await rej.getAddress())).to.equal(payout);
            await expect(rej.withdrawFrom(await c.getAddress())).to.be.revertedWith("Nothing to withdraw");
        });
    });

    // ── Publicação opcional da raiz ─────────────────────────────────────────
    describe("commitMerkleRoot (opcional)", () => {
        it("aceita apenas a raiz derivada, de qualquer endereço, em Closed, Completed ou Refunding", async () => {
            const ctx = await deploy();
            await expect(ctx.c.commitMerkleRoot(await ctx.c.imtRoot())).to.be.revertedWith("Invalid state");
            await jump(120);
            await ctx.c.closeLottery();
            await expect(ctx.c.commitMerkleRoot(ethers.ZeroHash)).to.be.revertedWith("Invalid merkle root");
            await expect(ctx.c.commitMerkleRoot(ethers.keccak256("0x01")))
                .to.be.revertedWith("Root mismatch: does not match on-chain IMT root");
            const root = await ctx.c.imtRoot();
            await expect(ctx.c.connect(ctx.stranger).commitMerkleRoot(root))
                .to.emit(ctx.c, "MerkleRootCommitted").withArgs(root);
            await ctx.c.commitMerkleRoot(root);
            expect(await ctx.c.merkleRoot()).to.equal(root);
        });
    });
});
