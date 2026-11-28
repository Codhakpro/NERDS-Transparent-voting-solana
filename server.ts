import express, {
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import { getAccount, getMint } from '@solana/spl-token';
import { Connection, PublicKey, clusterApiUrl } from '@solana/web3.js';
import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import 'dotenv/config';
import { encodePublicMemoPayload } from './scripts/public-log.js';

type ElectionStatus =
  | 'registration'
  | 'registration_closed'
  | 'voting'
  | 'closed'
  | 'cancelled';
type VoterStatus = 'eligible' | 'voting' | 'voted';
type TallyVisibility = 'live' | 'after_close';
type SetupStatus = 'pending' | 'running' | 'complete';
type ChainEventType = 'election_created' | 'registration_closed' | 'extension' | 'voting_closed';
type ChainEventPayload = Record<string, unknown>;
type ChainLogEvent = {
  eventId: string;
  type: ChainEventType;
  payload: ChainEventPayload;
  createdAt: string;
  attempts: number;
  retryAt?: string;
  signature?: string;
};

type Candidate = {
  name: string;
};

type TokenCandidate = Candidate & {
  tokenAccount: string;
};

type VoterRecord = {
  status: VoterStatus;
};

type Election = {
  id: string;
  name: string;
  candidates: Candidate[];
  status: ElectionStatus;
  registrationOpensAt: string;
  registrationClosesAt: string;
  votingOpensAt: string;
  votingClosesAt: string;
  originalVotingClosesAt: string;
  tallyVisibility: TallyVisibility;
  setupStatus?: SetupStatus;
  setupVoterHashes?: string[];
  setupCandidates?: Candidate[];
  cancellationReason?: 'no registered voters';
  extensions?: Array<{
    from: string;
    to: string;
    reason: string;
    extendedAt: string;
  }>;
  chainEvents?: ChainLogEvent[];
  voters: Record<string, VoterRecord>;
  createdAt: string;
};

type PersistentState = {
  election: Election | null;
};

type OtpChallenge = {
  codeHash: string;
  expiresAt: number;
  attempts: number;
};

type VoteSession = {
  electionId: string;
  voterHash: string;
  expiresAt: number;
};

type RateBucket = {
  count: number;
  resetsAt: number;
};

type TokenVotingState = {
  electionName: string;
  mintAddress: string;
  eligibleVoterCount: number;
  candidates: TokenCandidate[];
  mintAuthorityRevoked: boolean;
  setupComplete: boolean;
};

type ResultsResponse = {
  election: ReturnType<typeof publicElection>;
  eligibleVoterCount: number;
  totalSupply: string;
  mintExplorerUrl: string;
  results: Array<{ candidate: string; votes: string; explorerUrl: string }>;
};

type CachedResults = {
  expiresAt: number;
  payload: Omit<ResultsResponse, 'election'>;
};

const app = express();
const rootPath = process.cwd();
const dataPath = path.resolve(
  process.env.BACKEND_STATE_PATH || path.join(rootPath, '.solana', 'backend-state.json')
);
const tokenStatePath = path.resolve(
  process.env.TOKEN_VOTING_STATE_PATH || path.join(rootPath, '.solana', 'token-voting-state.json')
);
const rpcUrl = process.env.SOLANA_RPC_URL || clusterApiUrl('devnet');
const explorerBaseUrl = 'https://explorer.solana.com';
const devnetGenesisHash = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const adminApiToken = process.env.ADMIN_API_TOKEN || '';
const voterHmacSecret = process.env.VOTER_HMAC_SECRET || '';
const demoMode = process.env.DEMO_MODE === 'true';
const brevoApiKey = process.env.BREVO_API_KEY || '';
const brevoSenderEmail = process.env.BREVO_SENDER_EMAIL || '';
const brevoSenderName = process.env.BREVO_SENDER_NAME || '';
const port = Number(process.env.PORT || 3001);
const maxCsvBytes = 1024 * 1024;
const otpLifetimeMs = 5 * 60 * 1000;
const brevoRequestTimeoutMs = 8_000;
const voteSessionLifetimeMs = 10 * 60 * 1000;
const lifecycleIntervalMs = 15_000;
const maxExtensions = 3;
const maxTotalExtensionMs = 72 * 60 * 60 * 1000;
const rateBuckets = new Map<string, RateBucket>();
const otpChallenges = new Map<string, OtpChallenge>();
const voteSessions = new Map<string, VoteSession>();
const resultsCache = new Map<string, CachedResults>();
const resultsCacheTtlMs = 5_000;
const tsxCliPath = createRequire(import.meta.url).resolve('tsx/cli');
const tokenScriptPath =
  process.env.TOKEN_VOTING_SCRIPT_PATH || path.join(rootPath, 'scripts', 'token-voting.ts');
const memoRetryBaseMs = 15_000;
const memoRetryMaxMs = 60 * 60 * 1000;
let lifecycleTickRunning = false;
let tokenSetupRunning = false;
let memoDispatchRunning = false;
let finalTallyEventPreparing = false;

function isVotingOpen(election: Election, now = Date.now()): boolean {
  return (
    election.status === 'voting' &&
    election.setupStatus === 'complete' &&
    now >= Date.parse(election.votingOpensAt) &&
    now < Date.parse(election.votingClosesAt)
  );
}

function parseUtcTime(value: unknown): number | undefined {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  ) {
    return undefined;
  }
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value
    ? timestamp
    : undefined;
}

