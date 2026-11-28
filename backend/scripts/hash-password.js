#!/usr/bin/env node
const crypto = require('crypto');
const readline = require('readline');

const HASH_PREFIX = 'scrypt';
const SALT_BYTES = 16;
const KEY_LENGTH = 64;
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1 };

function hashPassword(password) {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('Password cannot be empty.');
  }
  const saltHex = crypto.randomBytes(SALT_BYTES).toString('hex');
  const derivedKey = crypto.scryptSync(password, saltHex, KEY_LENGTH, SCRYPT_OPTIONS);
  return `${HASH_PREFIX}$${saltHex}$${derivedKey.toString('hex')}`;
}

function printResult(hash, rawOnly) {
  if (rawOnly) {
    process.stdout.write(`${hash}\n`);
    return;
  }
  console.log('');
  console.log('Password hash (copy into the "pass" column of backend/data/allowed_users.csv):');
  console.log('');
  console.log(hash);
  console.log('');
  console.log('Example CSV row:');
  console.log(`username,${hash},user`);
  console.log('');
}

function promptPassword() {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      let data = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk) => {
        data += chunk;
      });
      process.stdin.on('end', () => {
        resolve(data.replace(/\r?\n$/, ''));
      });
      process.stdin.on('error', reject);
      return;
    }

    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });

    // Mask typed characters in interactive TTY mode
    const origWrite = rl._writeToOutput;
    let muted = false;
    rl._writeToOutput = function (str) {
      if (muted && str !== '\r\n' && str !== '\n' && str !== '\r') {
        rl.output.write('*');
      } else {
        origWrite.call(rl, str);
      }
    };

    rl.question('Enter password to hash: ', (answer) => {
      muted = false;
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
    muted = true;
  });
}

async function main() {
  const args = process.argv.slice(2);
  const rawOnly = args.includes('--raw');
  const positional = args.filter((arg) => arg !== '--raw');

  if (args.includes('--help') || args.includes('-h')) {
    console.log('Usage:');
    console.log('  node backend/scripts/hash-password.js [password] [--raw]');
    console.log('  npm run hash-password -- [password]');
    console.log('');
    console.log('If no password argument is provided, prompts interactively.');
    process.exit(0);
  }

  const password = positional.length > 0 ? positional[0] : await promptPassword();
  if (!password) {
    console.error('Error: Password cannot be empty.');
    process.exit(1);
  }

  const hash = hashPassword(password);
  printResult(hash, rawOnly);
}

main().catch((err) => {
  console.error('Error:', err.message || err);
  process.exit(1);
});
