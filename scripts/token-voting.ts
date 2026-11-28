import {
  AuthorityType,
  createMint,
  getAccount,
  getAssociatedTokenAddress,
  getMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  setAuthority,
  transfer,
} from '@solana/spl-token';
import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  clusterApiUrl,
  sendAndConfirmTransaction,
} from '@solana/web3.js';
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import 'dotenv/config';
import { createPublicMemoInstruction, hashFinalTally } from './public-log.js';

type Candidate = {
  name: string;
  tokenAccount: string;
};

type VotingState = {
  electionName: string;
  mintAddress: string;
  eligibleVoterCount: number;
  voterCommitments: string[];
  candidates: Candidate[];
  mintAuthorityRevoked: boolean;
  setupComplete: boolean;
};

const STATE_PATH = path.resolve(
  process.env.TOKEN_VOTING_STATE_PATH ||
    path.join(process.cwd(), '.solana', 'token-voting-state.json')
);
const RPC_URL = process.env.SOLANA_RPC_URL || clusterApiUrl('devnet');
const EXPLORER = 'https://explorer.solana.com';
const DEVNET_GENESIS_HASH = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';

function getSecrets(): { relayer: Keypair; hmacSecret: string } {
  if (process.env.SOLANA_CLUSTER && process.env.SOLANA_CLUSTER !== 'devnet') {
    throw new Error('Token voting scripts are restricted to SOLANA_CLUSTER=devnet.');
  }

  const encodedKey = process.env.RELAYER_SECRET_KEY;
  if (!encodedKey) {
    throw new Error('Set RELAYER_SECRET_KEY in your local .env before running write commands.');
  }
  const keyBytes = Buffer.from(encodedKey, 'base64');
  if (keyBytes.length !== 64 || keyBytes.toString('base64') !== encodedKey) {
    throw new Error('RELAYER_SECRET_KEY must be the base64-encoded 64-byte key from setup:devnet.');
  }

  const hmacSecret = process.env.VOTER_HMAC_SECRET;
  if (!hmacSecret || Buffer.byteLength(hmacSecret) < 32) {
    throw new Error('Set VOTER_HMAC_SECRET to a random secret of at least 32 bytes in your local .env.');
  }

  return {
    relayer: Keypair.fromSecretKey(keyBytes),
    hmacSecret,
  };
}

async function connectToDevnet(): Promise<Connection> {
  const connection = new Connection(RPC_URL, 'confirmed');
  const genesisHash = await connection.getGenesisHash();
  if (genesisHash !== DEVNET_GENESIS_HASH) {
    throw new Error('Configured RPC endpoint is not Solana devnet; refusing to send transactions.');
  }
  return connection;
}

function deriveOwner(secret: string, mint: string, kind: 'voter' | 'candidate', value: string): Keypair {
  const seed = createHmac('sha256', secret)
    .update(`${mint}:${kind}:${value}`)
    .digest();
  return Keypair.fromSeed(seed);
}

function commitment(secret: string, mint: string, voterId: string): string {
  return createHmac('sha256', secret)
    .update(`${mint}:voter-id:${voterId}`)
    .digest('hex');
}

function parseCsv(value: string | undefined, label: string): string[] {
  if (!value) {
    throw new Error(`Missing --${label}.`);
  }
  const entries = value.split(',').map((item) => item.trim());
  if (entries.some((item) => !item)) {
    throw new Error(`--${label} must be a comma-separated list without empty entries.`);
  }
  const normalized = entries.map((item) => item.toLocaleLowerCase('en-US'));
  if (new Set(normalized).size !== normalized.length) {
    throw new Error(`--${label} cannot contain duplicates.`);
  }
  return entries;
}

function parseOptions(args: string[]): Record<string, string> {
  const options: Record<string, string> = {};
  for (let index = 0; index < args.length; index += 1) {
    const key = args[index];
    if (!key.startsWith('--') || index + 1 >= args.length || args[index + 1].startsWith('--')) {
      throw new Error(`Expected a value after ${key}.`);
    }
    options[key.slice(2)] = args[index + 1];
    index += 1;
  }
  return options;
}

