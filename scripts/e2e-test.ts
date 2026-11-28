import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Readable } from 'node:stream';
import 'dotenv/config';

type JsonResponse = {
  response: Response;
  body: Record<string, unknown>;
};

const rootPath = process.cwd();
const tokenStatePath = path.join(rootPath, '.solana', 'token-voting-state.json');
const tsxCliPath = createRequire(import.meta.url).resolve('tsx/cli');
const fakeEmailDomain = 'example.test';
const requestTimeoutMs = 180_000;
const minuteMs = 60_000;
const setupBufferMs = 10 * minuteMs;
const votingWindowMs = 5 * minuteMs;

let server: ChildProcessByStdio<null, Readable, Readable> | undefined;
let isolatedStatePath: string | undefined;
let failed = false;
let baseUrl = '';
let electionId = '';
let verificationCode: string | undefined;
let verificationToken = '';
let explorerUrl = '';

function printStep(name: string, passed: boolean): void {
  console.log(`${passed ? 'PASS' : 'FAIL'} - ${name}`);
  if (!passed) failed = true;
}

async function runStep(name: string, action: () => Promise<void>): Promise<void> {
  if (failed) {
    printStep(`${name} (skipped: prerequisite failed)`, false);
    return;
  }
  try {
    await action();
    printStep(name, true);
  } catch {
    printStep(name, false);
  }
}

function requireValue<T>(value: T | undefined, name: string): T {
  if (value === undefined) {
    throw new Error(`${name} is unavailable.`);
  }
  return value;
}

function hasRequiredConfiguration(): boolean {
  const adminToken = process.env.ADMIN_API_TOKEN || '';
  const hmacSecret = process.env.VOTER_HMAC_SECRET || '';
  const encodedRelayerKey = process.env.RELAYER_SECRET_KEY || '';
  const relayerKeyBytes = Buffer.from(encodedRelayerKey, 'base64');
  return (
    adminToken.length >= 32 &&
    Buffer.byteLength(hmacSecret) >= 32 &&
    relayerKeyBytes.length === 64 &&
    relayerKeyBytes.toString('base64') === encodedRelayerKey &&
    (!process.env.SOLANA_CLUSTER || process.env.SOLANA_CLUSTER === 'devnet')
  );
}

async function getAvailablePort(): Promise<number> {
  const probe = net.createServer();
  await new Promise<void>((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', resolve);
  });
  const address = probe.address();
  if (!address || typeof address === 'string') {
    probe.close();
    throw new Error('Could not allocate a local port.');
  }
  await new Promise<void>((resolve, reject) => {
    probe.close((error) => (error ? reject(error) : resolve()));
  });
  return address.port;
}

