import express, {
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import { getAccount, getMint } from '@solana/spl-token';
import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
  clusterApiUrl,
  sendAndConfirmTransaction,
} from '@solana/web3.js';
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

type ElectionStatus = 'draft' | 'locking' | 'open' | 'closed';
type VoterStatus = 'eligible' | 'voting' | 'voted';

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
  voters: Record<string, VoterRecord>;
  createdAt: string;
  listLockedAt?: string;
  closedAt?: string;
  auditLog?: AuditEntry[];
};

// One public on-chain record (an SPL Memo transaction) of an election milestone.
type AuditEvent = 'election_created' | 'registration_closed' | 'voting_closed';
type AuditEntry = {
  event: AuditEvent;
  at: string;
  status: 'pending' | 'confirmed' | 'failed';
  memo: string;
  signature?: string;
  explorerUrl?: string;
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
  mintAddress: string;
  mintExplorerUrl: string;
  results: Array<{ candidate: string; votes: string; explorerUrl: string }>;
};

type CachedResults = {
  expiresAt: number;
  payload: Omit<ResultsResponse, 'election'>;
};

const app = express();
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);
const rootPath = process.cwd();
const dataPath = path.resolve(
  process.env.BACKEND_STATE_PATH || path.join(rootPath, '.solana', 'backend-state.json')
);
const tokenStatePath = path.join(rootPath, '.solana', 'token-voting-state.json');
const rpcUrl = process.env.SOLANA_RPC_URL || clusterApiUrl('devnet');
const explorerBaseUrl = 'https://explorer.solana.com';
const devnetGenesisHash = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const adminApiToken = process.env.ADMIN_API_TOKEN || '';
const voterHmacSecret = process.env.VOTER_HMAC_SECRET || '';
const demoMode = process.env.DEMO_MODE === 'true';
// Email delivery for one-time codes (used whenever DEMO_MODE is not "true").
const brevoApiKey = process.env.BREVO_API_KEY || '';
const brevoSenderEmail = process.env.BREVO_SENDER_EMAIL || '';
const brevoSenderName = process.env.BREVO_SENDER_NAME || 'Verivote';
const brevoTimeoutMs = 8_000;
const port = Number(process.env.PORT || 3001);
const maxCsvBytes = 1024 * 1024;
const otpLifetimeMs = 5 * 60 * 1000;
const voteSessionLifetimeMs = 10 * 60 * 1000;
const rateBuckets = new Map<string, RateBucket>();
const otpChallenges = new Map<string, OtpChallenge>();
const voteSessions = new Map<string, VoteSession>();
const resultsCache = new Map<string, CachedResults>();
const resultsCacheTtlMs = 5_000;
const tsxCliPath = createRequire(import.meta.url).resolve('tsx/cli');
const tokenScriptPath = path.join(rootPath, 'scripts', 'token-voting.ts');