function validateElectionSchedule(body: Record<string, unknown>):
  | {
      registrationOpensAt: string;
      registrationClosesAt: string;
      votingOpensAt: string;
      votingClosesAt: string;
      tallyVisibility: TallyVisibility;
    }
  | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const schedule = {
    registrationOpensAt: body.registrationOpensAt,
    registrationClosesAt: body.registrationClosesAt,
    votingOpensAt: body.votingOpensAt,
    votingClosesAt: body.votingClosesAt,
  };
  const times = Object.values(schedule).map(parseUtcTime);
  const minimumWindowMs = demoMode ? 60_000 : 60 * 60 * 1000;
  if (
    times.some((time) => time === undefined) ||
    times[0]! >= times[1]! ||
    times[1]! >= times[2]! ||
    times[2]! >= times[3]! ||
    times[1]! - times[0]! < minimumWindowMs ||
    times[3]! - times[2]! < minimumWindowMs ||
    (body.tallyVisibility !== 'live' && body.tallyVisibility !== 'after_close')
  ) {
    return undefined;
  }
  return {
    ...schedule,
    registrationOpensAt: schedule.registrationOpensAt as string,
    registrationClosesAt: schedule.registrationClosesAt as string,
    votingOpensAt: schedule.votingOpensAt as string,
    votingClosesAt: schedule.votingClosesAt as string,
    tallyVisibility: body.tallyVisibility,
  };
}

async function sendVerificationCode(email: string, code: string): Promise<void> {
  if (!brevoApiKey || !brevoSenderEmail || !brevoSenderName) {
    console.error('Brevo email delivery is not configured.');
    return;
  }

  try {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': brevoApiKey,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        sender: { email: brevoSenderEmail, name: brevoSenderName },
        to: [{ email }],
        subject: 'Your voting code',
        textContent: `Your voting code is ${code}. It expires in ${otpLifetimeMs / 60_000} minutes. Please ignore this if you did not request it.`,
      }),
      signal: AbortSignal.timeout(brevoRequestTimeoutMs),
    });

    if (!response.ok) {
      console.error(`Brevo email delivery failed with HTTP ${response.status}.`);
    }
  } catch (cause) {
    const reason =
      cause instanceof Error && (cause.name === 'AbortError' || cause.name === 'TimeoutError')
        ? 'timed out'
        : 'request failed';
    console.error(`Brevo email delivery ${reason}.`);
  }
}

function assertConfiguration(): void {
  if (adminApiToken.length < 32) {
    throw new Error('Set ADMIN_API_TOKEN to a random secret of at least 32 characters in .env.');
  }
  if (Buffer.byteLength(voterHmacSecret) < 32) {
    throw new Error('Set VOTER_HMAC_SECRET to a random secret of at least 32 bytes in .env.');
  }
  if (process.env.SOLANA_CLUSTER && process.env.SOLANA_CLUSTER !== 'devnet') {
    throw new Error('This backend is restricted to SOLANA_CLUSTER=devnet.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be a valid TCP port.');
  }
}

function loadPersistentState(): PersistentState {
  if (!fs.existsSync(dataPath)) {
    return { election: null };
  }
  const parsed = JSON.parse(fs.readFileSync(dataPath, 'utf8')) as PersistentState;
  if (!parsed || typeof parsed !== 'object' || !('election' in parsed)) {
    throw new Error('Backend state file is invalid.');
  }
  if (
    parsed.election &&
    (!parseUtcTime(parsed.election.registrationOpensAt) ||
      !parseUtcTime(parsed.election.registrationClosesAt) ||
      !parseUtcTime(parsed.election.votingOpensAt) ||
      !parseUtcTime(parsed.election.votingClosesAt) ||
      !parseUtcTime(parsed.election.originalVotingClosesAt))
  ) {
    throw new Error(
      'Saved election uses the previous manual lifecycle. Stop the backend and use npm run reset:demo before creating a scheduled election.'
    );
  }
  return parsed;
}

let state = loadPersistentState();

function savePersistentState(): void {
  fs.mkdirSync(path.dirname(dataPath), { recursive: true });
  const tempPath = `${dataPath}.${process.pid}.tmp`;
  fs.writeFileSync(tempPath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tempPath, dataPath);
}

function hmac(value: string): string {
  return createHmac('sha256', voterHmacSecret).update(value).digest('hex');
}

function normalizeEmail(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const normalized = value.trim().toLocaleLowerCase('en-US');
  if (
    normalized.length > 254 ||
    !/^[^\s@,]+@[^\s@,]+\.[^\s@,.]+$/.test(normalized)
  ) {
    return undefined;
  }
  return normalized;
}

function requestIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function allowRequest(key: string, maximum: number, windowMs: number): boolean {
  const now = Date.now();
  for (const [bucketKey, bucket] of rateBuckets) {
    if (bucket.resetsAt <= now) {
      rateBuckets.delete(bucketKey);
    }
  }
  if (rateBuckets.size > 10_000) {
    const oldestKeys = [...rateBuckets.entries()]
      .sort(([, a], [, b]) => a.resetsAt - b.resetsAt)
      .slice(0, rateBuckets.size - 8_000)
      .map(([bucketKey]) => bucketKey);
    for (const bucketKey of oldestKeys) {
      rateBuckets.delete(bucketKey);
    }
  }

  const current = rateBuckets.get(key);
  if (!current || current.resetsAt <= now) {
    rateBuckets.set(key, { count: 1, resetsAt: now + windowMs });
    return true;
  }
  if (current.count >= maximum) {
    return false;
  }
  current.count += 1;
  return true;
}

function limitByIp(name: string, maximum: number, windowMs: number): RequestHandler {
  return (req, res, next) => {
    if (!allowRequest(`${name}:ip:${requestIp(req)}`, maximum, windowMs)) {
      res.status(429).json({ error: 'Too many requests. Try again later.' });
      return;
    }
    next();
  };
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const authorization = req.get('authorization') || '';
  const supplied = authorization.match(/^Bearer ([^\s]+)$/i)?.[1] || '';
  const expectedBuffer = Buffer.from(adminApiToken);
  const suppliedBuffer = Buffer.from(supplied);
  if (
    suppliedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(suppliedBuffer, expectedBuffer)
  ) {
    res.status(401).json({ error: 'Admin authorization required.' });
    return;
  }
  next();
}

function getElection(req: Request, res: Response): Election | undefined {
  if (!state.election || state.election.id !== req.params.electionId) {
    res.status(404).json({ error: 'Election not found.' });
    return undefined;
  }
  return state.election;
}

