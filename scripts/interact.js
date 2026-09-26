const { ethers } = require("hardhat");

async function main() {
    const contractAddr = "0x0E04143EECCBD59582dfa44b3d405f3e84cDA0a7";
    const abi = [
        "function buyTickets(uint256 count) external payable",
        "function getTicketPrice() external view returns (uint256)"
    ];

    const [signer] = await ethers.getSigners();
    const contract = new ethers.Contract(contractAddr, abi, signer);

    const ticketPrice = await contract.getTicketPrice();
    const tx = await contract.buyTickets(1, { value: ticketPrice });
    console.log("TX:", tx.hash);

    await tx.wait();
    console.log("Compra confirmada!");
}

main();

const hre = require("hardhat");
const { ethers } = hre;

async function main() {
    const CONTRACT_ADDRESS = "0x0e04143eeccbd59582dfa44b3d405f3e84cda0a7";

    // pega a ABI do contrato compilado
    const Lottery = await ethers.getContractFactory("LotteryMerkle");
    const lottery = Lottery.attach(CONTRACT_ADDRESS);

    // exemplo: ler o ticket price
    const ticketPrice = await lottery.ticketPrice();
    console.log("Ticket Price:", ethers.formatEther(ticketPrice), "ETH");

    // exemplo: comprar um ticket (se a função for payable)
    // const tx = await lottery.buyTicket({ value: ethers.parseEther("0.01") });
    // await tx.wait();
    // console.log("Ticket comprado!");
}

main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
});
