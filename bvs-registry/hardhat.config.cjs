// Hardhat is used only as the local chain. Chain id 8453 = Base, so EIP-712 signatures match production.
module.exports = {
  solidity: '0.8.24',
  networks: { hardhat: { chainId: 8453, hardfork: process.env.FORK ? 'cancun' : process.env.HARDFORK || 'shanghai', allowUnlimitedContractSize: false,
    ...(process.env.FORK ? { forking: { url: process.env.BASE_RPC || 'https://mainnet.base.org' },
      chains: { 8453: { hardforkHistory: { cancun: 0 } } } } : {}) } },
};