function parseCsv(csv: string): string[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < csv.length; index += 1) {
    const char = csv[index];
    if (quoted) {
      if (char === '"' && csv[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"' && field.length === 0) {
      quoted = true;
    } else if (char === ',') {
      row.push(field.trim());
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && csv[index + 1] === '\n') {
        index += 1;
      }
      row.push(field.trim());
      if (row.some(Boolean)) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (quoted) {
    throw new Error('CSV contains an unclosed quoted field.');
  }
  row.push(field.trim());
  if (row.some(Boolean)) {
    rows.push(row);
  }
  if (rows.length < 2 || rows[0].length !== 1 || rows[0][0].toLocaleLowerCase('en-US') !== 'email') {
    throw new Error('CSV must have an email header and at least one voter row.');
  }

  const hashes: string[] = [];
  for (const voterRow of rows.slice(1)) {
    if (voterRow.length !== 1) {
      throw new Error('CSV must contain exactly one column named email.');
    }
    const email = normalizeEmail(voterRow[0]);
    if (!email) {
      throw new Error('CSV contains an invalid email address.');
    }
    hashes.push(hmac(`email:${email}`));
  }
  if (new Set(hashes).size !== hashes.length) {
    throw new Error('CSV contains duplicate email addresses.');
  }
  return hashes;
}

function demoCodeHash(electionId: string, voterHash: string, code: string): string {
  return hmac(`otp:${electionId}:${voterHash}:${code}`);
}

function queueChainEvent(
  election: Election,
  type: ChainEventType,
  payload: ChainEventPayload,
  sequence = 1
): void {
  const eventSequence = type === 'extension' ? election.extensions?.length ?? 0 : sequence;
  const eventId = `${election.id}:${type}:${eventSequence}`;
  const events = election.chainEvents ?? [];
  if (events.some((event) => event.eventId === eventId)) return;
  election.chainEvents = [
    ...events,
    {
      eventId,
      type,
      payload: { version: 1, eventId, eventType: type, ...payload },
      createdAt: new Date().toISOString(),
      attempts: 0,
    },
  ];
  savePersistentState();
  void processPendingMemoEvents();
}

function scheduleHash(election: Election): string {
  const schedule = {
    registrationOpensAt: election.registrationOpensAt,
    registrationClosesAt: election.registrationClosesAt,
    votingOpensAt: election.votingOpensAt,
    votingClosesAt: election.votingClosesAt,
  };
  return createHash('sha256').update(JSON.stringify(schedule)).digest('hex');
}

function matchingTokenState(election: Election): TokenVotingState {
  if (!fs.existsSync(tokenStatePath)) {
    throw new Error('Token setup state is not available yet.');
  }
  const tokenState = JSON.parse(fs.readFileSync(tokenStatePath, 'utf8')) as TokenVotingState;
  if (
    !tokenState.setupComplete ||
    !tokenState.mintAuthorityRevoked ||
    tokenState.electionName !== election.name ||
    tokenState.eligibleVoterCount !== (election.setupVoterHashes?.length ?? -1) ||
    JSON.stringify(tokenState.candidates.map(({ name }) => name)) !==
      JSON.stringify((election.setupCandidates ?? []).map(({ name }) => name)) ||
    tokenState.candidates.some(({ tokenAccount }) => !tokenAccount)
  ) {
    throw new Error('Token setup state does not match the frozen election.');
  }
  return tokenState;
}

function queueRegistrationClosedEvent(election: Election): void {
  if (!election.setupVoterHashes?.length || !election.setupCandidates?.length) return;
  try {
    const tokenState = matchingTokenState(election);
    const voterFingerprint = createHash('sha256')
      .update([...election.setupVoterHashes].sort().join('\n'))
      .digest('hex');
    const candidateTokenAccounts = tokenState.candidates
      .map(({ tokenAccount }) => tokenAccount)
      .sort();
    const accountChunks: string[][] = [];
    for (let index = 0; index < candidateTokenAccounts.length; index += 6) {
      accountChunks.push(candidateTokenAccounts.slice(index, index + 6));
    }
    accountChunks.forEach((accounts, index) => {
      queueChainEvent(
        election,
        'registration_closed',
        {
          voterFingerprint,
          eligibleVoterCount: election.setupVoterHashes!.length,
          mintAddress: tokenState.mintAddress,
          candidateTokenAccounts: accounts,
          accountPart: index + 1,
          accountParts: accountChunks.length,
        },
        index + 1
      );
    });
  } catch (error) {
    console.error(
      'Could not prepare the public registration memo; it will be retried:',
      error instanceof Error ? error.message : error
    );
  }
}

function queueVotingClosedEvent(election: Election): void {
  if (finalTallyEventPreparing || election.status !== 'closed' || election.setupStatus !== 'complete') return;
  if (Object.values(election.voters).some((voter) => voter.status === 'voting')) return;
  if (election.chainEvents?.some((event) => event.type === 'voting_closed')) return;
  finalTallyEventPreparing = true;
  queueChainEvent(election, 'voting_closed', {});
  finalTallyEventPreparing = false;
}

async function processPendingMemoEvents(): Promise<void> {
  if (memoDispatchRunning) return;
  memoDispatchRunning = true;
  try {
    while (state.election) {
      const election = state.election;
      const now = Date.now();
      const event = election.chainEvents?.find(
        (candidate) => !candidate.signature
      );
      if (!event || (event.retryAt && Date.parse(event.retryAt) > now)) return;
      try {
        const encodedPayload = encodePublicMemoPayload(event.payload).encoded;
        const output = await sendTokenCommand(['memo', '--payload', encodedPayload]);
        const signature = output.match(/\/tx\/([1-9A-HJ-NP-Za-km-z]+)\?cluster=devnet/)?.[1];
        const returnedPayload = output.match(/Memo payload: ([A-Za-z0-9_-]+)/)?.[1];
        if (!signature) throw new Error('Memo command returned no confirmed signature.');
        if (returnedPayload) {
          const parsed = JSON.parse(Buffer.from(returnedPayload, 'base64url').toString('utf8')) as ChainEventPayload;
          if (
            parsed.eventId !== event.eventId ||
            parsed.eventType !== event.type ||
            JSON.stringify(parsed).includes('@')
          ) {
            throw new Error('Memo command returned a mismatched event payload.');
          }
          event.payload = parsed;
        }
        event.signature = signature;
        delete event.retryAt;
        savePersistentState();
      } catch (error) {
        event.attempts += 1;
        const delay = Math.min(
          memoRetryBaseMs * 2 ** Math.min(event.attempts - 1, 16),
          memoRetryMaxMs
        );
        event.retryAt = new Date(Date.now() + delay).toISOString();
        savePersistentState();
        console.error(
          `Public log memo ${event.type} failed; a retry is scheduled.`,
          error instanceof Error ? error.message : error
        );
        return;
      }
    }
  } finally {
    memoDispatchRunning = false;
  }
}

function sendTokenCommand(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [tsxCliPath, tokenScriptPath, ...args], {
      cwd: rootPath,
      env: process.env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) {
        resolve(stdout);
      } else {
        reject(new Error((stderr || stdout || `Token command exited with ${code}`).slice(-2000)));
      }
    });
  });
}

function startAutomaticTokenSetup(election: Election): void {
  if (
    tokenSetupRunning ||
    election.setupStatus === 'complete' ||
    !election.setupVoterHashes?.length ||
    !election.setupCandidates?.length
  ) {
    return;
  }
  tokenSetupRunning = true;
  election.setupStatus = 'running';
  savePersistentState();
  const electionId = election.id;
  void sendTokenCommand([
    'setup',
    '--name',
    election.name,
    '--candidates',
    election.setupCandidates.map(({ name }) => name).join(','),
    '--voters',
    election.setupVoterHashes.join(','),
  ])
    .then(() => {
      if (state.election?.id !== electionId) return;
      state.election.setupStatus = 'complete';
      savePersistentState();
      resultsCache.delete(electionId);
      runLifecycleTick();
    })
    .catch((error: unknown) => {
      if (state.election?.id === electionId) {
        state.election.setupStatus = 'pending';
        savePersistentState();
      }
      console.error(
        'Automatic election setup failed; it will be retried:',
        error instanceof Error ? error.message : error
      );
    })
    .finally(() => {
      tokenSetupRunning = false;
    });
}

