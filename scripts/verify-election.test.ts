import assert from 'node:assert/strict';
import test from 'node:test';
import { hashFinalTally } from './public-log.js';
import { verifyElection } from './verify-election.js';

const mintAddress = '11111111111111111111111111111111';
const candidateA = 'Vote111111111111111111111111111111111111111';
const candidateB = 'Stake11111111111111111111111111111111111111';
const voterAccount = 'SysvarRent111111111111111111111111111111111';
const signatures = ['create-signature', 'registration-signature', 'close-signature'];
const registrationMemo = {
  eventId: 'registration-event',
  eventType: 'registration_closed',
  version: 1,
  voterFingerprint: 'abc123',
  eligibleVoterCount: 3,
  mintAddress,
  candidateTokenAccounts: [candidateA, candidateB],
  accountPart: 1,
  accountParts: 1,
};
const finalTally = [
  { tokenAccount: candidateA, votes: '1' },
  { tokenAccount: candidateB, votes: '1' },
];
const log = {
  electionId: 'election-1',
  pendingEventCount: 0,
  events: [
    {
      type: 'election_created',
      signature: signatures[0],
      memo: { eventId: 'create-event', eventType: 'election_created', version: 1 },
    },
    {
      type: 'registration_closed',
      signature: signatures[1],
      memo: registrationMemo,
    },
    {
      type: 'voting_closed',
      signature: signatures[2],
      memo: {
        eventId: 'close-event',
        eventType: 'voting_closed',
        version: 1,
        tallyHash: hashFinalTally(finalTally),
      },
    },
  ],
};

function createMockChain(
  overrides: Partial<Parameters<typeof verifyElection>[2]> = {}
): Parameters<typeof verifyElection>[2] {
  const memoBySignature = new Map(
    log.events.map((event) => [event.signature, event.memo])
  );
  const accounts = [
    { address: candidateA, mint: mintAddress, amount: 1n },
    { address: candidateB, mint: mintAddress, amount: 1n },
    { address: voterAccount, mint: mintAddress, amount: 1n },
  ];
  return {
    getGenesisHash: async () => 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
    getMemoPayload: async (signature) => memoBySignature.get(signature) ?? null,
    getMint: async () => ({
      supply: 3n,
      decimals: 0,
      mintAuthority: null,
    }),
    getTokenAccount: async (address) => {
      const account = accounts.find((item) => item.address === address);
      if (!account) throw new Error('not found');
      return account;
    },
    getTokenAccountsByMint: async () => accounts,
    ...overrides,
  };
}

test('passes when the public log and all mocked devnet data agree', async () => {
  const checks = await verifyElection(
    log,
    { kind: 'electionId', value: 'election-1' },
    createMockChain()
  );

  assert.ok(checks.length > 0);
  assert.ok(checks.every((check) => check.passed), checks.filter((check) => !check.passed).map((check) => check.label).join('\n'));
});

test('fails when the mint supply differs from the eligible voter count', async () => {
  const checks = await verifyElection(
    log,
    { kind: 'electionId', value: 'election-1' },
    createMockChain({
      getMint: async () => ({
        supply: 4n,
        decimals: 0,
        mintAuthority: null,
      }),
    })
  );

  assert.ok(
    checks.some(
      (check) =>
        !check.passed &&
        check.label.includes('Mint supply equals registered voter count')
    )
  );
});

test('fails when a logged memo signature cannot be verified on chain', async () => {
  const checks = await verifyElection(
    log,
    { kind: 'electionId', value: 'election-1' },
    createMockChain({
      getMemoPayload: async (signature) =>
        signature === signatures[1] ? null : log.events.find((event) => event.signature === signature)?.memo ?? null,
    })
  );

  assert.ok(
    checks.some(
      (check) =>
        !check.passed &&
        check.label.includes('Every public memo signature resolves')
    )
  );
});

test('fails instead of guessing when registration memo account parts are missing', async () => {
  const incompleteLog = {
    ...log,
    events: log.events.map((event) =>
      event.type === 'registration_closed'
        ? {
            ...event,
            memo: { ...event.memo, accountParts: 2 },
          }
        : event
    ),
  };
  const checks = await verifyElection(
    incompleteLog,
    { kind: 'electionId', value: 'election-1' },
    createMockChain()
  );

  assert.ok(
    checks.some(
      (check) =>
        !check.passed &&
        check.label.includes('complete candidate-account list')
    )
  );
});
