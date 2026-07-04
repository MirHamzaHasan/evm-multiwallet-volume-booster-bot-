import { parseEther, formatEther } from 'ethers';
import { ENV } from './config';
import { BotWallet, deriveNextBatch, fundingWallet, getRandomBatchSize, reconstructWallet } from './wallets';
import { startScheduler } from './scheduler';
import { startMonitor } from './monitor';
import { initDb, loadAllWalletRows } from './db';
import { getPairAddress, getToken } from './dex';
import { provider } from './wallets';
import pc from 'picocolors';

/** Shared mutable wallet array — all loops operate on this. */
const wallets: BotWallet[] = [];
const botAddresses = new Set<string>();

/** Fund every wallet in a batch from the funding wallet. */
async function fundBatch(batch: BotWallet[]) {
  const fundMin = parseEther(ENV.FUND_AMOUNT_MIN);
  const fundMax = parseEther(ENV.FUND_AMOUNT_MAX);

  // 1. Determine who needs funding sequentially
  const needsFunding: { w: BotWallet, fundAmount: bigint }[] = [];
  for (const w of batch) {
    const balance = await w.wallet.provider!.getBalance(w.wallet.address);
    if (balance < fundMin / 2n) {
      const randomRange = fundMax - fundMin;
      const randomOffset = randomRange * BigInt(Math.floor(Math.random() * 1000)) / 1000n;
      needsFunding.push({ w, fundAmount: fundMin + randomOffset });
    } else {
      console.log(pc.dim(`Wallet ${w.index} (${w.wallet.address}) balance ${formatEther(balance)} ICBX is sufficient.`));
    }
  }

  if (needsFunding.length === 0) return;

  // 2. Fetch current nonce and boost gasPrice by 20% to prevent "underpriced" error
  let nonce = await fundingWallet.getNonce();
  const feeData = await fundingWallet.provider!.getFeeData();
  const gasPrice = feeData.gasPrice ? (feeData.gasPrice * 120n) / 100n : undefined;

  // 3. Execute funding concurrently with explicit nonces
  await Promise.all(needsFunding.map(async ({ w, fundAmount }) => {
    const txNonce = nonce++;
    console.log(pc.magenta(`Wallet ${w.index} (${w.wallet.address}) is low. Funding with ${formatEther(fundAmount)} ICBX...`));
    try {
      const tx = await fundingWallet.sendTransaction({
        to: w.wallet.address,
        value: fundAmount,
        nonce: txNonce,
        gasPrice,
        gasLimit: 21000n
      });
      await tx.wait();
      console.log(pc.green(`Wallet ${w.index} funded.`));
    } catch (err: any) {
      console.error(pc.red(`Failed to fund wallet ${w.index}: ${err.message}`));
    }
  }));
}

/**
 * Batch replenishment loop.
 * Checks every 5 seconds whether the number of idle wallets has dropped
 * below the low-water mark (BATCH_SIZE_MIN). If so, derives, funds, and
 * pushes a new batch into the shared array.
 */
async function startBatchReplenisher() {
  while (true) {
    const idleCount = wallets.filter(w => w.state === 'idle').length;

    if (idleCount < ENV.BATCH_SIZE_MIN) {
      const batchSize = getRandomBatchSize();
      console.log(pc.cyan(`\n--- Low-water mark hit (${idleCount} idle < ${ENV.BATCH_SIZE_MIN}). Spawning new batch of ${batchSize} wallets... ---`));
      const batch = deriveNextBatch(batchSize);
      batch.forEach(w => botAddresses.add(w.wallet.address.toLowerCase()));
      await fundBatch(batch);
      wallets.push(...batch);
      console.log(pc.cyan(`--- Batch added. Total wallets in pool: ${wallets.length} ---\n`));
    }

    await new Promise(r => setTimeout(r, 5000));
  }
}

async function main() {
  console.log(pc.cyan(pc.bold('Starting ICB Volume Bot...')));
  console.log(pc.cyan(`Funding Wallet Address: ${fundingWallet.address}`));
  botAddresses.add(fundingWallet.address.toLowerCase());
  
  // Initialize SQLite database
  initDb();
  
  // Recover previously derived wallets from the database
  const existingRows = loadAllWalletRows();
  if (existingRows.length > 0) {
    console.log(pc.cyan(`Recovering ${existingRows.length} wallets from database...`));
    for (const row of existingRows) {
      const w = reconstructWallet(row);
      wallets.push(w);
      botAddresses.add(w.wallet.address.toLowerCase());
      console.log(pc.dim(`  Recovered wallet ${w.index} (${w.wallet.address}) — state: ${w.state}, tokens: ${w.tokenBalance.toString()}, costBasis: ${formatEther(w.costBasisEth)} ICBX`));
    }
    console.log(pc.green(`Recovery complete. ${wallets.length} wallets loaded.`));
  } else {
    // No existing wallets — create initial batch
    const initialBatchSize = getRandomBatchSize();
    console.log(`No existing wallets found. Creating initial batch of ${initialBatchSize} wallets...`);
    const initialBatch = deriveNextBatch(initialBatchSize);
    initialBatch.forEach(w => botAddresses.add(w.wallet.address.toLowerCase()));
    await fundBatch(initialBatch);
    wallets.push(...initialBatch);
  }
  
  try {
    const pairAddress = (await getPairAddress()).toLowerCase();
    const tokenContract = getToken(provider);
    
    tokenContract.on("Transfer", (from: string, to: string, value: bigint) => {
      const fromLower = from.toLowerCase();
      const toLower = to.toLowerCase();
      
      if (fromLower === '0x0000000000000000000000000000000000000000' || toLower === '0x0000000000000000000000000000000000000000') return;
      
      if (botAddresses.has(fromLower) || botAddresses.has(toLower)) return;
      
      const formattedValue = parseFloat(formatEther(value)).toFixed(2);
      
      if (fromLower === pairAddress) {
        console.log(pc.bgGreen(pc.white(pc.bold(` 🚨 EXTERNAL BUY DETECTED: Someone bought ${formattedValue} tokens! `))));
      } else if (toLower === pairAddress) {
        console.log(pc.bgRed(pc.white(pc.bold(` 🚨 EXTERNAL SELL DETECTED: Someone sold ${formattedValue} tokens! `))));
      }
    });
    console.log(pc.cyan('External activity monitor active.'));
  } catch (err) {
    console.log(pc.yellow('External activity monitor could not start (is liquidity added?).'));
  }
  
  console.log(pc.green(pc.bold('Starting loops...')));
  await Promise.all([
    startScheduler(wallets),
    startMonitor(wallets),
    startBatchReplenisher()
  ]);
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
