/**
 * Force-sell all wallets that are currently holding tokens.
 * Sells 100% of tokens, sweeps all ICBX back to the funding wallet.
 *
 * Usage: npm run force-sell
 */
import { formatEther } from 'ethers';
import { ENV } from './config';
import { reconstructWallet, fundingWallet, provider } from './wallets';
import { getRouter, getToken, approveToken } from './dex';
import { initDb, loadAllWalletRows, updateWalletState } from './db';
import pc from 'picocolors';

async function forceSellAll() {
  console.log(pc.cyan(pc.bold('=== FORCE SELL ALL WALLETS ===\n')));
  
  initDb();
  
  const rows = loadAllWalletRows();
  if (rows.length === 0) {
    console.log(pc.yellow('No wallets found in database.'));
    return;
  }
  
  console.log(pc.cyan(`Found ${rows.length} wallets in database. Checking for token and ICBX balances...\n`));
  
  const path = [ENV.TOKEN_ADDRESS, ENV.WETH_ADDRESS];
  let totalSwept = 0n;
  let walletsProcessed = 0;
  
  await Promise.all(rows.map(async (row) => {
    const w = reconstructWallet(row);
    
    // Check actual on-chain token balance
    const tokenContract = getToken(w.wallet);
    const tokenBalance = await tokenContract.balanceOf(w.wallet.address);
    
    if (tokenBalance > 0n) {
      walletsProcessed++;
      console.log(pc.magenta(`Wallet ${w.index} (${w.wallet.address}) — holding ${tokenBalance.toString()} tokens. Force selling...`));
      
      try {
        // Approve before selling
        await approveToken(w.wallet);
        
        const router = getRouter(w.wallet);
        const deadline = Math.floor(Date.now() / 1000) + 60 * 10;
        
        const feeData = await provider.getFeeData();
        const gasPrice = feeData.gasPrice ? (feeData.gasPrice * 120n) / 100n : undefined;
        
        const tx = await router.swapExactTokensForETH(
          tokenBalance,
          0, // no slippage
          path,
          w.wallet.address,
          deadline,
          { gasPrice, gasLimit: 500000n }
        );
        await tx.wait();
        console.log(pc.green(`  Wallet ${w.index} tokens sold.`));
        
        // Update DB state
        updateWalletState(w.index, 'depleted', 0n, 0n, w.profitTargetMultiplier);
      } catch (err: any) {
        console.error(pc.red(`  Wallet ${w.index} sell FAILED: ${err.message}`));
        return; // skip sweep for this wallet
      }
    }
    
    // Sweep ALL native balance back to funding wallet (whether or not we just sold)
    const nativeBalance = await provider.getBalance(w.wallet.address);
    
    if (nativeBalance > 0n) {
      try {
        // Native transfers are exactly 21000 gas
        const estimatedGas = 21000n;
        
        const feeData = await provider.getFeeData();
        const gasPrice = feeData.gasPrice ? (feeData.gasPrice * 120n) / 100n : 1n;
        const gasCost = estimatedGas * gasPrice;
        
        const sweepAmount = nativeBalance > gasCost ? nativeBalance - gasCost : 0n;
        
        if (sweepAmount > 0n) {
          console.log(pc.blue(`  Wallet ${w.index} sweeping ${formatEther(sweepAmount)} ICBX back to funding wallet...`));
          const sweepTx = await w.wallet.sendTransaction({
            to: fundingWallet.address,
            value: sweepAmount,
            gasLimit: estimatedGas,
            gasPrice
          });
          await sweepTx.wait();
          totalSwept += sweepAmount;
          console.log(pc.cyan(`  Wallet ${w.index} sweep complete.`));
        } else {
          console.log(pc.dim(`  Wallet ${w.index} has ${formatEther(nativeBalance)} ICBX, but sweep gas cost is ${formatEther(gasCost)}. Dust left behind.`));
        }
        
        // Mark as depleted in DB
        updateWalletState(w.index, 'depleted', 0n, 0n, w.profitTargetMultiplier);
      } catch (err: any) {
        console.error(pc.red(`  Wallet ${w.index} sweep FAILED: ${err.message}`));
      }
    }
  }));
  
  console.log(pc.cyan(pc.bold(`\n=== FORCE SELL COMPLETE ===`)));
  console.log(pc.green(`Wallets with tokens sold: ${walletsProcessed}`));
  console.log(pc.green(`Total ICBX swept back to funding wallet: ${formatEther(totalSwept)}`));
  console.log(pc.dim(`Funding wallet: ${fundingWallet.address}`));
}

forceSellAll().catch(err => {
  console.error('Force sell fatal error:', err);
  process.exit(1);
});
