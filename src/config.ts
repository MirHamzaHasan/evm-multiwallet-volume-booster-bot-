import { config } from 'dotenv';
config();

export const ENV = {
  RPC_URL: process.env.RPC_URL || '',
  FUNDING_PRIVATE_KEY: process.env.FUNDING_PRIVATE_KEY || '',
  ROUTER_ADDRESS: process.env.ROUTER_ADDRESS || '',
  WETH_ADDRESS: process.env.WETH_ADDRESS || '',
  TOKEN_ADDRESS: process.env.TOKEN_ADDRESS || '',
  BATCH_SIZE_MIN: parseInt(process.env.BATCH_SIZE_MIN || '5', 10),
  BATCH_SIZE_MAX: parseInt(process.env.BATCH_SIZE_MAX || '10', 10),
  FUND_AMOUNT_MIN: process.env.FUND_AMOUNT_MIN || '5000',
  FUND_AMOUNT_MAX: process.env.FUND_AMOUNT_MAX || '10000',
  BUY_PERCENTAGE: parseFloat(process.env.BUY_PERCENTAGE || '0.75'),
  MIN_BUY_INTERVAL_MS: parseInt(process.env.MIN_BUY_INTERVAL_MS || '5000', 10),
  MAX_BUY_INTERVAL_MS: parseInt(process.env.MAX_BUY_INTERVAL_MS || '20000', 10),
  MONITOR_INTERVAL_MS: parseInt(process.env.MONITOR_INTERVAL_MS || '4000', 10),
  PROFIT_TARGET_MIN: parseFloat(process.env.PROFIT_TARGET_MIN || '1.0'),
  PROFIT_TARGET_MAX: parseFloat(process.env.PROFIT_TARGET_MAX || '2.0'),
  AUTO_REFILL: process.env.AUTO_REFILL === 'true'
};

const requiredKeys = ['RPC_URL', 'FUNDING_PRIVATE_KEY', 'ROUTER_ADDRESS', 'WETH_ADDRESS', 'TOKEN_ADDRESS'];
for (const key of requiredKeys) {
  if (!ENV[key as keyof typeof ENV]) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
}
