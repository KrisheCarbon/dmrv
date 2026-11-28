import { readFileSync } from 'node:fs';
import { accountCount, passwordMatches } from './cognito-user-migration.mjs';

const body = JSON.parse(readFileSync(new URL('./password-hashes.json', import.meta.url), 'utf8'));
const accounts = body.accounts ?? [];
const wrongPassword = 'this-is-not-the-saved-password';

if (accountCount() !== accounts.length) {
  throw new Error(`Loaded ${accountCount()} accounts, file has ${accounts.length}.`);
}

let rejected = 0;
for (const account of accounts) {
  const match = await passwordMatches(account.email, wrongPassword);
  if (match) throw new Error('A wrong password was accepted.');
  if (!account.hash.startsWith('$2')) throw new Error('Hash is not bcrypt.');
  rejected += 1;
}

const unknown = await passwordMatches('nobody@example.com', wrongPassword);
if (unknown) throw new Error('Unknown account was accepted.');

console.log(`checked ${rejected} bcrypt hashes; a wrong password was rejected for every account`);
