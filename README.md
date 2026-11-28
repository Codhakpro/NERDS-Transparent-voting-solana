# Transparent Voting on Solana (working title)

A neutral platform where schools and organisations run elections with a live, publicly verifiable tally on Solana.

**Status:** prototype built for the Dev3pack Solana university hackathon (27-29 Nov 2026). Devnet only, fake data only.

## How it works
1. **Admin creates an election** (name and candidates) and uploads a CSV of eligible voter emails (header: `email`). Emails are stored only as keyed hashes.
2. **Admin locks the list.** The backend creates a 0-decimal SPL token on Solana devnet, a token account for each candidate and each voter, mints exactly **1 token per eligible voter**, then permanently disables minting. Total supply equals the number of eligible voters.
3. **Voter verifies and votes.** The voter gets a one-time code (demo: printed in the backend console), verifies, and picks a candidate. The backend moves the voter's single token to that candidate and pays the network fee. Voters need no wallet.
4. **Anyone can check the result.** Candidate balances, total supply and the disabled mint authority are all visible on the Solana Explorer, and the results endpoint verifies them.

## What it does and does not guarantee
- It does: cap total votes at the eligible voter count, block double voting, and make the tally publicly checkable.
- It does not: hide the voter-to-vote link from whoever holds the backend secret (votes are pseudonymous), stop coercion or vote-buying with remote voting, or make an unfair voter list fair.
- Not for official or national elections. Intended for low-stakes organisational elections.

## Quick start
Prerequisite: Node.js 22 or newer.

```
npm install
```

Create a local `.env` from `.env.example` and fill in the values. **Never commit or share `.env`.** Use a throwaway devnet wallet for the relayer, never a wallet that holds real funds.

| Variable | Meaning |
|---|---|
| SOLANA_CLUSTER | Must be `devnet` |
| SOLANA_RPC_URL | Devnet RPC endpoint |
| DEVNET_WALLET_ADDRESS | Public address used for balance checks |
| RELAYER_SECRET_KEY | Base64 of the 64-byte relayer key (pays fees, mints tokens) |
| VOTER_HMAC_SECRET | Random secret, at least 32 bytes |
| ADMIN_API_TOKEN | Random secret, at least 32 characters |
| PORT | Optional, default 3001 |
| DEMO_MODE | Optional, default `false`; set to `true` only for local demos. Shows demo OTPs in the UI and binds the API to localhost. |

Fund the relayer with devnet SOL at https://faucet.solana.com/.

Run:
```
npm run backend   # API on http://localhost:3001
npm run dev       # frontend on http://localhost:3000 (in progress)
```

For a local demo, set `DEMO_MODE="true"` in `.env`, start both commands, and use the UI to create, lock, vote, close, and inspect an election. Demo codes are clearly labelled and are not real email verification.

`npm run test:e2e` runs the fake-voter end-to-end test and submits devnet transactions. It preserves `.solana/token-voting-state.json` after success. To rehearse again, stop the backend and run `npm run reset:demo`; confirm by typing `RESET`. This removes only local election state, not wallet files, secrets, or on-chain accounts.

Other helpers: `npm run setup:devnet`, `npm run check:balance`, and `npm run token:voting -- setup|vote|tally` (fake IDs only).

## API (under /api)
| Method and path | Auth | Purpose |
|---|---|---|
| GET /health | none | Health check |
| POST /elections | admin | Create election |
| POST /elections/:id/voters | admin | Upload voter CSV |
| POST /elections/:id/lock | admin | Mint tokens and lock the list |
| GET /elections/current | none | Restore the current election after a page refresh; 404 if none exists |
| GET /elections/:id | none | Election info |
| POST /elections/:id/close | admin | Stop voting while leaving results available |
| POST /elections/:id/verification-codes | none | Request one-time code |
| POST /elections/:id/verify | none | Verify code, get vote token |
| POST /elections/:id/vote | vote token | Cast vote |
| GET /elections/:id/results | none | Verified results; successful responses cached for 5 seconds |

Admin routes need the header `Authorization: Bearer <ADMIN_API_TOKEN>`.

## Security notes
Devnet only (enforced in code). Rate limits, hashed expiring one-time codes, single-use vote sessions, and no raw emails stored or logged. The demo code delivery (server console) is for the prototype only. A security review is needed before any real use.

## Documentation
`PRD.md`, `ARCHITECTURE.md`, `DEV_PLAN.md`, `AI_Starter.md` and `Build-Context-Memory.json` describe scope, design, plan, AI-agent rules and the session log.

## Roadmap
Closed and cancelled election states, live-or-hidden tally setting, admin action log, real email or portal verification, anonymous voting credentials, multisig admin approval, accessibility options and a supervised voting desk.
