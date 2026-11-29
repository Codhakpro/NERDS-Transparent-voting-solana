import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import fs from 'node:fs';
import path from 'node:path';
import 'dotenv/config';

const stateDirectory = path.resolve(process.cwd(), '.solana');
const defaultBackendStatePath = path.join(stateDirectory, 'backend-state.json');
const tokenStatePath = path.join(stateDirectory, 'token-voting-state.json');
const configuredBackendStatePath = process.env.BACKEND_STATE_PATH
  ? path.resolve(process.env.BACKEND_STATE_PATH)
  : defaultBackendStatePath;
const backendPort = Number(process.env.PORT || 3001);

async function backendIsRunning(): Promise<boolean> {
  try {
    await fetch(`http://127.0.0.1:${backendPort}/api/health`, {
      signal: AbortSignal.timeout(1_000),
    });
    return true;
  } catch {
    return false;
  }
}

if (configuredBackendStatePath !== defaultBackendStatePath) {
  console.error('Reset stopped: BACKEND_STATE_PATH points outside the default demo state file.');
  process.exitCode = 1;
} else if (await backendIsRunning()) {
  console.error('Reset stopped: stop the backend before clearing election state.');
  process.exitCode = 1;
} else {
  const prompt = createInterface({ input: stdin, output: stdout });
  try {
    console.log('This removes only .solana/backend-state.json and .solana/token-voting-state.json.');
    console.log('That deletes the current election and its schedule, including any scheduled election that has not started.');
    console.log('It does not remove wallets, keys, .env, or on-chain devnet accounts.');
    const confirmation = await prompt.question('Type RESET to continue: ');
    if (confirmation !== 'RESET') {
      console.log('Reset cancelled; no files were removed.');
    } else {
      const stateFiles = [defaultBackendStatePath, tokenStatePath];
      let removedCount = 0;
      for (const filePath of stateFiles) {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
          removedCount += 1;
          console.log(`Removed .solana/${path.basename(filePath)}`);
        }
      }
      for (const leftover of fs.existsSync(stateDirectory) ? fs.readdirSync(stateDirectory) : []) {
        if (/^backend-state\.json\..+\.tmp$/.test(leftover)) {
          fs.unlinkSync(path.join(stateDirectory, leftover));
          console.log(`Removed leftover .solana/${leftover}`);
        }
      }
      console.log(`Demo reset complete (${removedCount} local state file${removedCount === 1 ? '' : 's'} removed).`);
      console.log('On-chain devnet accounts and transactions are unchanged.');
    }
  } catch (error) {
    console.error('Demo reset failed:', error instanceof Error ? error.message : 'Unknown error.');
    process.exitCode = 1;
  } finally {
    prompt.close();
  }
}
