"use strict";
/** Segunda instanciação do núcleo (E10): mesmo registro, outro esquema de folha. */
const { expect } = require("chai");
const { ethers } = require("hardhat");
const { allocationLeafOf, buildTree } = require("../helpers/imt");

describe("AirdropIMT", function () {
    async function setup() {
        const s = await ethers.getSigners();
        const F = await ethers.getContractFactory("AirdropIMT");
        const a = await F.deploy(32, 1, s[0].address);
        const amount = ethers.parseEther("0.001");
        const dom = await a.domainId();
        const leaves = [];
        for (let i = 1; i <= 4; i++) {
            await a.register(s[i].address, amount);
            leaves.push(allocationLeafOf(dom, s[i].address, amount));
        }
        await a.closeRegistration();
        await s[0].sendTransaction({ to: await a.getAddress(), value: amount * 4n });
        return { a, s, amount, leaves };
    }

    it("a raiz derivada confere com a reconstrução off-chain e o resgate paga uma vez", async () => {
        const { a, s, amount, leaves } = await setup();
        expect(await a.imtRoot()).to.equal(buildTree(leaves, null, 32).root);
        const p = buildTree(leaves, 1, 32).proof;
        await a.claim(s[2].address, amount, 1, p);
        await expect(a.claim(s[2].address, amount, 1, p)).to.be.revertedWith("Already claimed");
    });

    it("rejeita o mesmo resgate sob índice com alias (leafIndex + 2^32)", async () => {
        const { a, s, amount, leaves } = await setup();
        const p = buildTree(leaves, 1, 32).proof;
        await a.claim(s[2].address, amount, 1, p);
        await expect(a.claim(s[2].address, amount, 1n + 2n ** 32n, p)).to.be.revertedWith("IMT: index out of range");
    });

    it("só o operador registra, e não depois de fechado", async () => {
        const { a, s, amount } = await setup();
        await expect(a.connect(s[1]).register(s[1].address, amount)).to.be.revertedWith("Not operator");
        await expect(a.register(s[1].address, amount)).to.be.revertedWith("Registration closed");
    });
});
