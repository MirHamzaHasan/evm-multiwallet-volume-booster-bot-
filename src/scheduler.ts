import { formatEther } from 'ethers';
import { ENV } from './config';
import { BotWallet } from './wallets';
import { getRouter, getToken } from './dex';
import { updateWalletState } from './db';
import pc from 'picocolors';

function delay(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export async function startScheduler(wallets: BotWallet[]) {
  while (true) {
    const idleWallets = wallets.filter(w => w.state === 'idle');
    if (idleWallets.length > 0) {
      // Initiate buy for all idle wallets concurrently
      for (const w of idleWallets) {
        buyToken(w).catch(err => {
          console.error(pc.red(`Wallet ${w.index} buy failed: ${err.message}`));
          w.state = 'idle'; // reset in memory
          updateWalletState(w.index, 'idle'); // persist reset
        });
      }
    }

    const interval = Math.floor(Math.random() * (ENV.MAX_BUY_INTERVAL_MS - ENV.MIN_BUY_INTERVAL_MS + 1)) + ENV.MIN_BUY_INTERVAL_MS;
    await delay(interval);
  }
}

async function buyToken(w: BotWallet) {
  w.state = 'buying';
  updateWalletState(w.index, 'buying');
  
  const balance = await w.wallet.provider!.getBalance(w.wallet.address);
  
  // Calculate spend as BUY_PERCENTAGE of balance (e.g. 75%)
  const spendAmount = balance * BigInt(Math.floor(ENV.BUY_PERCENTAGE * 10000)) / 10000n;
  
  // Estimate gas cost for the swap and boost gasPrice by 20%
  const feeData = await w.wallet.provider!.getFeeData();
  const gasPrice = feeData.gasPrice ? (feeData.gasPrice * 120n) / 100n : 1n;
  const gasLimit = 300000n; // safe estimate for swap
  const gasCost = gasPrice * gasLimit;
  
  // Validate spend minus gas is positive
  if (spendAmount <= gasCost || balance < gasCost * 2n) {
    console.log(pc.yellow(`Wallet ${w.index} balance too low (balance: ${formatEther(balance)}, spend: ${formatEther(spendAmount)}, gasCost: ${formatEther(gasCost)}). Marking as depleted.`));
    w.state = 'depleted';
    updateWalletState(w.index, 'depleted');
    return;
  }
  
  const amountToSpend = spendAmount - gasCost;
  
  const router = getRouter(w.wallet);
  const path = [ENV.WETH_ADDRESS, ENV.TOKEN_ADDRESS];
  
  const deadline = Math.floor(Date.now() / 1000) + 60 * 10;

  console.log(pc.cyan(`Wallet ${w.index} buying with ${formatEther(amountToSpend)} ICBX (${(ENV.BUY_PERCENTAGE * 100).toFixed(0)}% of ${formatEther(balance)})...`));
  
  const tx = await router.swapExactETHForTokens(
    0, // no slippage — accept any amount
    path,
    w.wallet.address,
    deadline,
    { value: amountToSpend, gasLimit: gasLimit, gasPrice: gasPrice }
  );
  
  await tx.wait();
  
  const token = getToken(w.wallet);
  const tokenBalance = await token.balanceOf(w.wallet.address);
  
  w.tokenBalance = tokenBalance;
  w.costBasisEth = amountToSpend;
  w.state = 'holding';
  updateWalletState(w.index, 'holding', w.tokenBalance, w.costBasisEth);
  
  console.log(pc.green(`Wallet ${w.index} buy successful. Holding ${tokenBalance.toString()} tokens. Cost basis: ${formatEther(w.costBasisEth)} ICBX. Profit Target: ${(w.profitTargetMultiplier * 100).toFixed(2)}%`));
}
