import {
  ACCOUNT_SIZE,
  TOKEN_PROGRAM_ID,
  getAccount,
  getMint,
  unpackAccount,
} from '@solana/spl-token';
import {
  Connection,
  PublicKey,
  clusterApiUrl,
} from '@solana/web3.js';
import {
  hashFinalTally,
  memoProgramId,
} from './public-log.js';

const DEVNET_GENESIS_HASH = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const DEFAULT_API_URL = 'http://localhost:3001';

type PublicLogEvent = {
  type: string;
  signature: string;
  memo: Record<string, unknown>;
};

type PublicLog = {
  electionId: string;
  events: PublicLogEvent[];
  pendingEventCount: number;
};

type Identifier = { kind: 'electionId' | 'mint'; value: string };

type MintInfo = {
  supply: bigint;
  decimals: number;
  mintAuthority: string | null;
};

type TokenBalance = {
  address: string;
  mint: string;
  amount: bigint;
};

type ChainReader = {
  getGenesisHash(): Promise<string>;
  getMemoPayload(signature: string): Promise<Record<string, unknown> | null>;
  getMint(mintAddress: string): Promise<MintInfo>;
  getTokenAccount(address: string): Promise<TokenBalance>;
  getTokenAccountsByMint(mintAddress: string): Promise<TokenBalance[]>;
};

type Check = { passed: boolean; label: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize);
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, normalize(value[key])])
    );
  }
  return value;
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(normalize(left)) === JSON.stringify(normalize(right));
}

function parsePublicLog(value: unknown): PublicLog {
  if (
    !isRecord(value) ||
    typeof value.electionId !== 'string' ||
    !Array.isArray(value.events) ||
    !Number.isInteger(value.pendingEventCount) ||
    (value.pendingEventCount as number) < 0
  ) {
    throw new Error('Public log response has an invalid shape.');
  }

  const events = value.events.map((event) => {
    if (
      !isRecord(event) ||
      typeof event.type !== 'string' ||
      typeof event.signature !== 'string' ||
      !isRecord(event.memo)
    ) {
      throw new Error('Public log contains an invalid event.');
    }
    return {
      type: event.type,
      signature: event.signature,
      memo: event.memo,
    };
  });

  return {
    electionId: value.electionId,
    events,
    pendingEventCount: value.pendingEventCount as number,
  };
}

function classifyIdentifier(value: string): Identifier {
  try {
    const key = new PublicKey(value);
    if (key.toBase58() === value) return { kind: 'mint', value };
  } catch {
    // Election IDs are not public keys.
  }
  if (!value.trim()) throw new Error('Provide an election ID or mint address.');
  return { kind: 'electionId', value };
}

async function fetchPublicLog(
  identifier: Identifier,
  apiUrl: string
): Promise<PublicLog> {
  const route =
    identifier.kind === 'mint'
      ? '/api/elections/current/log'
      : `/api/elections/${encodeURIComponent(identifier.value)}/log`;
  const url = `${apiUrl.replace(/\/+$/, '')}${route}`;
  let response: Response;
  try {
    response = await fetch(url);
  } catch {
    throw new Error(`Could not reach the public log at ${url}. Is the backend running?`);
  }
  if (!response.ok) {
    throw new Error(
      `Could not retrieve the public log (HTTP ${response.status}) from ${url}.`
    );
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error('The public log endpoint returned invalid JSON.');
  }
  const log = parsePublicLog(body);
  if (
    identifier.kind === 'electionId' &&
    log.electionId !== identifier.value
  ) {
    throw new Error('The public log belongs to a different election ID.');
  }
  return log;
}

function decodeBase58(value: string): Buffer {
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let decoded = 0n;
  for (const character of value) {
    const digit = alphabet.indexOf(character);
    if (digit < 0) throw new Error('Memo instruction has invalid base58 data.');
    decoded = decoded * 58n + BigInt(digit);
  }
  const bytes: number[] = [];
  while (decoded > 0n) {
    bytes.unshift(Number(decoded & 0xffn));
    decoded >>= 8n;
  }
  const leadingZeroes = value.match(/^1*/)?.[0].length ?? 0;
  return Buffer.from([...Array(leadingZeroes).fill(0), ...bytes]);
}

