import { formatEther } from 'ethers';
import { reconstructWallet, fundingWallet, provider } from './wallets';
import { getToken } from './dex';
import { initDb, loadAllWalletRows } from './db';
import pc from 'picocolors';

async function checkBalance() {
  console.log(pc.cyan(pc.bold('=== WALLET BALANCES ===\n')));
  
  initDb();
  
  const fundingBalance = await provider.getBalance(fundingWallet.address);
  console.log(pc.cyan(`Funding Wallet (${fundingWallet.address}):`));
  console.log(pc.green(`  ICBX: ${formatEther(fundingBalance)}\n`));

  const rows = loadAllWalletRows();
  if (rows.length === 0) {
    console.log(pc.yellow('No sub-wallets found in database.'));
    return;
  }
  
  console.log(pc.cyan(`Checking ${rows.length} sub-wallets...`));
  
  let totalIcbx = 0n;
  let totalTokens = 0n;
  let activeWallets = 0;
  
  if (rows.length > 0) {
    // Create a dummy wallet to get the token contract
    const dummyWallet = reconstructWallet(rows[0]).wallet;
    const tokenContract = getToken(dummyWallet);
    
    // Concurrently fetch balances for all active (non-depleted) wallets
    await Promise.all(rows.map(async (row) => {
      if (row.state === 'depleted') return; 
      
      activeWallets++;
      const w = reconstructWallet(row);
      
      try {
        const nativeBalance = await provider.getBalance(w.wallet.address);
        const tokenBalance = await tokenContract.balanceOf(w.wallet.address);
        
        totalIcbx += nativeBalance;
        totalTokens += tokenBalance;
        
      } catch (err: any) {
        console.error(pc.red(`Failed to fetch balance for wallet ${w.index}: ${err.message}`));
      }
    }));
  }
  
  console.log(pc.cyan(pc.bold(`\n=== ACTIVE SUB-WALLETS SUMMARY ===`)));
  console.log(pc.cyan(`Active Wallets (not depleted): `) + pc.white(activeWallets.toString()));
  console.log(pc.cyan(`Total ICBX locked in active sub-wallets: `) + pc.green(formatEther(totalIcbx)));
  console.log(pc.cyan(`Total Tokens locked in active sub-wallets: `) + pc.magenta(formatEther(totalTokens)) + '\n');
}

checkBalance().catch(err => {
  console.error('Check balance fatal error:', err);
  process.exit(1);
});
