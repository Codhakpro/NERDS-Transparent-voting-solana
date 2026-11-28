import { Connection, LAMPORTS_PER_SOL, PublicKey, clusterApiUrl } from '@solana/web3.js';
import 'dotenv/config';

const DEFAULT_WALLET = process.env.DEVNET_WALLET_ADDRESS;
const RPC_URL = process.env.SOLANA_RPC_URL || clusterApiUrl('devnet');

async function main() {
  const address = process.argv[2] || DEFAULT_WALLET;
  if (!address) {
    console.error('Missing wallet address. Pass an address or set DEVNET_WALLET_ADDRESS in .env.');
    process.exit(1);
  }

  const publicKey = new PublicKey(address);
  const connection = new Connection(RPC_URL, 'confirmed');

  const lamports = await connection.getBalance(publicKey);
  const sol = Number(lamports) / LAMPORTS_PER_SOL;

  console.log(`Cluster:  devnet (${RPC_URL})`);
  console.log(`Address:  ${publicKey.toBase58()}`);
  console.log(`Balance:  ${sol} SOL (${lamports.toString()} lamports)`);
  console.log(`Explorer: https://explorer.solana.com/address/${publicKey.toBase58()}?cluster=devnet`);
}

main().catch((err) => {
  console.error('Failed to read devnet balance:', err instanceof Error ? err.message : err);
  process.exit(1);
});