function createRpcReader(connection: Connection): ChainReader {
  return {
    getGenesisHash: () => connection.getGenesisHash(),
    async getMemoPayload(signature) {
      const transaction = await connection.getParsedTransaction(signature, {
        commitment: 'confirmed',
        maxSupportedTransactionVersion: 0,
      });
      if (
        !transaction ||
        !transaction.meta ||
        transaction.meta.err !== null ||
        !transaction.transaction.signatures.includes(signature)
      ) {
        return null;
      }

      for (const instruction of transaction.transaction.message.instructions) {
        if (!instruction.programId.equals(memoProgramId)) continue;
        try {
          if ('data' in instruction && typeof instruction.data === 'string') {
            const payload: unknown = JSON.parse(
              decodeBase58(instruction.data).toString('utf8')
            );
            return isRecord(payload) ? payload : null;
          }
          if ('parsed' in instruction && typeof instruction.parsed === 'string') {
            const payload: unknown = JSON.parse(instruction.parsed);
            return isRecord(payload) ? payload : null;
          }
        } catch {
          return null;
        }
      }
      return null;
    },
    async getMint(mintAddress) {
      const mint = await getMint(
        connection,
        new PublicKey(mintAddress),
        'confirmed',
        TOKEN_PROGRAM_ID
      );
      return {
        supply: mint.supply,
        decimals: mint.decimals,
        mintAuthority: mint.mintAuthority?.toBase58() ?? null,
      };
    },
    async getTokenAccount(address) {
      const account = await getAccount(
        connection,
        new PublicKey(address),
        'confirmed',
        TOKEN_PROGRAM_ID
      );
      return {
        address,
        mint: account.mint.toBase58(),
        amount: account.amount,
      };
    },
    async getTokenAccountsByMint(mintAddress) {
      const mint = new PublicKey(mintAddress);
      const accounts = await connection.getProgramAccounts(TOKEN_PROGRAM_ID, {
        commitment: 'confirmed',
        filters: [
          { dataSize: ACCOUNT_SIZE },
          { memcmp: { offset: 0, bytes: mint.toBase58() } },
        ],
      });
      return accounts.map(({ pubkey, account }) => {
        const decoded = unpackAccount(pubkey, account, TOKEN_PROGRAM_ID);
        return {
          address: pubkey.toBase58(),
          mint: decoded.mint.toBase58(),
          amount: decoded.amount,
        };
      });
    },
  };
}

function addCheck(checks: Check[], passed: boolean, label: string): void {
  checks.push({ passed, label });
}

function registrationDetails(events: PublicLogEvent[]): {
  mintAddress: string;
  eligibleVoterCount: number;
  candidateTokenAccounts: string[];
  valid: boolean;
} | null {
  const registrations = events.filter(
    (event) =>
      event.type === 'registration_closed' &&
      event.memo.eventType === 'registration_closed'
  );
  if (registrations.length === 0) return null;

  const first = registrations[0].memo;
  const mintAddress = first.mintAddress;
  const eligibleVoterCount = first.eligibleVoterCount;
  const accountParts = first.accountParts;
  const valid =
    typeof mintAddress === 'string' &&
    Number.isInteger(eligibleVoterCount) &&
    (eligibleVoterCount as number) > 0 &&
    Number.isInteger(accountParts) &&
    (accountParts as number) > 0;
  if (!valid) {
    return {
      mintAddress: typeof mintAddress === 'string' ? mintAddress : '',
      eligibleVoterCount:
        typeof eligibleVoterCount === 'number' ? eligibleVoterCount : -1,
      candidateTokenAccounts: [],
      valid: false,
    };
  }

  const expectedParts = accountParts as number;
  const partNumbers = new Set<number>();
  const accounts: string[] = [];
  let consistent = registrations.length === expectedParts;
  for (const event of registrations) {
    const memo = event.memo;
    if (
      memo.mintAddress !== mintAddress ||
      memo.eligibleVoterCount !== eligibleVoterCount ||
      memo.accountParts !== expectedParts ||
      !Number.isInteger(memo.accountPart) ||
      !Array.isArray(memo.candidateTokenAccounts) ||
      memo.candidateTokenAccounts.some((account) => typeof account !== 'string')
    ) {
      consistent = false;
      continue;
    }
    const part = memo.accountPart as number;
    if (part < 1 || part > expectedParts || partNumbers.has(part)) {
      consistent = false;
    }
    partNumbers.add(part);
    accounts.push(...(memo.candidateTokenAccounts as string[]));
  }

  const uniqueAccounts = new Set(accounts);
  consistent &&= partNumbers.size === expectedParts && uniqueAccounts.size === accounts.length;
  for (const address of accounts) {
    try {
      if (new PublicKey(address).toBase58() !== address) consistent = false;
    } catch {
      consistent = false;
    }
  }

  return {
    mintAddress: mintAddress as string,
    eligibleVoterCount: eligibleVoterCount as number,
    candidateTokenAccounts: accounts,
    valid: consistent && accounts.length > 0,
  };
}

