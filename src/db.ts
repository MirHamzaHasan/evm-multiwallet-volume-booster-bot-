import Database from 'better-sqlite3';
import path from 'path';
import { BotWallet, WalletState } from './wallets';

const DB_PATH = path.join(process.cwd(), 'bot.db');

let db: Database.Database;

/** Initialize the database and create tables if they don't exist. */
export function initDb(): void {
  db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL'); // better concurrent read perf

  db.exec(`
    CREATE TABLE IF NOT EXISTS wallets (
      idx        INTEGER PRIMARY KEY,
      address    TEXT    NOT NULL,
      state      TEXT    NOT NULL DEFAULT 'idle',
      token_balance TEXT NOT NULL DEFAULT '0',
      cost_basis    TEXT NOT NULL DEFAULT '0',
      profit_target REAL NOT NULL DEFAULT 1.0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS meta (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  // Seed next_wallet_index if it doesn't exist
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get('next_wallet_index') as { value: string } | undefined;
  if (!row) {
    db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('next_wallet_index', '0');
  }

  console.log(`Database initialized at ${DB_PATH}`);
}

// ─── Meta helpers ────────────────────────────────────────────

export function getNextWalletIndex(): number {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get('next_wallet_index') as { value: string };
  return parseInt(row.value, 10);
}

export function setNextWalletIndex(n: number): void {
  db.prepare('UPDATE meta SET value = ? WHERE key = ?').run(n.toString(), 'next_wallet_index');
}

// ─── Wallet helpers ──────────────────────────────────────────

interface WalletRow {
  idx: number;
  address: string;
  state: string;
  token_balance: string;
  cost_basis: string;
  profit_target: number;
}

/** Save a newly derived wallet to the database. */
export function saveWallet(w: BotWallet): void {
  db.prepare(`
    INSERT OR REPLACE INTO wallets (idx, address, state, token_balance, cost_basis, profit_target)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    w.index,
    w.wallet.address,
    w.state,
    w.tokenBalance.toString(),
    w.costBasisEth.toString(),
    w.profitTargetMultiplier
  );
}

/** Bulk-save a batch of wallets inside a transaction for speed. */
export function saveWalletBatch(wallets: BotWallet[]): void {
  const insert = db.prepare(`
    INSERT OR REPLACE INTO wallets (idx, address, state, token_balance, cost_basis, profit_target)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const tx = db.transaction((ws: BotWallet[]) => {
    for (const w of ws) {
      insert.run(w.index, w.wallet.address, w.state, w.tokenBalance.toString(), w.costBasisEth.toString(), w.profitTargetMultiplier);
    }
  });
  tx(wallets);
}

/** Update a wallet's state and optionally its balances / profit target. */
export function updateWalletState(
  index: number,
  state: WalletState,
  tokenBalance?: bigint,
  costBasis?: bigint,
  profitTarget?: number
): void {
  if (tokenBalance !== undefined && costBasis !== undefined && profitTarget !== undefined) {
    db.prepare(`
      UPDATE wallets SET state = ?, token_balance = ?, cost_basis = ?, profit_target = ? WHERE idx = ?
    `).run(state, tokenBalance.toString(), costBasis.toString(), profitTarget, index);
  } else if (tokenBalance !== undefined && costBasis !== undefined) {
    db.prepare(`
      UPDATE wallets SET state = ?, token_balance = ?, cost_basis = ? WHERE idx = ?
    `).run(state, tokenBalance.toString(), costBasis.toString(), index);
  } else {
    db.prepare('UPDATE wallets SET state = ? WHERE idx = ?').run(state, index);
  }
}

/** Load all previously saved wallets from the database. Returns raw rows (caller reconstructs BotWallet). */
export function loadAllWalletRows(): WalletRow[] {
  return db.prepare('SELECT * FROM wallets ORDER BY idx ASC').all() as WalletRow[];
}
