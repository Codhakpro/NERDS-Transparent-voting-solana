import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, clusterApiUrl } from '@solana/web3.js';
import crypto from 'crypto';
import 'dotenv/config';
import fs from 'fs';
import path from 'path';

const RPC_URL = process.env.SOLANA_RPC_URL || clusterApiUrl('devnet');
const SOLANA_DIR = path.resolve(process.cwd(), '.solana');
const KEYPAIR_PATH = path.join(SOLANA_DIR, 'devnet-relayer.json');
const ENV_PATH = path.resolve(process.cwd(), '.env');

async function loadOrCreateKeypair(): Promise<{ keypair: Keypair; created: boolean }> {
  if (fs.existsSync(KEYPAIR_PATH)) {
    const raw = JSON.parse(fs.readFileSync(KEYPAIR_PATH, 'utf-8')) as number[];
    return { keypair: await Keypair.fromSecretKey(Uint8Array.from(raw)), created: false };
  }

  fs.mkdirSync(SOLANA_DIR, { recursive: true });
  const keypair = await Keypair.generate();
  fs.writeFileSync(KEYPAIR_PATH, JSON.stringify(Array.from(keypair.secretKey)), {
    mode: 0o600,
  });
  return { keypair, created: true };
}

function ensureEnvFile(secretKeyBytes: Uint8Array) {
  const secretKeyBase64 = Buffer.from(secretKeyBytes).toString('base64');
  if (!fs.existsSync(ENV_PATH)) {
    const hmacSecret = crypto.randomBytes(32).toString('hex');
    const content = [
      'SOLANA_CLUSTER="devnet"',
      `SOLANA_RPC_URL="${RPC_URL}"`,
      `RELAYER_SECRET_KEY="${secretKeyBase64}"`,
      `VOTER_HMAC_SECRET="${hmacSecret}"`,
      '',
    ].join('\n');
    fs.writeFileSync(ENV_PATH, content, { mode: 0o600 });
    return true;
  }
  return false;
}

async function main() {
  const targetArg = process.argv[2] || process.env.DEVNET_WALLET_ADDRESS;
  const connection = new Connection(RPC_URL, 'confirmed');
  console.log(`Cluster: devnet (${RPC_URL})`);

  if (targetArg) {
    const targetPubkey = new PublicKey(targetArg);
    const balanceLamports = Number(await connection.getBalance(targetPubkey));
    console.log(`Wallet public key: ${targetPubkey.toBase58()}`);
    console.log(`Current devnet balance: ${balanceLamports / LAMPORTS_PER_SOL} SOL`);
    console.log(`Explorer: https://explorer.solana.com/address/${targetPubkey.toBase58()}?cluster=devnet`);
    return;
  }

  const { keypair, created } = await loadOrCreateKeypair();
  const envCreated = ensureEnvFile(keypair.secretKey);
  const pubkey = keypair.publicKey;

  console.log(`Relayer public key: ${pubkey.toBase58()} (${created ? 'newly generated' : 'loaded existing'})`);
  console.log(`Keypair file: .solana/devnet-relayer.json (gitignored)`);
  if (envCreated) {
    console.log('Created .env with devnet configuration and generated secrets (gitignored).');
  }

  let balanceLamports = Number(await connection.getBalance(pubkey));
  console.log(`Initial devnet balance: ${balanceLamports / LAMPORTS_PER_SOL} SOL`);

  if (balanceLamports < 0.5 * LAMPORTS_PER_SOL) {
    const amounts = [2, 1];
    let airdropped = false;
    for (const solAmount of amounts) {
      try {
        console.log(`Requesting ${solAmount} test SOL airdrop on devnet...`);
        const signature = await connection.requestAirdrop(pubkey, solAmount * LAMPORTS_PER_SOL);
        const latestBlockhash = await connection.getLatestBlockhash();
        await connection.confirmTransaction(
          {
            signature,
            blockhash: latestBlockhash.blockhash,
            lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
          },
          'confirmed'
        );
        console.log(`Airdrop confirmed: https://explorer.solana.com/tx/${signature}?cluster=devnet`);
        airdropped = true;
        break;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (message.includes('410')) {
          console.warn(
            'RPC requestAirdrop is disabled on api.devnet.solana.com (HTTP 410 Gone).'
          );
          break;
        }
        console.warn(`Airdrop of ${solAmount} SOL failed: ${message}`);
      }
    }

    if (!airdropped) {
      console.log('');
      console.log('Action needed: Fund this devnet wallet via the official Solana web faucet:');
      console.log('  Faucet URL: https://faucet.solana.com/');
      console.log(`  Address:    ${pubkey.toBase58()}`);
      console.log('After funding, re-run `npm run setup:devnet` to verify your devnet balance.');
    }

    balanceLamports = Number(await connection.getBalance(pubkey));
  }

  console.log(`Current devnet balance: ${balanceLamports / LAMPORTS_PER_SOL} SOL`);
  console.log(`Explorer: https://explorer.solana.com/address/${pubkey.toBase58()}?cluster=devnet`);
}

main().catch((err) => {
  console.error('Devnet setup failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
