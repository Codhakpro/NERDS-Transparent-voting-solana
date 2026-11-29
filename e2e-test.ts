import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Readable } from 'node:stream';
import 'dotenv/config';

// This test runs a complete election on short demo windows. Nobody clicks "close": the clock does it.
// It takes roughly 7 to 9 minutes because it waits for the schedule and for devnet.

type JsonResponse = {
  response: Response;
  body: Record<string, unknown>;
};

const rootPath = process.cwd();
const tokenStatePath = path.join(rootPath, '.solana', 'token-voting-state.json');
const tsxCliPath = createRequire(import.meta.url).resolve('tsx/cli');
const fakeEmailDomain = 'example.test';
const requestTimeoutMs = 180_000;

// Schedule, in seconds from the start of the test. Registration is short, then the server runs the
// on-chain setup by itself, then voting opens and closes by the clock.
const REGISTRATION_OPENED_AGO_S = 5;
const REGISTRATION_CLOSES_IN_S = 60;
const VOTING_OPENS_AFTER_CLOSE_S = 120;
const VOTING_LENGTH_S = 180;
const EXTENSION_S = 60;

let server: ChildProcessByStdio<null, Readable, Readable> | undefined;
let isolatedStatePath: string | undefined;
let failed = false;
let baseUrl = '';
let electionId = '';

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
  } catch (error) {
    printStep(name, false);
    console.log(`       reason: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
}

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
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
  // DEMO_MODE is forced on for the test: the code comes back in the API reply, no email is sent.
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

async function waitForStatus(wanted: string, timeoutMs: number): Promise<Record<string, unknown>> {
  const startTime = Date.now();
  let last = '';
  while (Date.now() - startTime < timeoutMs) {
    if (server?.exitCode !== null && server?.exitCode !== undefined) {
      throw new Error('Backend exited while waiting.');
    }
    const { body } = await requestJson(`/api/elections/${electionId}`, {}, 10_000);
    last = String(body.status);
    if (last === wanted) return body;
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  throw new Error(`Timed out waiting for status ${wanted} (last seen: ${last}).`);
}

function jsonHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { 'content-type': 'application/json', ...extra };
}

async function getVoterToken(email: string): Promise<string> {
  const request = await requestJson(`/api/elections/${electionId}/verification-codes`, {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify({ email }),
  });
  expect(request.response.status === 202, 'Code request did not return 202.');
  const code = request.body.demoCode;
  expect(typeof code === 'string', 'No demo code was returned for an eligible voter.');
  const verified = await requestJson(`/api/elections/${electionId}/verify`, {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify({ email, code }),
  });
  expect(
    verified.response.status === 200 && typeof verified.body.verificationToken === 'string',
    'Verification failed.'
  );
  return verified.body.verificationToken as string;
}

async function main(): Promise<void> {
  const runId = randomUUID().replaceAll('-', '').slice(0, 12);
  const voterEmails = [1, 2, 3].map((number) => `e2e-${runId}-voter${number}@${fakeEmailDomain}`);
  const adminToken = process.env.ADMIN_API_TOKEN || '';
  const adminHeaders = jsonHeaders({ authorization: `Bearer ${adminToken}` });
  let votingClosesAt = '';
  let firstVoteToken = '';

  await runStep('Required devnet configuration is present', async () => {
    expect(hasRequiredConfiguration(), 'Required environment configuration is missing or invalid.');
  });

  await runStep('No existing token-election state will be overwritten', async () => {
    expect(!fs.existsSync(tokenStatePath), 'An existing devnet token election must be preserved. Run npm run reset:demo first.');
  });

  await runStep('Backend starts and passes its health check (demo mode)', startBackend);

  await runStep('Create a scheduled election with two candidates', async () => {
    const startMs = Date.now();
    const at = (seconds: number) => new Date(startMs + seconds * 1000).toISOString();
    const closesInS = REGISTRATION_CLOSES_IN_S;
    const { response, body } = await requestJson('/api/elections', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: `E2E Demo ${runId}`,
        candidates: ['Candidate A', 'Candidate B'],
        tallyVisibility: 'live',
        schedule: {
          registrationOpensAt: at(-REGISTRATION_OPENED_AGO_S),
          registrationClosesAt: at(closesInS),
          votingOpensAt: at(closesInS + VOTING_OPENS_AFTER_CLOSE_S),
          votingClosesAt: at(closesInS + VOTING_OPENS_AFTER_CLOSE_S + VOTING_LENGTH_S),
        },
      }),
    });
    expect(response.status === 201 && typeof body.id === 'string', 'Election creation failed.');
    expect(body.status === 'registration', `Expected registration, got ${String(body.status)}.`);
    electionId = body.id as string;
    votingClosesAt = (body.schedule as Record<string, string>).votingClosesAt;
  });

  await runStep('There is no way to close, lock or end an election by hand', async () => {
    for (const route of ['close', 'lock']) {
      const { response } = await requestJson(`/api/elections/${electionId}/${route}`, {
        method: 'POST',
        headers: adminHeaders,
      });
      expect(response.status === 404, `POST /${route} should not exist (got ${response.status}).`);
    }
  });

  await runStep('Upload three fake voters during registration', async () => {
    const csv = `email\r\n${voterEmails.join('\r\n')}\r\n`;
    const { response, body } = await requestJson(`/api/elections/${electionId}/voters`, {
      method: 'POST',
      headers: { authorization: adminHeaders.authorization, 'content-type': 'text/csv' },
      body: csv,
    });
    expect(response.status === 200 && body.uploaded === voterEmails.length, 'Voter upload failed.');
  });

  await runStep('No code is issued before voting opens', async () => {
    const { response, body } = await requestJson(`/api/elections/${electionId}/verification-codes`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ email: voterEmails[0] }),
    });
    expect(response.status === 202, 'Code request did not return 202.');
    expect(body.demoCode === undefined, 'A code was issued before voting opened.');
    expect(typeof body.demoMessage === 'string', 'Demo mode should explain why no code was issued.');
  });

  await runStep('Registration closes by the clock and the list is frozen', async () => {
    await waitForStatus('registration_closed', 3 * 60_000);
    const csv = `email\r\n${voterEmails[0]}\r\nlate-${runId}@${fakeEmailDomain}\r\n`;
    const { response } = await requestJson(`/api/elections/${electionId}/voters`, {
      method: 'POST',
      headers: { authorization: adminHeaders.authorization, 'content-type': 'text/csv' },
      body: csv,
    });
    expect(response.status === 409, 'The voter list was not frozen after registration closed.');
  });

  await runStep('The server runs the on-chain setup by itself, then voting opens by the clock', async () => {
    const body = await waitForStatus('voting', 8 * 60_000);
    expect(body.onChainSetup === 'done', 'Voting opened before the on-chain setup was done.');
    expect(body.eligibleVoterCount === 3, 'Eligible voter count should be 3.');
  });

  await runStep('Verify fake voter 1 with a demo code', async () => {
    firstVoteToken = await getVoterToken(voterEmails[0]);
  });

  await runStep('Cast the first vote', async () => {
    const { response, body } = await requestJson(`/api/elections/${electionId}/vote`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ verificationToken: firstVoteToken, candidate: 'Candidate A' }),
    });
    expect(response.status === 200 && typeof body.explorerUrl === 'string', 'Vote submission failed.');
    console.log(`Explorer: ${String(body.explorerUrl)}`);
  });

  await runStep('A voter who already voted gets a clear reason and no new code', async () => {
    const { response, body } = await requestJson(`/api/elections/${electionId}/verification-codes`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ email: voterEmails[0] }),
    });
    expect(response.status === 202, 'Repeat request did not return the generic status.');
    expect(body.demoCode === undefined, 'Backend issued another code for a voter who already voted.');
    expect(/already voted/i.test(String(body.demoMessage)), 'The already-voted message is missing.');
  });

  await runStep('Refuse a second vote from the same voter', async () => {
    const { response } = await requestJson(`/api/elections/${electionId}/vote`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ verificationToken: firstVoteToken, candidate: 'Candidate B' }),
    });
    expect(response.status === 401, 'A repeated vote was not refused.');
  });

  await runStep('A deadline can be extended with a public reason, never shortened', async () => {
    const newTime = new Date(Date.parse(votingClosesAt) + EXTENSION_S * 1000).toISOString();
    const tooShort = await requestJson(`/api/elections/${electionId}/extend`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ which: 'votingClosesAt', newTime, reason: 'short' }),
    });
    expect(tooShort.response.status === 400, 'An extension without a proper reason was accepted.');
    const earlier = await requestJson(`/api/elections/${electionId}/extend`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        which: 'votingClosesAt',
        newTime: new Date(Date.parse(votingClosesAt) - 30_000).toISOString(),
        reason: 'Trying to end the vote early',
      }),
    });
    expect(earlier.response.status === 409, 'Shortening a deadline was not refused.');
    const accepted = await requestJson(`/api/elections/${electionId}/extend`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ which: 'votingClosesAt', newTime, reason: 'Test extension for the end-to-end run' }),
    });
    expect(accepted.response.status === 200, 'A valid extension was refused.');
    const extensions = accepted.body.extensions;
    expect(Array.isArray(extensions) && extensions.length === 1, 'The extension is not in the public log.');
    votingClosesAt = newTime;
  });

  await runStep('Results show the vote and the on-chain proof while voting is open', async () => {
    const { response, body } = await requestJson(`/api/elections/${electionId}/results`);
    const results = body.results;
    expect(
      response.status === 200 &&
        body.eligibleVoterCount === 3 &&
        body.totalSupply === '3' &&
        body.resultsHidden === false &&
        typeof body.mintExplorerUrl === 'string' &&
        Array.isArray(results),
      'Results did not match the expected voter supply.'
    );
    const tally = new Map<string, string>();
    for (const row of results as Array<Record<string, unknown>>) {
      tally.set(String(row.candidate), String(row.votes));
    }
    expect(tally.get('Candidate A') === '1' && tally.get('Candidate B') === '0', 'Tallies did not match the vote.');
    console.log(`Mint: ${String(body.mintExplorerUrl)}`);
  });

  await runStep('Voting closes by the clock after the extension', async () => {
    expect(Date.now() < Date.parse(votingClosesAt), 'The extended deadline had already passed.');
    await waitForStatus('closed', 6 * 60_000);
  });

  await runStep('After closing: no code is issued, votes are refused, results stay readable', async () => {
    const { response, body } = await requestJson(`/api/elections/${electionId}/verification-codes`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ email: voterEmails[1] }),
    });
    expect(response.status === 202 && body.demoCode === undefined, 'A code was issued after voting closed.');
    const vote = await requestJson(`/api/elections/${electionId}/vote`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ verificationToken: firstVoteToken, candidate: 'Candidate B' }),
    });
    expect(vote.response.status === 409, 'A vote was accepted after voting closed.');
    const results = await requestJson(`/api/elections/${electionId}/results`);
    expect(results.response.status === 200 && results.body.totalSupply === '3', 'Results were not readable after closing.');
  });

  await stopBackend();
  cleanTemporaryState();

  if (failed) {
    process.exitCode = 1;
    return;
  }
  console.log('E2E test passed. Devnet token state is retained; run npm run reset:demo before running it again.');
}

main().catch(async (error: unknown) => {
  printStep('E2E test completed without an unexpected error', false);
  console.log(`       reason: ${error instanceof Error ? error.message : 'unknown error'}`);
  await stopBackend();
  cleanTemporaryState();
  process.exitCode = 1;
});
