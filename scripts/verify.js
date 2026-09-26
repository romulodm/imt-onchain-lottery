const { execSync } = require("child_process");

const address = process.argv[2];
const argsFile = process.argv[3];

if (!address) {
    console.error("❌ Precisa passar o endereço do contrato!");
    process.exit(1);
}

let command = `npx hardhat verify --network dashboard ${address}`;

if (argsFile) {
    command += ` --constructor-args ${argsFile}`;
}

console.log(`▶️ Executando: ${command}`);
execSync(command, { stdio: "inherit" });