async function startBackend(): Promise<void> {
  const port = await getAvailablePort();
  isolatedStatePath = path.join(os.tmpdir(), `voting-e2e-${randomUUID()}.json`);
  const startTime = Date.now();
  server = spawn(process.execPath, [tsxCliPath, 'server.ts'], {
    cwd: rootPath,
    env: {
      ...process.env,
      PORT: String(port),
      BACKEND_STATE_PATH: isolatedStatePath,
      DEMO_MODE: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const child = server;
  child.stdout.resume();
  child.stderr.resume();
  baseUrl = `http://127.0.0.1:${port}`;

  try {
    while (Date.now() - startTime < 30_000) {
      if (child.exitCode !== null) {
        throw new Error('Backend process exited before becoming ready.');
      }
      try {
        const response = await fetch(`${baseUrl}/api/health`, {
          signal: AbortSignal.timeout(1_000),
        });
        if (response.ok) return;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    throw new Error('Backend startup timed out.');
  } catch (error) {
    await stopBackend();
    try {
      fs.rmSync(isolatedStatePath, { force: true });
    } catch {
      // Keep cleanup failures from masking the startup result.
    }
    throw error;
  }
}

async function stopBackend(): Promise<void> {
  if (!server) return;
  const child = server;
  if (child.exitCode === null) {
    child.kill();
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(resolve, 5_000);
      child.once('exit', () => {
        clearTimeout(timeout);
        resolve();
      });
    });
    if (child.exitCode === null) child.kill('SIGKILL');
  }
  server = undefined;
}

function cleanTemporaryState(): void {
  if (!isolatedStatePath) return;
  try {
    fs.rmSync(isolatedStatePath, { force: true });
  } catch {
    printStep('Remove temporary backend state', false);
  }
  isolatedStatePath = undefined;
}

async function requestJson(
  route: string,
  options: RequestInit = {},
  timeoutMs = requestTimeoutMs
): Promise<JsonResponse> {
  const response = await fetch(`${baseUrl}${route}`, {
    ...options,
    signal: AbortSignal.timeout(timeoutMs),
  });
  let body: Record<string, unknown> = {};
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    // The caller reports the step as failed if the endpoint did not return JSON.
  }
  return { response, body };
}

async function waitForTime(timestamp: string): Promise<void> {
  const delay = Date.parse(timestamp) - Date.now();
  if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
}

async function waitForVotingReady(): Promise<void> {
  const startTime = Date.now();
  while (Date.now() - startTime < 15 * minuteMs) {
    if (server?.exitCode !== null && server?.exitCode !== undefined) {
      throw new Error('Backend exited before voting opened.');
    }
    const { response, body } = await requestJson(`/api/elections/${electionId}`);
    if (response.ok && body.status === 'voting' && body.setupStatus === 'complete') return;
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
  throw new Error('Timed out waiting for scheduled voting and on-chain setup.');
}

async function main(): Promise<void> {
  const runId = randomUUID().replaceAll('-', '').slice(0, 12);
  const voterEmails = [1, 2, 3, 4, 5].map((number) => `e2e-${runId}-voter${number}@${fakeEmailDomain}`);
  const adminToken = process.env.ADMIN_API_TOKEN || '';
  const registrationOpensAt = new Date(Math.ceil(Date.now() / minuteMs) * minuteMs).toISOString();
  const registrationClosesAt = new Date(Date.parse(registrationOpensAt) + minuteMs).toISOString();
  const votingOpensAt = new Date(Date.parse(registrationClosesAt) + setupBufferMs).toISOString();
  const votingClosesAt = new Date(Date.parse(votingOpensAt) + votingWindowMs).toISOString();
  const adminHeaders = {
    authorization: `Bearer ${adminToken}`,
    'content-type': 'application/json',
  };

  await runStep('Required devnet configuration is present', async () => {
    if (!hasRequiredConfiguration()) {
      throw new Error('Required environment configuration is missing or invalid.');
    }
  });

  await runStep('No existing token-election state will be overwritten', async () => {
    if (fs.existsSync(tokenStatePath)) {
      throw new Error('An existing devnet token election must be preserved.');
    }
  });

  await runStep('Backend starts and passes its health check', startBackend);

  await runStep('Create election with two candidates', async () => {
    const { response, body } = await requestJson('/api/elections', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: `E2E Demo ${runId}`,
        candidates: ['Candidate A', 'Candidate B'],
        registrationOpensAt,
        registrationClosesAt,
        votingOpensAt,
        votingClosesAt,
        tallyVisibility: 'live',
      }),
    });
    if (response.status !== 201 || typeof body.id !== 'string') {
      throw new Error('Election creation failed.');
    }
    electionId = body.id;
  });

  await runStep('Upload five fake voters during registration', async () => {
    await waitForTime(registrationOpensAt);
    const csv = `email\r\n${voterEmails.join('\r\n')}\r\n`;
    const { response, body } = await requestJson(
      `/api/elections/${electionId}/voters`,
      {
        method: 'POST',
        headers: {
          authorization: adminHeaders.authorization,
          'content-type': 'text/csv',
        },
        body: csv,
      }
    );
    if (response.status !== 200 || body.uploaded !== voterEmails.length) {
      throw new Error('Voter upload failed.');
    }
  });

  await runStep('Freeze voters and complete scheduled on-chain setup', async () => {
    await waitForVotingReady();
    const { response, body } = await requestJson(`/api/elections/${electionId}`);
    if (response.status !== 200 || body.eligibleVoterCount !== voterEmails.length) {
      throw new Error('Scheduled voter-list freeze failed.');
    }
  });

  await runStep('Request a one-time code for fake voter 1', async () => {
    const { response, body } = await requestJson(`/api/elections/${electionId}/verification-codes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: voterEmails[0] }),
    });
    if (response.status !== 202) {
      throw new Error('Verification-code request failed.');
    }
    verificationCode = typeof body.demoCode === 'string' ? body.demoCode : undefined;
  });

  await runStep('Receive the local demo-only code', async () => {
    requireValue(verificationCode, 'Demo verification code');
  });

  await runStep('Verify fake voter 1', async () => {
    const code = requireValue(verificationCode, 'One-time code');
    const { response, body } = await requestJson(`/api/elections/${electionId}/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: voterEmails[0], code }),
    });
    if (response.status !== 200 || typeof body.verificationToken !== 'string') {
      throw new Error('Voter verification failed.');
    }
    verificationToken = body.verificationToken;
  });

  await runStep('Cast the first vote', async () => {
    const { response, body } = await requestJson(`/api/elections/${electionId}/vote`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ verificationToken, candidate: 'Candidate A' }),
    });
    if (response.status !== 200 || typeof body.explorerUrl !== 'string') {
      throw new Error('Vote submission failed.');
    }
    explorerUrl = body.explorerUrl;
    console.log(`Explorer: ${explorerUrl}`);
  });

  await runStep('Show the demo already-voted message without issuing another code', async () => {
    const { response, body } = await requestJson(`/api/elections/${electionId}/verification-codes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: voterEmails[0] }),
    });
    if (response.status !== 409 || typeof body.error !== 'string' || !body.error.includes('already voted')) {
      throw new Error('Repeat verification request did not return the demo already-voted message.');
    }
  });

  await runStep('Refuse a second vote from the same voter', async () => {
    const { response } = await requestJson(`/api/elections/${electionId}/vote`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ verificationToken, candidate: 'Candidate B' }),
    });
    if (response.status !== 401) {
      throw new Error('A repeated vote was not refused.');
    }
  });

  await runStep('Read results and confirm the on-chain tally', async () => {
    const { response, body } = await requestJson(`/api/elections/${electionId}/results`);
    const results = body.results;
    if (
      response.status !== 200 ||
      body.eligibleVoterCount !== voterEmails.length ||
      body.totalSupply !== String(voterEmails.length) ||
      typeof body.mintExplorerUrl !== 'string' ||
      !Array.isArray(results)
    ) {
      throw new Error('Results did not match the expected voter supply.');
    }
    const candidateA = results.find(
      (result) =>
        typeof result === 'object' &&
        result !== null &&
        'candidate' in result &&
        result.candidate === 'Candidate A' &&
        'votes' in result &&
        result.votes === '1' &&
        'explorerUrl' in result &&
        typeof result.explorerUrl === 'string'
    );
    const candidateB = results.find(
      (result) =>
        typeof result === 'object' &&
        result !== null &&
        'candidate' in result &&
        result.candidate === 'Candidate B' &&
        'votes' in result &&
        result.votes === '0'
    );
    if (!candidateA || !candidateB) {
      throw new Error('Candidate tallies did not match the expected vote.');
    }
    console.log(`Mint: ${body.mintExplorerUrl}`);
    console.log(`Candidate A: ${candidateA.explorerUrl}`);
  });

  await stopBackend();
  cleanTemporaryState();

  if (failed) {
    process.exitCode = 1;
    return;
  }
  console.log('E2E test passed. Devnet token state is retained; this script will not overwrite it on rerun.');
}

main().catch(async () => {
  printStep('E2E test completed without an unexpected error', false);
  await stopBackend();
  cleanTemporaryState();
  process.exitCode = 1;
});
