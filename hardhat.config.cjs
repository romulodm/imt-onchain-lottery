require("@nomicfoundation/hardhat-toolbox");
require("hardhat-gas-reporter");
require("dotenv").config();

// E2 — regime de custo sob otimizador.
// OPTIMIZER_RUNS=0 (padrao) reproduz a configuracao da versao do evento,
// com o otimizador DESATIVADO, de modo a isolar o comportamento estrutural
// de cada implementacao. Qualquer valor > 0 liga o otimizador com esse
// numero de `runs`.
const OPTIMIZER_RUNS = parseInt(process.env.OPTIMIZER_RUNS || "0", 10);
const OPTIMIZER_ENABLED = OPTIMIZER_RUNS > 0;

// Contas de rede publica sao opcionais: sem .env o projeto ainda compila,
// testa e roda todos os benchmarks de camada 1 na rede `hardhat`.
const accounts = process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [];

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.28",
    settings: {
      optimizer: {
        enabled: OPTIMIZER_ENABLED,
        runs: OPTIMIZER_ENABLED ? OPTIMIZER_RUNS : 200,
      },
    },
  },
  gasReporter: {
    enabled: process.env.REPORT_GAS !== "false",
    currency: "USD",
    coinmarketcap: process.env.CMC_KEY,
    gasPrice: 30,
    token: "ETH",
    showTimeSpent: true,
  },
  networks: {
    hardhat: {
      allowUnlimitedContractSize: true,
      accounts: { count: 1010 },
    },
    sepolia: { url: process.env.SEPOLIA_RPC_URL || "", accounts },
    arbitrumSepolia: { url: process.env.ARBITRUM_SEPOLIA_RPC_URL || "", accounts },
    optimismSepolia: { url: process.env.OPTIMISM_SEPOLIA_RPC_URL || "", accounts },
    baseSepolia: { url: process.env.BASE_SEPOLIA_RPC_URL || "", accounts },
    dashboard: { url: "http://localhost:24012/rpc" },
  },
  etherscan: {
    apiKey: process.env.ETHERSCAN_API_KEY,
    customChains: [
      {
        network: "sepolia",
        chainId: 11155111,
        urls: {
          apiURL: "https://api-sepolia.etherscan.io/api",
          browserURL: "https://sepolia.etherscan.io",
        },
      },
    ],
  },
};
