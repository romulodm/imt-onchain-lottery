const hre = require("hardhat");
const { ethers } = require("hardhat");

async function main() {
    const FEE_PERCENT = 5;
    const TICKET_PRICE = ethers.parseEther("0.01");

    const CORDINATOR_ADDRESS = '0x9DdfaCa8183c41ad55329BdeeD9F6A8d53168B1B'
    const KEY_HASH = '0x787d74caea10b2b357790d5b5247c2f63d1d91572a9846f780606e4d953677ae'
    const SUB_ID = '99338998053835932475862255511613975419107340939597386044891057850636285602172'

    /**
    Lottery = await ethers.getContractFactory("LotteryMerkle");
    lottery = await Lottery.deploy(
        FEE_PERCENT,
        TICKET_PRICE,
        0, // deadline
        100000, // max tickets
        CORDINATOR_ADDRESS,
        KEY_HASH,
        SUB_ID
    );
    */

    contract = await ethers.getContractFactory("LotteryFactory");
    lottery = await contract.deploy()
    await lottery.waitForDeployment();

    console.log("Lottery deployed on:", lottery.target);

}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});