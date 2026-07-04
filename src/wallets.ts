import { Wallet, JsonRpcProvider, id } from 'ethers';
import { ENV } from './config';
import { getNextWalletIndex, setNextWalletIndex, saveWalletBatch } from './db';

export type WalletState = 'idle' | 'buying' | 'holding' | 'selling' | 'depleted';

export interface BotWallet {
  wallet: Wallet;
  index: number;
  state: WalletState;
  tokenBalance: bigint;
  costBasisEth: bigint;
  profitTargetMultiplier: number;
}

export const provider = new JsonRpcProvider(ENV.RPC_URL);

export const fundingWallet = new Wallet(ENV.FUNDING_PRIVATE_KEY, provider);

/**
 * Derive the next `count` wallets starting at the persisted nextWalletIndex.
 * Each wallet gets a fresh randomized profit target.
 * Saves the new wallets + updated index to the database.
 */
export function deriveNextBatch(count: number): BotWallet[] {
  let nextIdx = getNextWalletIndex();
  const batch: BotWallet[] = [];
  for (let i = 0; i < count; i++) {
    const idx = nextIdx++;
    const privateKey = id(ENV.FUNDING_PRIVATE_KEY + idx.toString());
    const wallet = new Wallet(privateKey, provider);
    batch.push({
      wallet,
      index: idx,
      state: 'idle',
      tokenBalance: 0n,
      costBasisEth: 0n,
      profitTargetMultiplier: getRandomProfitTarget()
    });
  }
  // Persist updated index + new wallets to DB
  setNextWalletIndex(nextIdx);
  saveWalletBatch(batch);

  console.log(`Derived batch of ${count} wallets (indices ${nextIdx - count}–${nextIdx - 1}). Total wallets ever derived: ${nextIdx}`);
  return batch;
}

/**
 * Reconstruct a BotWallet from a persisted DB row.
 * Called on startup to recover previously derived wallets.
 */
export function reconstructWallet(row: {
  idx: number;
  state: string;
  token_balance: string;
  cost_basis: string;
  profit_target: number;
}): BotWallet {
  const privateKey = id(ENV.FUNDING_PRIVATE_KEY + row.idx.toString());
  const wallet = new Wallet(privateKey, provider);
  return {
    wallet,
    index: row.idx,
    state: row.state as WalletState,
    tokenBalance: BigInt(row.token_balance),
    costBasisEth: BigInt(row.cost_basis),
    profitTargetMultiplier: row.profit_target
  };
}

/** Returns a random batch size between BATCH_SIZE_MIN and BATCH_SIZE_MAX. */
export function getRandomBatchSize(): number {
  return ENV.BATCH_SIZE_MIN + Math.floor(Math.random() * (ENV.BATCH_SIZE_MAX - ENV.BATCH_SIZE_MIN + 1));
}

export function getRandomProfitTarget(): number {
  return ENV.PROFIT_TARGET_MIN + Math.random() * (ENV.PROFIT_TARGET_MAX - ENV.PROFIT_TARGET_MIN);
}