function saveState(state: VotingState): void {
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  fs.writeFileSync(STATE_PATH, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
}

function loadState(): VotingState {
  if (!fs.existsSync(STATE_PATH)) {
    throw new Error('No token election found. Run the setup command first.');
  }

  const state = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8')) as VotingState;
  if (
    typeof state.electionName !== 'string' ||
    typeof state.mintAddress !== 'string' ||
    !Number.isInteger(state.eligibleVoterCount) ||
    !Array.isArray(state.voterCommitments) ||
    !Array.isArray(state.candidates) ||
    typeof state.mintAuthorityRevoked !== 'boolean' ||
    typeof state.setupComplete !== 'boolean'
  ) {
    throw new Error('Token election state file is invalid. Do not edit it manually.');
  }
  return state;
}

function explorerAddress(address: string): string {
  return `${EXPLORER}/address/${address}?cluster=devnet`;
}

function validateFakeVoterIds(ids: string[]): void {
  if (ids.some((id) => id.length > 128 || id.includes('@'))) {
    throw new Error('Use short fake voter IDs only; do not enter real emails or personal data.');
  }
}

function printSetupReady(state: VotingState, supply: bigint): void {
  console.log(`Election "${state.electionName}" is ready on devnet.`);
  console.log(`Eligible voters: ${state.eligibleVoterCount}; total supply: ${supply.toString()}`);
  console.log(`Mint: ${explorerAddress(state.mintAddress)}`);
  console.log('Mint authority revoked; candidate accounts:');
  for (const candidate of state.candidates) {
    console.log(`  ${candidate.name}: ${explorerAddress(candidate.tokenAccount)}`);
  }
}

async function setup(options: Record<string, string>): Promise<void> {
  const electionName = options.name?.trim();
  if (!electionName) {
    throw new Error('Missing --name.');
  }
  const candidateNames = parseCsv(options.candidates, 'candidates');
  if (candidateNames.length < 2) {
    throw new Error('An election needs at least two candidates.');
  }
  const voterIds = parseCsv(options.voters, 'voters');
  validateFakeVoterIds(voterIds);

  const { relayer, hmacSecret } = getSecrets();
  const connection = await connectToDevnet();
  const priorState = fs.existsSync(STATE_PATH) ? loadState() : undefined;
  let state: VotingState;

  if (priorState) {
    const expectedCommitments = voterIds
      .map((id) => commitment(hmacSecret, priorState.mintAddress, id.toLocaleLowerCase('en-US')))
      .sort();
    const savedCommitments = [...priorState.voterCommitments].sort();
    if (
      priorState.electionName !== electionName ||
      JSON.stringify(priorState.candidates.map(({ name }) => name)) !== JSON.stringify(candidateNames) ||
      JSON.stringify(savedCommitments) !== JSON.stringify(expectedCommitments)
    ) {
      throw new Error('An incomplete setup exists; resume it with the same name, candidates, and fake voter IDs.');
    }
    state = priorState;
    if (priorState.setupComplete) {
      if (!priorState.mintAuthorityRevoked) {
        throw new Error('Saved completed setup has inconsistent mint-authority state.');
      }
      const completedMint = await getMint(connection, new PublicKey(state.mintAddress));
      if (
        completedMint.mintAuthority !== null ||
        completedMint.supply !== BigInt(state.eligibleVoterCount)
      ) {
        throw new Error('Saved completed setup does not match the on-chain mint.');
      }
      for (const candidate of state.candidates) {
        if (!candidate.tokenAccount) throw new Error('Saved completed setup is missing a candidate token account.');
        await getAccount(connection, new PublicKey(candidate.tokenAccount));
      }
      printSetupReady(state, completedMint.supply);
      return;
    }
  } else {
    const mint = await createMint(connection, relayer, relayer.publicKey, null, 0);
    state = {
      electionName,
      mintAddress: mint.toBase58(),
      eligibleVoterCount: voterIds.length,
      voterCommitments: voterIds
        .map((id) => commitment(hmacSecret, mint.toBase58(), id.toLocaleLowerCase('en-US')))
        .sort(),
      candidates: candidateNames.map((name) => ({ name, tokenAccount: '' })),
      mintAuthorityRevoked: false,
      setupComplete: false,
    };
    saveState(state);
    console.log(`Created 0-decimal mint: ${explorerAddress(state.mintAddress)}`);
  }

  const mint = new PublicKey(state.mintAddress);
  const savedMint = await getMint(connection, mint);
  if (!savedMint.mintAuthority?.equals(relayer.publicKey)) {
    if (savedMint.mintAuthority === null && savedMint.supply === BigInt(state.eligibleVoterCount)) {
      for (const candidate of state.candidates) {
        if (!candidate.tokenAccount) {
          throw new Error('Mint authority is revoked but a candidate account is missing; setup cannot be recovered safely.');
        }
        await getAccount(connection, new PublicKey(candidate.tokenAccount));
      }
      for (const voterId of voterIds) {
        const owner = deriveOwner(
          hmacSecret,
          state.mintAddress,
          'voter',
          voterId.toLocaleLowerCase('en-US')
        );
        const address = await getAssociatedTokenAddress(mint, owner.publicKey);
        const account = await getAccount(connection, address);
        if (account.amount !== 1n) {
          throw new Error('Mint authority is revoked but a voter account is not funded exactly once; setup cannot be recovered safely.');
        }
      }
      state.mintAuthorityRevoked = true;
      state.setupComplete = true;
      saveState(state);
      printSetupReady(state, savedMint.supply);
      return;
    }
    throw new Error('Relayer is not the mint authority; cannot safely finish setup.');
  }

  for (const candidate of state.candidates) {
    const owner = deriveOwner(
      hmacSecret,
      state.mintAddress,
      'candidate',
      candidate.name.toLocaleLowerCase('en-US')
    );
    const account = await getOrCreateAssociatedTokenAccount(
      connection,
      relayer,
      mint,
      owner.publicKey
    );
    candidate.tokenAccount = account.address.toBase58();
    saveState(state);
  }

  for (const voterId of voterIds) {
    const normalizedId = voterId.toLocaleLowerCase('en-US');
    const owner = deriveOwner(hmacSecret, state.mintAddress, 'voter', normalizedId);
    const address = await getAssociatedTokenAddress(mint, owner.publicKey);
    const account = await getOrCreateAssociatedTokenAccount(connection, relayer, mint, owner.publicKey);
    if (!account.address.equals(address)) {
      throw new Error('Unexpected voter token account address.');
    }
    const currentAccount = await getAccount(connection, account.address);
    if (currentAccount.amount === 0n) {
      await mintTo(connection, relayer, mint, account.address, relayer, 1n);
    } else if (currentAccount.amount !== 1n) {
      throw new Error('A voter token account has an unexpected balance; refusing to alter the supply.');
    }
  }

  const updatedMint = await getMint(connection, mint);
  if (updatedMint.supply !== BigInt(state.eligibleVoterCount)) {
    throw new Error(
      `Supply check failed: expected ${state.eligibleVoterCount}, found ${updatedMint.supply.toString()}.`
    );
  }

  await setAuthority(
    connection,
    relayer,
    mint,
    relayer,
    AuthorityType.MintTokens,
    null
  );
  state.mintAuthorityRevoked = true;
  state.setupComplete = true;
  saveState(state);

  printSetupReady(state, updatedMint.supply);
}

async function castVote(options: Record<string, string>): Promise<void> {
  const voterId = options.voter?.trim();
  const candidateName = options.candidate?.trim();
  if (!voterId || !candidateName) {
    throw new Error('Provide --voter <fake-id> and --candidate <name>.');
  }
  validateFakeVoterIds([voterId]);

  const state = loadState();
  if (!state.setupComplete || !state.mintAuthorityRevoked) {
    throw new Error('Election setup is incomplete; voting is not available.');
  }
  const { relayer, hmacSecret } = getSecrets();
  const candidate = state.candidates.find(
    ({ name }) => name.toLocaleLowerCase('en-US') === candidateName.toLocaleLowerCase('en-US')
  );
  if (!candidate) {
    throw new Error('Unknown candidate. Run tally to list the candidate names.');
  }

  const connection = await connectToDevnet();
  const mint = new PublicKey(state.mintAddress);
  const voterKeypair = deriveOwner(
    hmacSecret,
    state.mintAddress,
    'voter',
    voterId.toLocaleLowerCase('en-US')
  );
  const source = await getAssociatedTokenAddress(mint, voterKeypair.publicKey);
  const sourceInfo = await getAccount(connection, source);
  if (sourceInfo.amount === 0n) {
    throw new Error('This voter has no remaining token; the vote was already cast or this ID is ineligible.');
  }
  if (sourceInfo.amount !== 1n) {
    throw new Error('Voter token balance is not exactly one; refusing to cast an ambiguous vote.');
  }

  const signature = await transfer(
    connection,
    relayer,
    source,
    new PublicKey(candidate.tokenAccount),
    voterKeypair,
    1n
  );
  console.log('Vote confirmed.');
  console.log(`Transaction: ${EXPLORER}/tx/${signature}?cluster=devnet`);
}

async function showTally(): Promise<void> {
  const state = loadState();
  if (!state.setupComplete) {
    throw new Error('Election setup is incomplete; tally is not available.');
  }
  const connection = await connectToDevnet();
  const mint = await getMint(connection, new PublicKey(state.mintAddress));
  if (mint.supply !== BigInt(state.eligibleVoterCount) || mint.mintAuthority !== null) {
    throw new Error('On-chain supply or mint-authority check does not match the saved election state.');
  }

  let totalVotes = 0n;
  console.log(`Election: ${state.electionName}`);
  console.log(`Eligible voters: ${state.eligibleVoterCount}`);
  console.log(`Mint (supply ${mint.supply.toString()}, authority revoked): ${explorerAddress(state.mintAddress)}`);
  for (const candidate of state.candidates) {
    const account = await getAccount(connection, new PublicKey(candidate.tokenAccount));
    totalVotes += account.amount;
    console.log(`${candidate.name}: ${account.amount.toString()} — ${explorerAddress(candidate.tokenAccount)}`);
  }
  console.log(`Votes recorded: ${totalVotes.toString()}`);
}

async function submitPublicMemo(options: Record<string, string>): Promise<void> {
  const encodedInput = options.payload;
  if (!encodedInput || !/^[A-Za-z0-9_-]+$/.test(encodedInput)) {
    throw new Error('Provide --payload as base64url-encoded JSON.');
  }
  const decoded = Buffer.from(encodedInput, 'base64url');
  if (decoded.toString('base64url') !== encodedInput) {
    throw new Error('Memo payload encoding is invalid.');
  }
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(decoded.toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new Error('Memo payload must be valid JSON.');
  }
  if (
    typeof payload.eventId !== 'string' ||
    !['election_created', 'registration_closed', 'extension', 'voting_closed'].includes(
      String(payload.eventType)
    )
  ) {
    throw new Error('Memo payload has an invalid public event identity.');
  }
  if (JSON.stringify(payload).includes('@')) {
    throw new Error('Public memo payloads must not contain email addresses or raw voter data.');
  }

  if (payload.eventType === 'voting_closed') {
    const state = loadState();
    if (!state.setupComplete || !state.mintAuthorityRevoked) {
      throw new Error('Completed token setup is required to log final results.');
    }
    const { relayer } = getSecrets();
    const connection = await connectToDevnet();
    const mint = await getMint(connection, new PublicKey(state.mintAddress));
    if (mint.mintAuthority !== null || mint.supply !== BigInt(state.eligibleVoterCount)) {
      throw new Error('On-chain supply or mint-authority check failed for the final tally.');
    }
    const tally = [];
    for (const candidate of state.candidates) {
      const account = await getAccount(connection, new PublicKey(candidate.tokenAccount));
      tally.push({ tokenAccount: candidate.tokenAccount, votes: account.amount.toString() });
    }
    payload = {
      ...payload,
      tallyHash: hashFinalTally(tally),
    };
    const { instruction, encoded } = createPublicMemoInstruction(payload);
    const transaction = new Transaction().add(instruction);
    const signature = await sendAndConfirmTransaction(connection, transaction, [relayer], {
      commitment: 'confirmed',
    });
    console.log(`Memo payload: ${encoded}`);
    console.log(`Memo transaction: ${EXPLORER}/tx/${signature}?cluster=devnet`);
    return;
  }

  const { instruction, encoded } = createPublicMemoInstruction(payload);
  const { relayer } = getSecrets();
  const connection = await connectToDevnet();
  const transaction = new Transaction().add(instruction);
  const signature = await sendAndConfirmTransaction(connection, transaction, [relayer], {
    commitment: 'confirmed',
  });
  console.log(`Memo payload: ${encoded}`);
  console.log(`Memo transaction: ${EXPLORER}/tx/${signature}?cluster=devnet`);
}

function printHelp(): void {
  console.log(`Token voting scripts (devnet only)

  npm run token:voting -- setup --name "Demo Election" --candidates "Alice,Bob" --voters "fake-1,fake-2,fake-3"
  npm run token:voting -- vote --voter fake-1 --candidate Alice
  npm run token:voting -- tally
  npm run token:voting -- memo --payload <base64url-json>

Use fake voter IDs only. RELAYER_SECRET_KEY and VOTER_HMAC_SECRET must be set in the local .env.
State is stored in the gitignored .solana/token-voting-state.json file.`);
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === 'help' || command === '--help') {
    printHelp();
    return;
  }
  const options = parseOptions(args);
  if (command === 'setup') {
    await setup(options);
  } else if (command === 'vote') {
    await castVote(options);
  } else if (command === 'tally') {
    await showTally();
  } else if (command === 'memo') {
    await submitPublicMemo(options);
  } else {
    throw new Error(`Unknown command "${command}". Run with help for usage.`);
  }
}

main().catch((error: unknown) => {
  console.error('Token voting failed:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