function assertConfiguration(): void {
  if (!demoMode && (!brevoApiKey || !brevoSenderEmail)) {
    throw new Error(
      'Set BREVO_API_KEY and BREVO_SENDER_EMAIL in .env to email voting codes, or set DEMO_MODE=true for local testing only.'
    );
  }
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

// Sends the one-time code through Brevo's transactional email API. It never logs
// the code or the address, and failures are not shown to the voter, so the API
// response is identical whether or not the email is on the list.
const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// Email-client-safe layout: tables and inline styles only.
function codeEmailHtml(code: string, electionName: string, minutes: number): string {
  const name = escapeHtml(electionName);
  const digits = code.split('').map((d) => `<td style="width:44px;height:56px;background:#f3f5fb;border:1px solid #dfe4f0;border-radius:10px;font-family:'Courier New',monospace;font-size:28px;font-weight:700;color:#0b1626;text-align:center">${d}</td><td style="width:6px"></td>`).join('');
  return `<!doctype html><html><body style="margin:0;padding:0;background:#eef1f7">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${code} is your code to vote in ${name}. It expires in ${minutes} minutes.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1f7;padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:18px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;color:#0b1626">
<tr><td style="background:#0b1626;padding:22px 28px">
  <span style="font-size:20px;font-weight:700;color:#ffffff">Veri<span style="color:#7b96ff">vote</span></span>
  <span style="display:block;font-size:12px;color:#97a3b6;margin-top:2px">Transparent Voting on Solana</span>
</td></tr>
<tr><td style="padding:30px 28px 8px">
  <p style="margin:0;font-size:12px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:#2f5bff">Your voting code</p>
  <h1 style="margin:8px 0 0;font-size:22px;line-height:1.3">${name}</h1>
  <p style="margin:12px 0 0;font-size:15px;line-height:1.6;color:#4a5568">You asked to vote in this election. Enter this code on the Verivote voting page to confirm it’s you.</p>
</td></tr>
<tr><td align="center" style="padding:22px 28px">
  <table role="presentation" cellpadding="0" cellspacing="0"><tr>${digits}</tr></table>
  <p style="margin:14px 0 0;font-size:13px;color:#6b7686">Expires in <strong style="color:#0b1626">${minutes} minutes</strong> · works once</p>
</td></tr>
<tr><td style="padding:0 28px 26px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f8fb;border-radius:12px"><tr><td style="padding:16px 18px;font-size:14px;line-height:1.6;color:#4a5568">
    <strong style="color:#0b1626">What happens next</strong><br>
    After you enter the code you choose a candidate. Your vote moves one token on Solana, and anyone can check the public count.
  </td></tr></table>
  <p style="margin:18px 0 0;font-size:13px;line-height:1.6;color:#6b7686">Never share this code. Verivote will never ask you for it by phone, chat or email. If you didn’t request it, you can ignore this message and nobody can vote for you without it.</p>
</td></tr>
<tr><td style="border-top:1px solid #eef1f7;padding:16px 28px;font-size:12px;line-height:1.5;color:#97a3b6">
  Sent by Verivote because this address is on the voter list for ${name}. Devnet prototype · Built by Team NERDS
</td></tr>
</table></td></tr></table></body></html>`;
}

async function sendCodeEmail(toEmail: string, code: string, electionName: string): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), brevoTimeoutMs);
  const minutes = otpLifetimeMs / 60_000;
  try {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': brevoApiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: { name: brevoSenderName, email: brevoSenderEmail },
        to: [{ email: toEmail }],
        subject: `${code} is your Verivote code for ${electionName}`,
        textContent: [
          `Your Verivote voting code for ${electionName}: ${code}`,
          '',
          'Enter this code on the Verivote voting page to confirm it’s you.',
          `It expires in ${minutes} minutes and works once.`,
          '',
          'Never share this code. Verivote will never ask you for it by phone, chat or email.',
          'If you didn’t request it, ignore this message. Nobody can vote for you without it.',
          '',
          'Verivote · Transparent Voting on Solana · Devnet prototype · Built by Team NERDS',
        ].join('\n'),
        htmlContent: codeEmailHtml(code, electionName, minutes),
      }),
      signal: controller.signal,
    });
    if (!response.ok) console.error(`Code email delivery failed (HTTP ${response.status}).`);
  } catch {
    console.error('Code email delivery failed or timed out.');
  } finally {
    clearTimeout(timer);
  }
}

