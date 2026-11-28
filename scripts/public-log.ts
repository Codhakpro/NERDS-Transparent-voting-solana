import { createHash } from 'node:crypto';
import { PublicKey, TransactionInstruction } from '@solana/web3.js';

export type PublicMemoPayload = Record<string, unknown>;

export const memoProgramId = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
export const maxMemoBytes = 700;

export function encodePublicMemoPayload(payload: PublicMemoPayload): {
  data: Buffer;
  encoded: string;
} {
  const json = JSON.stringify(payload);
  if (json.includes('@')) {
    throw new Error('Public memo payloads must not contain email addresses or raw voter data.');
  }
  const data = Buffer.from(json, 'utf8');
  if (data.byteLength > maxMemoBytes) {
    throw new Error(`Public memo exceeds the ${maxMemoBytes}-byte limit.`);
  }
  return { data, encoded: data.toString('base64url') };
}

export function createPublicMemoInstruction(payload: PublicMemoPayload): {
  instruction: TransactionInstruction;
  encoded: string;
} {
  const { data, encoded } = encodePublicMemoPayload(payload);
  return {
    instruction: new TransactionInstruction({ keys: [], programId: memoProgramId, data }),
    encoded,
  };
}

export function hashFinalTally(
  tally: Array<{ tokenAccount: string; votes: string }>
): string {
  const canonicalTally = [...tally].sort((left, right) =>
    left.tokenAccount.localeCompare(right.tokenAccount)
  );
  return createHash('sha256').update(JSON.stringify(canonicalTally)).digest('hex');
}