export async function verifyElection(
  log: PublicLog,
  identifier: Identifier,
  chain: ChainReader
): Promise<Check[]> {
  const checks: Check[] = [];
  const genesisHash = await chain.getGenesisHash();
  addCheck(
    checks,
    genesisHash === DEVNET_GENESIS_HASH,
    `RPC is Solana devnet (${genesisHash === DEVNET_GENESIS_HASH ? 'confirmed' : 'wrong cluster'})`
  );
  if (genesisHash !== DEVNET_GENESIS_HASH) return checks;

  addCheck(
    checks,
    log.pendingEventCount === 0,
    `Public log has no pending events (${log.pendingEventCount} pending)`
  );

  let allMemoSignaturesValid = log.events.length > 0;
  for (const event of log.events) {
    let onChainMemo: Record<string, unknown> | null = null;
    try {
      if (event.signature) onChainMemo = await chain.getMemoPayload(event.signature);
    } catch {
      onChainMemo = null;
    }
    if (!onChainMemo || !sameJson(onChainMemo, event.memo)) {
      allMemoSignaturesValid = false;
    }
  }
  addCheck(
    checks,
    allMemoSignaturesValid,
    `Every public memo signature resolves to its matching confirmed on-chain memo (${log.events.length} checked)`
  );

  const registration = registrationDetails(log.events);
  if (!registration) {
    addCheck(checks, false, 'Registration-close memo is missing; cannot identify election mint/accounts');
    return checks;
  }
  addCheck(
    checks,
    registration.valid,
    `Registration-close memo has a complete candidate-account list (${registration.candidateTokenAccounts.length} accounts)`
  );

  if (!registration.valid) return checks;
  addCheck(
    checks,
    identifier.kind !== 'mint' || identifier.value === registration.mintAddress,
    `Requested mint matches public log (${registration.mintAddress})`
  );

  let mint: MintInfo;
  try {
    mint = await chain.getMint(registration.mintAddress);
  } catch (error) {
    addCheck(
      checks,
      false,
      `Mint account is readable: ${error instanceof Error ? error.message : 'RPC read failed'}`
    );
    return checks;
  }

  addCheck(checks, mint.decimals === 0, `Mint uses zero decimals (${mint.decimals})`);
  addCheck(
    checks,
    mint.supply === BigInt(registration.eligibleVoterCount),
    `Mint supply equals registered voter count (${mint.supply} / ${registration.eligibleVoterCount})`
  );
  addCheck(
    checks,
    mint.mintAuthority === null,
    `Mint authority is revoked (${mint.mintAuthority === null ? 'none' : 'still set'})`
  );

  const candidateAddresses = new Set(registration.candidateTokenAccounts);
  const candidateBalances: Array<{ tokenAccount: string; votes: string }> = [];
  let candidateAccountsValid = true;
  for (const address of registration.candidateTokenAccounts) {
    try {
      const account = await chain.getTokenAccount(address);
      const valid = account.mint === registration.mintAddress;
      candidateAccountsValid &&= valid;
      candidateBalances.push({ tokenAccount: address, votes: account.amount.toString() });
      addCheck(
        checks,
        valid,
        `Candidate account ${address} balance ${account.amount} ${valid ? 'matches mint' : 'has a different mint'}`
      );
    } catch (error) {
      candidateAccountsValid = false;
      addCheck(
        checks,
        false,
        `Candidate account ${address} is readable: ${error instanceof Error ? error.message : 'RPC read failed'}`
      );
    }
  }
  if (!candidateAccountsValid) return checks;

  let allBalances: TokenBalance[];
  try {
    allBalances = await chain.getTokenAccountsByMint(registration.mintAddress);
  } catch (error) {
    addCheck(
      checks,
      false,
      `Could not enumerate public token accounts: ${error instanceof Error ? error.message : 'RPC read failed'}`
    );
    return checks;
  }

  const balanceByAddress = new Map(
    allBalances.map((account) => [account.address, account])
  );
  const candidatesPresent = registration.candidateTokenAccounts.every((address) =>
    balanceByAddress.has(address)
  );
  addCheck(
    checks,
    candidatesPresent,
    `All ${registration.candidateTokenAccounts.length} candidate accounts are present in mint account scan`
  );
  if (!candidatesPresent) return checks;

  const totalVotes = candidateBalances.reduce(
    (total, account) => total + BigInt(account.votes),
    0n
  );
  const unspentTokens = allBalances
    .filter((account) => !candidateAddresses.has(account.address))
    .reduce((total, account) => total + account.amount, 0n);
  const totalAccountedTokens = allBalances.reduce(
    (total, account) => total + account.amount,
    0n
  );
  addCheck(
    checks,
    totalVotes === mint.supply - unspentTokens,
    `Candidate votes equal supply minus unspent tokens (${totalVotes} = ${mint.supply} - ${unspentTokens})`
  );
  addCheck(
    checks,
    totalAccountedTokens === mint.supply,
    `All token-account balances sum to mint supply (${totalAccountedTokens} / ${mint.supply})`
  );

  const closingEvents = log.events.filter(
    (event) =>
      event.type === 'voting_closed' &&
      event.memo.eventType === 'voting_closed'
  );
  if (closingEvents.length > 0) {
    const actualTallyHash = hashFinalTally(candidateBalances);
    const matchingHash =
      closingEvents.length === 1 &&
      closingEvents[0].memo.tallyHash === actualTallyHash;
    addCheck(
      checks,
      matchingHash,
      `Closed-election memo tally hash ${matchingHash ? 'matches' : 'does not match'} current candidate balances`
    );
  }
  return checks;
}