function runLifecycleTick(): void {
  if (lifecycleTickRunning) return;
  lifecycleTickRunning = true;
  try {
    const election = state.election;
    if (!election) return;
    const now = Date.now();
    let changed = false;
    if (election.status === 'registration' && now >= Date.parse(election.registrationClosesAt)) {
      const voterHashes = Object.keys(election.voters).sort();
      if (voterHashes.length === 0) {
        election.status = 'cancelled';
        election.cancellationReason = 'no registered voters';
        savePersistentState();
        void processPendingMemoEvents();
        return;
      }
      election.setupVoterHashes = voterHashes;
      election.setupCandidates = election.candidates.map((candidate) => ({ ...candidate }));
      election.setupStatus = 'pending';
      election.status = 'registration_closed';
      changed = true;
    }

    if (
      election.status !== 'cancelled' &&
      election.status !== 'closed' &&
      now >= Date.parse(election.votingClosesAt)
    ) {
      election.status = 'closed';
      changed = true;
    } else if (
      election.status === 'registration_closed' &&
      now >= Date.parse(election.votingOpensAt)
    ) {
      election.status = 'voting';
      changed = true;
    }

    if (changed) {
      savePersistentState();
      resultsCache.delete(election.id);
    }
    if (election.status !== 'cancelled' && election.setupStatus !== 'complete') {
      startAutomaticTokenSetup(election);
    }
    if (election.status !== 'cancelled' && election.setupStatus === 'complete') {
      queueRegistrationClosedEvent(election);
      queueVotingClosedEvent(election);
    }
    void processPendingMemoEvents();
  } catch (error) {
    console.error('Election lifecycle tick failed:', error instanceof Error ? error.message : error);
  } finally {
    lifecycleTickRunning = false;
  }
}

async function connectToDevnet(): Promise<Connection> {
  const connection = new Connection(rpcUrl, 'confirmed');
  if ((await connection.getGenesisHash()) !== devnetGenesisHash) {
    throw new Error('Configured RPC endpoint is not Solana devnet.');
  }
  return connection;
}

function publicElection(election: Election) {
  return {
    id: election.id,
    name: election.name,
    candidates: election.candidates.map(({ name }) => name),
    status: election.status,
    eligibleVoterCount: election.setupVoterHashes?.length ?? 0,
    registrationOpensAt: election.registrationOpensAt,
    registrationClosesAt: election.registrationClosesAt,
    votingOpensAt: election.votingOpensAt,
    votingClosesAt: election.votingClosesAt,
    tallyVisibility: election.tallyVisibility,
    setupStatus: election.setupStatus ?? 'pending',
    extensionCount: election.extensions?.length ?? 0,
    extensions: election.extensions ?? [],
    cancellationReason: election.cancellationReason,
  };
}

app.use((req, res, next) => {
  const origin = req.get('origin');
  if (origin === 'http://localhost:3000' || origin === 'http://127.0.0.1:3000') {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});
app.use(express.json({ limit: '16kb' }));
app.use(express.text({ type: ['text/csv', 'application/csv'], limit: maxCsvBytes }));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', cluster: 'devnet', demoMode });
});

