import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { openDatabase, owner, setPassword } from '../lib/db.js';

process.umask(0o077);
if (!process.stdin.isTTY) throw new Error('Run interactively in a terminal. No piped passwords.');
const db = openDatabase();
const terminal = createInterface({
  input:process.stdin, terminal:true, historySize:0,
  output:new Writable({ write(chunk, encoding, done) { done(); } })
});
terminal.on('SIGINT', () => process.exit(130));
async function hidden(label) {
  process.stderr.write(label);
  const value = await terminal.question('');
  process.stderr.write('\n');
  return value;
}
try {
  if (owner(db) && process.argv[2] !== '--reset') {
    throw new Error('Password already set. Stop DoDiet, then use --reset to replace it.');
  }
  const password = await hidden('New diary password (12–256 characters): ');
  if (password !== await hidden('Confirm password: ')) throw new Error('Passwords do not match.');
  await setPassword(db, password, process.argv[2] === '--reset');
  console.log('Diary password saved. Start DoDiet to sign in.');
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  terminal.close();
  db.close();
}
