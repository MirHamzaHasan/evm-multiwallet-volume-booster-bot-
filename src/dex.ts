import { Contract, Signer, MaxUint256 } from 'ethers';
import { ENV } from './config';
import { provider } from './wallets';

const routerAbi = [
  "function factory() external pure returns (address)",
  "function swapExactETHForTokens(uint amountOutMin, address[] calldata path, address to, uint deadline) external payable returns (uint[] memory amounts)",
  "function swapExactTokensForETH(uint amountIn, uint amountOutMin, address[] calldata path, address to, uint deadline) external returns (uint[] memory amounts)",
  "function getAmountsOut(uint amountIn, address[] calldata path) external view returns (uint[] memory amounts)"
];

const erc20Abi = [
  "event Transfer(address indexed from, address indexed to, uint256 value)",
  "function balanceOf(address owner) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)"
];

const factoryAbi = [
  "function getPair(address tokenA, address tokenB) external view returns (address pair)"
];

export const routerContract = new Contract(ENV.ROUTER_ADDRESS, routerAbi, provider);

export function getRouter(signer: Signer) {
  return new Contract(ENV.ROUTER_ADDRESS, routerAbi, signer);
}

export function getToken(signerOrProvider: Signer | typeof provider) {
  return new Contract(ENV.TOKEN_ADDRESS, erc20Abi, signerOrProvider);
}

export async function getPairAddress(): Promise<string> {
  const factoryAddress = await routerContract.factory();
  const factoryContract = new Contract(factoryAddress, factoryAbi, provider);
  return await factoryContract.getPair(ENV.TOKEN_ADDRESS, ENV.WETH_ADDRESS);
}

export async function approveToken(signer: Signer) {
  const token = getToken(signer);
  const address = await signer.getAddress();
  const allowance = await token.allowance(address, ENV.ROUTER_ADDRESS);
  if (allowance < MaxUint256 / 2n) {
    console.log(`  Approving token for ${address}...`);
    const feeData = await signer.provider!.getFeeData();
    const gasPrice = feeData.gasPrice ? (feeData.gasPrice * 120n) / 100n : undefined;
    const tx = await token.approve(ENV.ROUTER_ADDRESS, MaxUint256, { gasPrice });
    await tx.wait();
    console.log(`  Approved.`);
  }
}