app.post(
  '/api/elections',
  limitByIp('create-election', 10, 15 * 60 * 1000),
  requireAdmin,
  (req, res) => {
    if (state.election) {
      res.status(409).json({ error: 'This demo supports one election at a time.' });
      return;
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const names = req.body?.candidates;
    if (
      !name ||
      name.length > 100 ||
      !Array.isArray(names) ||
      names.length < 2 ||
      names.length > 20 ||
      names.some(
        (candidate: unknown) =>
          typeof candidate !== 'string' ||
          !candidate.trim() ||
          candidate.trim().length > 64 ||
          candidate.includes(',') ||
          /[\r\n]/.test(candidate)
      )
    ) {
      res.status(400).json({ error: 'Provide an election name and 2–20 valid candidate names.' });
      return;
    }
    const candidates = (names as string[]).map((candidate) => candidate.trim());
    const normalizedNames = candidates.map((candidate) => candidate.toLocaleLowerCase('en-US'));
    if (new Set(normalizedNames).size !== normalizedNames.length) {
      res.status(400).json({ error: 'Candidate names must be unique.' });
      return;
    }
    const schedule = validateElectionSchedule(req.body as Record<string, unknown>);
    if (!schedule) {
      const minimumWindow = demoMode ? '1 minute' : '1 hour';
      res.status(400).json({
        error: `Provide four strictly increasing UTC schedule times, with registration and voting windows of at least ${minimumWindow}, and a live or after-close results setting.`,
      });
      return;
    }

    state.election = {
      id: randomUUID(),
      name,
      candidates: candidates.map((candidateName) => ({ name: candidateName })),
      status: 'registration',
      ...schedule,
      originalVotingClosesAt: schedule.votingClosesAt,
      voters: {},
      createdAt: new Date().toISOString(),
    };
    queueChainEvent(state.election, 'election_created', { scheduleHash: scheduleHash(state.election) });
    res.status(201).json(publicElection(state.election));
  }
);

app.post(
  '/api/elections/:electionId/voters',
  limitByIp('upload-voters', 10, 15 * 60 * 1000),
  requireAdmin,
  (req, res) => {
    const election = getElection(req, res);
    if (!election) return;
  const now = Date.now();
  if (
    election.status !== 'registration' ||
    now < Date.parse(election.registrationOpensAt) ||
    now >= Date.parse(election.registrationClosesAt)
  ) {
    const message =
      election.status !== 'registration'
        ? 'Registration has closed; the voter list is frozen.'
        : now < Date.parse(election.registrationOpensAt)
          ? 'Registration has not opened yet.'
          : 'Registration has closed; the voter list is frozen.';
    res.status(409).json({ error: message });
      return;
    }
    if (typeof req.body !== 'string') {
      res.status(415).json({ error: 'Upload the voter list as text/csv.' });
      return;
    }
    try {
      const hashes = parseCsv(req.body);
      election.voters = Object.fromEntries(hashes.map((voterHash) => [voterHash, { status: 'eligible' }]));
      savePersistentState();
      res.json({ uploaded: hashes.length });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid CSV.' });
    }
  }
);

app.get('/api/elections/current', (_req, res) => {
  if (!state.election) {
    res.status(404).json({ error: 'No current election.' });
    return;
  }
  res.json(publicElection(state.election));
});

app.get('/api/elections/:electionId', (req, res) => {
  const election = getElection(req, res);
  if (!election) return;
  res.json(publicElection(election));
});

app.get('/api/elections/:electionId/log', (req, res) => {
  const election = getElection(req, res);
  if (!election) return;
  const events = (election.chainEvents ?? [])
    .filter((event) => event.signature)
    .map((event) => ({
      eventId: event.eventId,
      type: event.type,
      queuedAt: event.createdAt,
      signature: event.signature,
      explorerUrl: `${explorerBaseUrl}/tx/${event.signature}?cluster=devnet`,
      memo: event.payload,
    }));
  res.json({
    electionId: election.id,
    events,
    pendingEventCount: (election.chainEvents ?? []).filter((event) => !event.signature).length,
  });
});

app.post(
  '/api/elections/:electionId/extensions',
  limitByIp('extend-election', 5, 15 * 60 * 1000),
  requireAdmin,
  (req, res) => {
    const election = getElection(req, res);
    if (!election) return;
    const now = Date.now();
    const newVotingClose = parseUtcTime(req.body?.votingClosesAt);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    const extensions = election.extensions ?? [];
    const originalClose = Date.parse(election.originalVotingClosesAt);
    if (
      !isVotingOpen(election, now) ||
      now >= Date.parse(election.votingClosesAt) ||
      newVotingClose === undefined ||
      newVotingClose <= Date.parse(election.votingClosesAt) ||
      newVotingClose > originalClose + maxTotalExtensionMs ||
      !reason ||
      reason.length > 160 ||
      Buffer.byteLength(reason) > 256 ||
      reason.includes('@') ||
      extensions.length >= maxExtensions
    ) {
      res.status(409).json({
        error: 'An extension requires an open voting period, a later UTC deadline, a short reason without email addresses, and fewer than three prior extensions within the 72-hour total limit.',
      });
      return;
    }
    const previousClose = election.votingClosesAt;
    election.votingClosesAt = new Date(newVotingClose).toISOString();
    election.extensions = [
      ...extensions,
      {
        from: previousClose,
        to: election.votingClosesAt,
        reason,
        extendedAt: new Date(now).toISOString(),
      },
    ];
    queueChainEvent(election, 'extension', {
      extensionNumber: election.extensions.length,
      from: previousClose,
      to: election.votingClosesAt,
      reason,
    });
    res.json(publicElection(election));
  }
);

app.post(
  '/api/elections/:electionId/verification-codes',
  limitByIp('request-code', 10, 15 * 60 * 1000),
  async (req, res) => {
    const election = getElection(req, res);
    const email = normalizeEmail(req.body?.email);
    if (!election || !email) {
      if (!res.headersSent) {
        if (demoMode && !email) {
          res.status(400).json({ error: 'Enter a valid eligible voter email address.' });
        } else {
          res.status(202).json({ message: 'If eligible, a demo code will be available shortly.' });
        }
      }
      return;
    }
    const voterHash = hmac(`email:${email}`);
    if (!allowRequest(`request-code:voter:${voterHash}`, 3, 15 * 60 * 1000)) {
      res.status(429).json({ error: 'Too many code requests. Try again later.' });
      return;
    }
    const voter = election.voters[voterHash];
    if (demoMode) {
      if (!isVotingOpen(election)) {
        res.status(409).json({ error: 'Voting is not open for this election.' });
        return;
      }
      if (!voter) {
        res.status(404).json({ error: 'This email is not on the eligible voter list.' });
        return;
      }
      if (voter.status === 'voted') {
        res.status(409).json({ error: 'This voter has already voted.' });
        return;
      }
      if (voter.status !== 'eligible') {
        res.status(409).json({ error: 'This voter cannot request a code right now.' });
        return;
      }
    }
    let demoCode: string | undefined;
    if (isVotingOpen(election) && voter?.status === 'eligible') {
      demoCode = String(randomInt(100_000, 1_000_000));
      otpChallenges.set(`${election.id}:${voterHash}`, {
        codeHash: demoCodeHash(election.id, voterHash, demoCode),
        expiresAt: Date.now() + otpLifetimeMs,
        attempts: 0,
      });
      if (demoMode) {
        console.info(`[demo-otp] voter=${voterHash.slice(0, 12)} code=${demoCode}`);
      } else {
        await sendVerificationCode(email, demoCode);
      }
    }
    const response: { message: string; demoMode?: true; demoCode?: string } = {
      message: 'If eligible, a demo code will be available shortly.',
    };
    if (demoMode && demoCode) {
      response.demoMode = true;
      response.demoCode = demoCode;
    }
    res.status(202).json(response);
  }
);

app.post(
  '/api/elections/:electionId/verify',
  limitByIp('verify-code', 20, 15 * 60 * 1000),
  (req, res) => {
    const election = getElection(req, res);
    const email = normalizeEmail(req.body?.email);
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    if (!election || !email || (!demoMode && !/^\d{6}$/.test(code))) {
      res.status(401).json({ error: 'Invalid or expired verification code.' });
      return;
    }
    const voterHash = hmac(`email:${email}`);
    if (!allowRequest(`verify-code:voter:${voterHash}`, 5, 15 * 60 * 1000)) {
      res.status(429).json({ error: 'Too many verification attempts. Try again later.' });
      return;
    }
    if (demoMode && election.voters[voterHash]?.status === 'voted') {
      res.status(401).json({ error: 'This voter has already voted.' });
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      res.status(401).json({ error: 'Invalid or expired verification code.' });
      return;
    }
    const challengeKey = `${election.id}:${voterHash}`;
    const challenge = otpChallenges.get(challengeKey);
    if (
      !isVotingOpen(election) ||
      election.voters[voterHash]?.status !== 'eligible' ||
      !challenge ||
      challenge.expiresAt <= Date.now() ||
      challenge.attempts >= 5
    ) {
      otpChallenges.delete(challengeKey);
      res.status(401).json({ error: 'Invalid or expired verification code.' });
      return;
    }

    challenge.attempts += 1;
    const suppliedHash = Buffer.from(demoCodeHash(election.id, voterHash, code), 'hex');
    const expectedHash = Buffer.from(challenge.codeHash, 'hex');
    if (!timingSafeEqual(suppliedHash, expectedHash)) {
      if (challenge.attempts >= 5) otpChallenges.delete(challengeKey);
      res.status(401).json({ error: 'Invalid or expired verification code.' });
      return;
    }

    otpChallenges.delete(challengeKey);
    const token = randomBytes(32).toString('base64url');
    voteSessions.set(createHash('sha256').update(token).digest('hex'), {
      electionId: election.id,
      voterHash,
      expiresAt: Date.now() + voteSessionLifetimeMs,
    });
    res.json({ verificationToken: token, expiresInSeconds: voteSessionLifetimeMs / 1000 });
  }
);

app.post(
  '/api/elections/:electionId/vote',
  limitByIp('vote', 10, 60 * 1000),
  async (req, res) => {
    const election = getElection(req, res);
    const token = typeof req.body?.verificationToken === 'string' ? req.body.verificationToken : '';
    const candidateName = typeof req.body?.candidate === 'string' ? req.body.candidate.trim() : '';
    if (!election || !isVotingOpen(election) || !token || !candidateName) {
      res.status(400).json({ error: 'Election, verification, or candidate is invalid.' });
      return;
    }
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const session = voteSessions.get(tokenHash);
    const voter = session && election.voters[session.voterHash];
    if (
      !session ||
      session.electionId !== election.id ||
      session.expiresAt <= Date.now() ||
      !voter ||
      voter.status !== 'eligible'
    ) {
      voteSessions.delete(tokenHash);
      res.status(401).json({ error: 'Verification is invalid, expired, or already used.' });
      return;
    }
    const candidate = election.candidates.find(
      ({ name }) => name.toLocaleLowerCase('en-US') === candidateName.toLocaleLowerCase('en-US')
    );
    if (!candidate) {
      res.status(400).json({ error: 'Choose a listed candidate.' });
      return;
    }

    voteSessions.delete(tokenHash);
    voter.status = 'voting';
    savePersistentState();
    try {
      const output = await sendTokenCommand([
        'vote',
        '--voter',
        session.voterHash,
        '--candidate',
        candidate.name,
      ]);
      const signature = output.match(/\/tx\/([1-9A-HJ-NP-Za-km-z]+)\?cluster=devnet/)?.[1];
      if (!signature) {
        throw new Error('Token CLI returned no confirmed transaction signature.');
      }
      voter.status = 'voted';
      savePersistentState();
      resultsCache.delete(election.id);
      res.json({
        message: 'Vote confirmed.',
        transactionSignature: signature,
        explorerUrl: `${explorerBaseUrl}/tx/${signature}?cluster=devnet`,
      });
    } catch (error) {
      voter.status = 'eligible';
      savePersistentState();
      console.error('Vote submission failed:', error instanceof Error ? error.message : error);
      res.status(502).json({ error: 'Vote was not confirmed. Request a new verification code and retry.' });
    }
  }
);

app.get('/api/elections/:electionId/results', async (req, res) => {
  const election = getElection(req, res);
  if (!election) return;
  if (election.status !== 'voting' && election.status !== 'closed') {
    res.status(409).json({ error: 'Results are available after voting opens.' });
    return;
  }
  if (election.tallyVisibility === 'after_close' && election.status !== 'closed') {
    res.status(403).json({ error: 'Results are hidden until voting closes.' });
    return;
  }
  if (election.setupStatus !== 'complete') {
    res.status(503).json({ error: 'Election setup is still being completed; results are not available yet.' });
    return;
  }
  const cached = resultsCache.get(election.id);
  if (cached && cached.expiresAt > Date.now()) {
    res.json({ election: publicElection(election), ...cached.payload });
    return;
  }
  if (cached) resultsCache.delete(election.id);
  try {
    if (!fs.existsSync(tokenStatePath)) {
      throw new Error('Token voting state is missing.');
    }
    const tokenState = JSON.parse(fs.readFileSync(tokenStatePath, 'utf8')) as TokenVotingState;
    if (
      !tokenState.setupComplete ||
      !tokenState.mintAuthorityRevoked ||
      tokenState.electionName !== election.name ||
      tokenState.eligibleVoterCount !== (election.setupVoterHashes?.length ?? -1) ||
      JSON.stringify(tokenState.candidates.map(({ name }) => name)) !==
        JSON.stringify((election.setupCandidates ?? []).map(({ name }) => name))
    ) {
      throw new Error('Token voting state does not match the backend election.');
    }
    const connection = await connectToDevnet();
    const mintAddress = new PublicKey(tokenState.mintAddress);
    const mint = await getMint(connection, mintAddress);
    if (mint.mintAuthority !== null || mint.supply !== BigInt(tokenState.eligibleVoterCount)) {
      throw new Error('On-chain supply verification failed.');
    }
    const results = [];
    for (const candidate of tokenState.candidates) {
      const account = await getAccount(connection, new PublicKey(candidate.tokenAccount));
      results.push({
        candidate: candidate.name,
        votes: account.amount.toString(),
        explorerUrl: `${explorerBaseUrl}/address/${candidate.tokenAccount}?cluster=devnet`,
      });
    }
    const payload: Omit<ResultsResponse, 'election'> = {
      eligibleVoterCount: tokenState.eligibleVoterCount,
      totalSupply: mint.supply.toString(),
      mintExplorerUrl: `${explorerBaseUrl}/address/${tokenState.mintAddress}?cluster=devnet`,
      results,
    };
    resultsCache.set(election.id, { expiresAt: Date.now() + resultsCacheTtlMs, payload });
    res.json({ election: publicElection(election), ...payload });
  } catch (error) {
    console.error('Results lookup failed:', error instanceof Error ? error.message : error);
    res.status(502).json({ error: 'Could not verify results from devnet.' });
  }
});

app.use((_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const status =
    typeof error === 'object' && error !== null && 'status' in error && typeof error.status === 'number'
      ? error.status
      : 500;
  res.status(status).json({ error: status === 413 ? 'Request body is too large.' : 'Request could not be processed.' });
});

assertConfiguration();
const displayHost = demoMode ? '127.0.0.1' : 'localhost';
const onListening = () => {
  console.log(`Voting API listening on http://${displayHost}:${port} (devnet only${demoMode ? ', DEMO MODE' : ''}).`);
};
const server = demoMode
  ? app.listen(port, '127.0.0.1', onListening)
  : app.listen(port, onListening);
const lifecycleTimer = setInterval(runLifecycleTick, lifecycleIntervalMs);
lifecycleTimer.unref();
runLifecycleTick();
server.on('error', (error) => {
  console.error('Voting API failed to start:', error.message);
  process.exitCode = 1;
});
