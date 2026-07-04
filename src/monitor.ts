import { parseEther, formatEther } from 'ethers';
import { ENV } from './config';
import { BotWallet, fundingWallet, getRandomProfitTarget } from './wallets';
import { getRouter, getToken, approveToken, routerContract } from './dex';
import { updateWalletState } from './db';
import pc from 'picocolors';

function delay(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export async function startMonitor(wallets: BotWallet[]) {
  while (true) {
    const holdingWallets = wallets.filter(w => w.state === 'holding');
    
    for (const w of holdingWallets) {
      checkProfitAndSell(w).catch(err => {
         console.error(pc.red(`Wallet ${w.index} profit check/sell failed: ${err.message}`));
         w.state = 'holding'; // keep holding so it retries
         updateWalletState(w.index, 'holding');
      });
    }
    
    await delay(ENV.MONITOR_INTERVAL_MS);
  }
}

async function checkProfitAndSell(w: BotWallet) {
  const path = [ENV.TOKEN_ADDRESS, ENV.WETH_ADDRESS];
  
  const tokenContract = getToken(w.wallet);
  const currentTokenBalance = await tokenContract.balanceOf(w.wallet.address);
  
  if (currentTokenBalance === 0n) {
     w.state = 'depleted';
     updateWalletState(w.index, 'depleted');
     return;
  }
  
  let ethValue = 0n;
  try {
    const amounts = await routerContract.getAmountsOut(currentTokenBalance, path);
    ethValue = amounts[1];
  } catch (err) {
     return; // skip if can't price
  }
  
  // profitTargetMultiplier is a percentage (e.g. 0.1 for 10%, 1.0 for 100%)
  const profitAmount = w.costBasisEth * BigInt(Math.floor(w.profitTargetMultiplier * 10000)) / 10000n;
  const targetEth = w.costBasisEth + profitAmount;
  
  if (ethValue >= targetEth) {
    w.state = 'selling';
    updateWalletState(w.index, 'selling');
    console.log(pc.magenta(`Wallet ${w.index} hit profit target! Value: ${formatEther(ethValue)} ICBX, Target: ${formatEther(targetEth)} ICBX. Selling...`));
    
    // Approve token before selling
    await approveToken(w.wallet);
    
    const router = getRouter(w.wallet);
    const deadline = Math.floor(Date.now() / 1000) + 60 * 10;
    
    const feeData = await w.wallet.provider!.getFeeData();
    const gasPrice = feeData.gasPrice ? (feeData.gasPrice * 120n) / 100n : undefined;
    
    const tx = await router.swapExactTokensForETH(
      currentTokenBalance,
      0, // no slippage — accept any amount
      path,
      w.wallet.address,
      deadline,
      { gasPrice, gasLimit: 500000n } // explicitly boost gas limit to prevent Out Of Gas reverts
    );
    
    await tx.wait();
    const profitRatio = (Number(ethValue * 10000n / w.costBasisEth) - 10000) / 10000;
    console.log(pc.green(`Wallet ${w.index} sell successful! Profit achieved: ${(profitRatio * 100).toFixed(2)}%`));
    
    w.tokenBalance = 0n;
    w.costBasisEth = 0n;
    
    // Sweep 100% of resulting ICBX back to funding wallet with precise gas accounting
    const balance = await w.wallet.provider!.getBalance(w.wallet.address);
    
    if (balance > 0n) {
      const sweepTxData = {
        to: fundingWallet.address,
        value: balance
      };
      
      // Native transfers are exactly 21000 gas
      const estimatedGas = 21000n;
      
      const feeData = await w.wallet.provider!.getFeeData();
      const gasPrice = feeData.gasPrice ? (feeData.gasPrice * 120n) / 100n : 1n;
      const gasCost = estimatedGas * gasPrice;
      
      const sweepAmount = balance > gasCost ? balance - gasCost : 0n;
      
      if (sweepAmount > 0n) {
        console.log(pc.blue(`Wallet ${w.index} sweeping ${formatEther(sweepAmount)} ICBX back to funding wallet...`));
        const sweepTx = await w.wallet.sendTransaction({
          to: fundingWallet.address,
          value: sweepAmount,
          gasLimit: estimatedGas,
          gasPrice
        });
        await sweepTx.wait();
        console.log(pc.cyan(`Wallet ${w.index} sweep complete.`));
      }
    }
    
    // Mark as depleted so it is removed from the active pool.
    // The central replenisher in index.ts will handle generating and funding a new batch.
    w.profitTargetMultiplier = getRandomProfitTarget();
    w.state = 'depleted';
    updateWalletState(w.index, 'depleted', 0n, 0n, w.profitTargetMultiplier);
  }
}
