"use strict";
/**
 * E7 — Permissionless finalisation, oracle timeout and refund path.
 *
 * Four things are measured, in the order a reviewer will ask about them:
 *   1. finalisation executed by a third party, not the operator;
 *   2. behaviour under oracle stall (never answers) and delay (answers late);
 *   3. cost of the refund path with an inclusion proof;
 *   4. mutual exclusion between prize and refund — the invariant whose failure
 *      would break fund conservation.
 *
 * Invariant rows carry 1 (held) or 0 (violated) in the `gas` column.
 *
 * Output: data/raw/liveness.csv
 */
const { ethers, network } = require("hardhat");
const { writeCsv } = require("./_common");
const { leafOf, buildTree } = require("../../test/helpers/imt");

const TICKET = ethers.parseEther("0.0001");
const KEY_HASH = ethers.keccak256(ethers.toUtf8Bytes("key-hash"));
const HOUR = 3600;

const jump = async (s) => {
    await network.provider.send("evm_increaseTime", [s]);
    await network.provider.send("evm_mine");
};
const now = async () =>
    (await ethers.provider.getBlock("latest")).timestamp;

async function fixture(buyers, deadlineIn) {
    const signers = await ethers.getSigners();
    const owner = signers[0];

    const VRFMock = await ethers.getContractFactory("VRFMockV2_5");
    const vrf = await VRFMock.deploy(ethers.parseEther("0.25"), 1e9, -1);
    await vrf.waitForDeployment();
    const sub = await (await vrf.createSubscription()).wait();
    const subId = sub.logs[0].args.subId;
    await vrf.fundSubscription(subId, ethers.parseEther("100"));

    const F = await ethers.getContractFactory("LotteryIMT");
    const c = await F.deploy(
        5, TICKET, (await now()) + deadlineIn, 0,
        await vrf.getAddress(), KEY_HASH, subId, owner.address
    );
    await c.waitForDeployment();
    await vrf.addConsumer(subId, await c.getAddress());

    const domainId = await c.domainId();
    const ranges = [];
    for (let i = 0; i < buyers; i++) {
        const s = signers[i + 1];
        await (await c.connect(s).buyTickets(1, { value: TICKET })).wait();
        ranges.push({ start: i, end: i, account: s.address, signer: s });
    }
    const leaves = ranges.map((r) => leafOf(domainId, r.start, r.end, r.account));
    return { c, vrf, owner, signers, ranges, leaves };
}

