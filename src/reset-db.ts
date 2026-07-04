import * as fs from 'fs';
import * as path from 'path';

const dbPath = path.join(__dirname, '..', 'bot.db');

console.log('=== RESET DATABASE ===');

if (fs.existsSync(dbPath)) {
  try {
    fs.unlinkSync(dbPath);
    console.log('✅ Database (bot.db) successfully deleted.');
  } catch (err: any) {
    console.error('❌ Failed to delete database:', err.message);
  }
} else {
  console.log('Database (bot.db) does not exist. Nothing to reset.');
}

console.log('You can now run `npm run dev` to start fresh from Wallet index 0.');