function demoCodeHash(electionId: string, voterHash: string, code: string): string {
  return hmac(`otp:${electionId}:${voterHash}:${code}`);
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

async function connectToDevnet(): Promise<Connection> {
  const connection = new Connection(rpcUrl, 'confirmed');
  if ((await connection.getGenesisHash()) !== devnetGenesisHash) {
    throw new Error('Configured RPC endpoint is not Solana devnet.');
  }
  return connection;
}

// ---------------------------------------------------------------------------
// On-chain audit log (SPL Memo program).
// Each election milestone is written to Solana devnet as a small public text
// record signed by the relayer, so anyone can see when an election was created,
// when its voter list was locked and when voting closed. Writing happens in the
// background: if it fails (for example, the relayer is out of devnet SOL), the
// election itself still works and the entry is marked "failed".
// ---------------------------------------------------------------------------
const memoProgramId = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
let cachedRelayer: Keypair | null = null;

function loadRelayer(): Keypair {
  if (cachedRelayer) return cachedRelayer;
  const encoded = process.env.RELAYER_SECRET_KEY || '';
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length !== 64 || bytes.toString('base64') !== encoded) {
    throw new Error('RELAYER_SECRET_KEY must be the base64-encoded 64-byte relayer key.');
  }
  cachedRelayer = Keypair.fromSecretKey(bytes);
  return cachedRelayer;
}

function readMintAddress(): string | undefined {
  try {
    return (JSON.parse(fs.readFileSync(tokenStatePath, 'utf8')) as TokenVotingState).mintAddress;
  } catch {
    return undefined;
  }
}

function recordAuditMemo(election: Election, event: AuditEvent, details: Record<string, unknown>): void {
  const memo = `verivote:${JSON.stringify({ v: 1, event, election: election.id, ...details })}`;
  const entry: AuditEntry = { event, at: new Date().toISOString(), status: 'pending', memo };
  election.auditLog = [...(election.auditLog || []), entry];
  savePersistentState();

  void (async () => {
    try {
      const relayer = loadRelayer();
      const connection = await connectToDevnet();
      const transaction = new Transaction().add(
        new TransactionInstruction({
          programId: memoProgramId,
          keys: [{ pubkey: relayer.publicKey, isSigner: true, isWritable: false }],
          data: Buffer.from(memo, 'utf8'),
        })
      );
      const signature = await sendAndConfirmTransaction(connection, transaction, [relayer], {
        commitment: 'confirmed',
      });
      entry.status = 'confirmed';
      entry.signature = signature;
      entry.explorerUrl = `${explorerBaseUrl}/tx/${signature}?cluster=devnet`;
    } catch (error) {
      entry.status = 'failed';
      console.error(`Audit memo ${event} failed:`, error instanceof Error ? error.message : error);
    }
    savePersistentState();
  })();
}

function publicElection(election: Election) {
  return {
    id: election.id,
    name: election.name,
    candidates: election.candidates.map(({ name }) => name),
    status: election.status,
    eligibleVoterCount: election.status === 'draft' ? 0 : Object.keys(election.voters).length,
    listLockedAt: election.listLockedAt,
    closedAt: election.closedAt,
    auditLog: (election.auditLog || []).map((entry) => ({ ...entry })),
  };
}