function parseArguments(args: string[]): {
  identifier: Identifier;
  apiUrl: string;
  rpcUrl: string;
} {
  const [value, ...options] = args;
  if (!value || value.startsWith('--')) {
    throw new Error(
      'Usage: npm run verify -- <electionId-or-mint> [--api-url URL] [--rpc-url URL]'
    );
  }
  const parsed: Record<string, string> = {};
  for (let index = 0; index < options.length; index += 1) {
    const name = options[index];
    const optionValue = options[index + 1];
    if (
      !['--api-url', '--rpc-url'].includes(name) ||
      !optionValue ||
      optionValue.startsWith('--')
    ) {
      throw new Error(`Invalid verifier option "${name}".`);
    }
    parsed[name] = optionValue;
    index += 1;
  }
  return {
    identifier: classifyIdentifier(value),
    apiUrl: parsed['--api-url'] ?? DEFAULT_API_URL,
    rpcUrl: parsed['--rpc-url'] ?? clusterApiUrl('devnet'),
  };
}

async function main(): Promise<void> {
  try {
    const { identifier, apiUrl, rpcUrl } = parseArguments(process.argv.slice(2));
    const log = await fetchPublicLog(identifier, apiUrl);
    const connection = new Connection(rpcUrl, 'confirmed');
    const checks = await verifyElection(
      log,
      identifier,
      createRpcReader(connection)
    );
    console.log(`Election verification: ${log.electionId}`);
    for (const check of checks) {
      console.log(`${check.passed ? 'PASS' : 'FAIL'} - ${check.label}`);
    }
    if (checks.some((check) => !check.passed)) process.exitCode = 1;
  } catch (error) {
    console.error(`FAIL - ${error instanceof Error ? error.message : 'Verification failed.'}`);
    process.exitCode = 1;
  }
}

if (process.argv[1]?.replaceAll('\\', '/').endsWith('/verify-election.ts')) {
  void main();
}