async function main() {
    const rows = [];
    const stranger = (await ethers.getSigners())[900];

    // ── 1. Permissionless close after the deadline ───────────────────────────
    {
        const { c } = await fixture(4, 60);
        await jump(120);
        const rec = await (await c.connect(stranger).closeLottery()).wait();
        rows.push(["close_permissionless", "terceiro", 4, Number(rec.gasUsed), "Closed"]);
        console.log(`  1. close por terceiro apos deadline: OK (${rec.gasUsed} gas)`);
    }

    // ── 2. Operator cannot be the only one who can publish the root ──────────
    {
        const { c, vrf } = await fixture(4, 60);
        await jump(120);
        await (await c.closeLottery()).wait();
        const rec = await (
            await c.connect(stranger).commitMerkleRoot(await c.imtRoot())
        ).wait();
        rows.push(["commit_permissionless", "terceiro", 4, Number(rec.gasUsed), "Closed"]);
        console.log(`  2. commit por terceiro: OK (${rec.gasUsed} gas)`);
    }

    // ── 3. Oracle delay: answers after the window, round still completes ─────
    {
        const { c, vrf } = await fixture(4, 60);
        await jump(120);
        await (await c.closeLottery()).wait();
        await jump(4 * HOUR);
        const rec = await (
            await vrf.fulfillRandomWords(await c.randomRequestId(), await c.getAddress())
        ).wait();
        rows.push(["oracle_delay", "oraculo", 4, Number(rec.gasUsed), "Completed"]);
        console.log(`  3. oraculo atrasado: estado=${await c.state()} (2=Completed)`);
    }

    // ── 4. Oracle stall: retry, exhaust, fall back to refunds ────────────────
    {
        const { c, ranges, leaves } = await fixture(4, 60);
        await jump(120);
        await (await c.closeLottery()).wait();

        for (let a = 1; a < 3; a++) {
            await jump(4 * HOUR);
            const rec = await (await c.connect(stranger).retryRandomness()).wait();
            rows.push([`oracle_retry_${a}`, "terceiro", 4, Number(rec.gasUsed), "Closed"]);
        }
        await jump(4 * HOUR);
        const enable = await (await c.connect(stranger).enableRefunds()).wait();
        rows.push(["enable_refunds", "terceiro", 4, Number(enable.gasUsed), "Refunding"]);
        console.log(`  4. apos 3 tentativas: estado=${await c.state()} (3=Refunding)`);

        // refund with inclusion proof
        const { proof } = buildTree(leaves, 0, 32);
        const r = ranges[0];
        const before = await ethers.provider.getBalance(r.account);
        const rec = await (
            await c.connect(stranger).refund(r.start, r.end, r.account, 0, proof)
        ).wait();
        const after = await ethers.provider.getBalance(r.account);
        rows.push(["refund", "terceiro", 4, Number(rec.gasUsed), "Refunding"]);
        console.log(`  5. refund com prova: ${rec.gasUsed} gas, devolvido=${ethers.formatEther(after - before)} ETH`);

        // double refund must fail
        let doubleBlocked = false;
        try {
            await c.connect(stranger).refund(r.start, r.end, r.account, 0, proof);
        } catch (e) {
            doubleBlocked = /Already refunded/.test(e.message);
        }
        console.log(`  6. segundo refund da mesma folha bloqueado: ${doubleBlocked}`);

        // the same leaf under an aliased position (leafIndex + 2^32) must also
        // fail: only the low D bits choose the path, so without the bound in
        // _imtVerify this was a second refund of the same purchase
        let aliasBlocked = false;
        try {
            await c.connect(stranger).refund(r.start, r.end, r.account, 2n ** 32n, proof);
        } catch (e) {
            aliasBlocked = /index out of range/.test(e.message);
        }
        console.log(`  6b. refund da mesma folha com indice + 2^32 bloqueado: ${aliasBlocked}`);

        // claiming a prize while Refunding must fail (mutual exclusion)
        let claimBlocked = false;
        try {
            await c.connect(stranger).claimPrize(r.start, r.end, r.account, 0, proof);
        } catch (e) {
            claimBlocked = /Invalid state/.test(e.message);
        }
        console.log(`  7. claimPrize durante Refunding bloqueado: ${claimBlocked}`);

        rows.push(["double_refund_blocked", "invariante", 4, doubleBlocked ? 1 : 0, "Refunding"]);
        rows.push(["aliased_refund_blocked", "invariante", 4, aliasBlocked ? 1 : 0, "Refunding"]);
        rows.push(["claim_during_refunding_blocked", "invariante", 4, claimBlocked ? 1 : 0, "Refunding"]);
    }

    // ── 5. Mutual exclusion the other way: no refund after Completed ─────────
    {
        const { c, vrf, ranges, leaves } = await fixture(4, 60);
        await jump(120);
        await (await c.closeLottery()).wait();
        await (
            await vrf.fulfillRandomWords(await c.randomRequestId(), await c.getAddress())
        ).wait();

        let refundBlocked = false;
        try {
            const { proof } = buildTree(leaves, 0, 32);
            await c.connect(stranger).refund(ranges[0].start, ranges[0].end, ranges[0].account, 0, proof);
        } catch (e) {
            refundBlocked = /Invalid state/.test(e.message);
        }
        let enableBlocked = false;
        try {
            await c.connect(stranger).enableRefunds();
        } catch (e) {
            enableBlocked = /Invalid state/.test(e.message);
        }
        console.log(`  8. refund apos Completed bloqueado: ${refundBlocked}`);
        console.log(`  9. enableRefunds apos Completed bloqueado: ${enableBlocked}`);

        rows.push(["refund_after_completed_blocked", "invariante", 4, refundBlocked ? 1 : 0, "Completed"]);
        rows.push(["enable_refunds_after_completed_blocked", "invariante", 4, enableBlocked ? 1 : 0, "Completed"]);

        // permissionless claim on behalf of the winner
        const idx = Number(await c.winnerIndex());
        const { proof } = buildTree(leaves, idx, 32);
        const rec = await (
            await c.connect(stranger).claimPrize(idx, idx, ranges[idx].account, idx, proof)
        ).wait();
        rows.push(["claim_by_third_party", "terceiro", 4, Number(rec.gasUsed), "Completed"]);
        console.log(` 10. claim por terceiro em nome do vencedor: OK (${rec.gasUsed} gas)`);
    }

    writeCsv("liveness.csv", ["scenario", "actor", "buyers", "gas", "final_state"], rows);
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