const allowedOrigins = (process.env.FRONTEND_ORIGIN || '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
if (process.env.NODE_ENV !== 'production') allowedOrigins.push('http://localhost:3000', 'http://127.0.0.1:3000');

app.use((req, res, next) => {
  const origin = req.get('origin');
  if (origin && allowedOrigins.includes(origin)) {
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

    state.election = {
      id: randomUUID(),
      name,
      candidates: candidates.map((candidateName) => ({ name: candidateName })),
      status: 'draft',
      voters: {},
      createdAt: new Date().toISOString(),
    };
    savePersistentState();
    recordAuditMemo(state.election, 'election_created', {
      name: name.slice(0, 64),
      candidates: candidates.length,
      candidatesSha256: createHash('sha256').update(JSON.stringify(candidates)).digest('hex'),
      createdAt: state.election.createdAt,
    });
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
    if (election.status !== 'draft') {
      res.status(409).json({ error: 'The voter list is locked.' });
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

app.post(
  '/api/elections/:electionId/lock',
  limitByIp('lock-voters', 5, 15 * 60 * 1000),
  requireAdmin,
  async (req, res) => {
    const election = getElection(req, res);
    if (!election) return;
    if (election.status !== 'draft' || Object.keys(election.voters).length === 0) {
      res.status(409).json({ error: 'Upload a voter list before locking it; the list can only be locked once.' });
      return;
    }

    election.status = 'locking';
    savePersistentState();
    try {
      await sendTokenCommand([
        'setup',
        '--name',
        election.name,
        '--candidates',
        election.candidates.map(({ name }) => name).join(','),
        '--voters',
        Object.keys(election.voters).join(','),
      ]);
      election.status = 'open';
      election.listLockedAt = new Date().toISOString();
      savePersistentState();
      recordAuditMemo(election, 'registration_closed', {
        eligibleVoters: Object.keys(election.voters).length,
        mint: readMintAddress(),
        lockedAt: election.listLockedAt,
      });
      res.json(publicElection(election));
    } catch (error) {
      election.status = 'draft';
      savePersistentState();
      console.error('Election list lock failed:', error instanceof Error ? error.message : error);
      res.status(502).json({ error: 'Could not lock the voter list on devnet. Check the backend log and retry.' });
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

app.post(
  '/api/elections/:electionId/close',
  limitByIp('close-election', 5, 15 * 60 * 1000),
  requireAdmin,
  (req, res) => {
    const election = getElection(req, res);
    if (!election) return;
    if (election.status !== 'open') {
      res.status(409).json({ error: 'Only an open election can be closed.' });
      return;
    }
    election.status = 'closed';
    election.closedAt = new Date().toISOString();
    savePersistentState();
    recordAuditMemo(election, 'voting_closed', { closedAt: election.closedAt });
    resultsCache.delete(election.id);
    res.json(publicElection(election));
  }
);

app.post(
  '/api/elections/:electionId/verification-codes',
  limitByIp('request-code', 10, 15 * 60 * 1000),
  (req, res) => {
    const election = getElection(req, res);
    const email = normalizeEmail(req.body?.email);
    if (!election || !email) {
      if (!res.headersSent) res.status(202).json({ message: 'If eligible, a demo code will be available shortly.' });
      return;
    }
    const voterHash = hmac(`email:${email}`);
    if (!allowRequest(`request-code:voter:${voterHash}`, 3, 15 * 60 * 1000)) {
      res.status(429).json({ error: 'Too many code requests. Try again later.' });
      return;
    }
    let demoCode: string | undefined;
    if (election.status === 'open' && election.voters[voterHash]?.status === 'eligible') {
      demoCode = String(randomInt(100_000, 1_000_000));
      otpChallenges.set(`${election.id}:${voterHash}`, {
        codeHash: demoCodeHash(election.id, voterHash, demoCode),
        expiresAt: Date.now() + otpLifetimeMs,
        attempts: 0,
      });
      if (demoMode) {
        console.info(`[demo-otp] voter=${voterHash.slice(0, 12)} code=${demoCode}`);
      } else {
        // Not awaited, so the response time doesn't reveal whether the email is on the list.
        void sendCodeEmail(email, demoCode, election.name);
      }
    }
    const response: { message: string; demoMode?: true; demoCode?: string } = {
      message: demoMode
        ? 'If eligible, a demo code will be available shortly.'
        : 'If this email is on the voter list, a code has been emailed.',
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
      election.status !== 'open' ||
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
    if (!election || election.status !== 'open' || !token || !candidateName) {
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
  if (election.status !== 'open' && election.status !== 'closed') {
    res.status(409).json({ error: 'Results are available after the voter list is locked.' });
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
      tokenState.eligibleVoterCount !== Object.keys(election.voters).length ||
      JSON.stringify(tokenState.candidates.map(({ name }) => name)) !==
        JSON.stringify(election.candidates.map(({ name }) => name))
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
      mintAddress: tokenState.mintAddress,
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
const server = demoMode && process.env.NODE_ENV !== 'production'
  ? app.listen(port, '127.0.0.1', onListening)
  : app.listen(port, '0.0.0.0', onListening);
server.on('error', (error) => {
  console.error('Voting API failed to start:', error.message);
  process.exitCode = 1;
});
