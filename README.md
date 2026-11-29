# Verivote: Transparent Voting on Solana

A platform where schools and organisations run elections with a live, publicly verifiable tally on Solana.

**Status:** prototype for the Dev3pack Global Hackathon (27-29 Nov 2026). Devnet only, fake data only. Built by Team NERDS.

## How it works
1. **Admin creates an election** (name and 2-20 candidates) on `/admin` and uploads a CSV of eligible voter emails (header: `email`). Emails are stored only as keyed hashes. Uploading again replaces the list until it is locked.
2. **Admin locks the list.** The backend creates a 0-decimal SPL token on Solana devnet, a token account for each candidate and each voter, mints exactly **1 token per eligible voter**, then permanently disables minting. Total supply equals the number of eligible voters. Voting opens immediately.
3. **Voter verifies and votes** on `/vote`: email, one-time code, choose a candidate, confirm. The backend moves the voter's single token to that candidate and pays the network fee. Voters need no wallet. The receipt links to the transaction on the Solana Explorer.
4. **Admin closes voting.** No more votes are accepted; results stay public.
5. **Anyone checks the result** on `/results`: candidate balances, total supply and the disabled mint authority are all visible on the Solana Explorer, and the results endpoint verifies them on every request.

## How Verivote uses Solana
Verivote has no custom on-chain program. It uses two standard Solana programs:
- **SPL Token program.** One 0-decimal mint per election. Supply = eligible voters, and the mint authority is set to none after setup, so no extra votes can ever be created. Each vote is a 1-token transfer from a voter's token account to a candidate's token account. A candidate's tally is simply its token balance.
- **Memo program (audit log).** The backend writes a public Memo record at three milestones: `election_created`, `registration_closed` (voter list locked, includes the mint address and voter count) and `voting_closed`. Each record is a `verivote:{...}` JSON string signed by the relayer. Memo writes run in the background: if one fails (for example the relayer is out of devnet SOL) the election still works and the entry is shown as failed.

The results API (`GET /api/elections/:id/results`) only returns data after it has checked on devnet that the mint authority is empty and the supply equals the eligible voter count.

## Website
| Page | Purpose |
|---|---|
| `/` | Home page: how it works, live verification snapshot (real API data), Why Solana, honest limits, FAQ. The animated ledger card in the hero is labelled "Illustration only". |
| `/vote` | Voter flow. The email, code and vote token stay in page memory only; nothing is written to browser storage. |
| `/results` | Live dashboard: turnout ring, refresh countdown, live activity (vote increases this page has observed), tally bars, integrity checks, Memo audit log, all with Explorer links. Polling pauses while the tab is hidden. |
| `/how-it-works` | Lifecycle, guarantees and limits, and a step-by-step guide to verifying the count. |
| `/organizations` | For organisers, with a pricing calculator (draft prices, priced per voter in SOL; nothing is charged on the page). |
| `/admin` | Organiser console, reached by its address. The admin token is kept in page memory only. |

A light/dark theme toggle is in the navbar (saved in the browser as a convenience).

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
| RELAYER_SECRET_KEY | Base64 of the 64-byte relayer key (pays fees, mints tokens, signs Memo records) |
| VOTER_HMAC_SECRET | Random secret, at least 32 bytes |
| ADMIN_API_TOKEN | Random secret, at least 32 characters |
| PORT | Optional, default 3001 |
| BACKEND_STATE_PATH | Optional, default `.solana/backend-state.json` |
| DEMO_MODE | Optional, default `false`. `true` is for local demos only: the API returns the one-time code so the page can show it (labelled "Demo mode: not real email delivery"), no email is sent, and the API binds to 127.0.0.1. |
| BREVO_API_KEY | Required when `DEMO_MODE` is not `true`. Brevo API key used to email voting codes. |
| BREVO_SENDER_EMAIL | Required when `DEMO_MODE` is not `true`. A sender address verified in your Brevo account. |
| BREVO_SENDER_NAME | Optional, default `Verivote`. |

Fund the relayer with devnet SOL at https://faucet.solana.com/.

Run in two terminals:
```
npm run backend   # API on http://localhost:3001 (restart it after changing .env)
npm run dev       # website on http://localhost:3000
```
The backend only accepts browser requests from `http://localhost:3000` / `http://127.0.0.1:3000`, so keep the website on port 3000.

Then open http://localhost:3000/admin, paste the `ADMIN_API_TOKEN` value (without quotes), create the election, upload voters and lock. Vote at `/vote` and watch `/results`.

**Voting codes:** when `DEMO_MODE` is not `true`, codes are emailed through Brevo and the backend refuses to start without `BREVO_API_KEY` and `BREVO_SENDER_EMAIL`. The server never logs the code or the address, and its response is the same whether or not the email is on the list. In demo mode no email is sent and the code is shown on screen instead.

## Tests and helpers
`npm run test:e2e` runs a fake-voter end-to-end test against its own backend process (always in demo mode, so no email is sent) and submits devnet transactions. It refuses to run if `.solana/token-voting-state.json` already exists, and it preserves that file after success.

This prototype runs **one election at a time**. To start a new one, stop the backend and run `npm run reset:demo`; confirm by typing `RESET`. This removes only local election state, not wallet files, secrets or on-chain accounts.

Other helpers: `npm run setup:devnet`, `npm run check:balance`, and `npm run token:voting -- setup|vote|tally` (fake IDs only).

## API (under /api)
| Method and path | Auth | Purpose |
|---|---|---|
| GET /health | none | Health check; reports `demoMode` |
| POST /elections | admin | Create election (`name`, `candidates`); writes the `election_created` Memo |
| POST /elections/:id/voters | admin | Upload voter CSV (`text/csv`) while the election is a draft |
| POST /elections/:id/lock | admin | Mint tokens, disable minting, open voting; writes the `registration_closed` Memo |
| GET /elections/current | none | Current election (including `auditLog`); 404 if none exists |
| GET /elections/:id | none | Election info (including `auditLog`) |
| POST /elections/:id/close | admin | Stop voting, keep results available; writes the `voting_closed` Memo |
| POST /elections/:id/verification-codes | none | Request a one-time code (always 202; returns `demoCode` only in demo mode) |
| POST /elections/:id/verify | none | Verify code, get `verificationToken` (single use, 10 minutes) |
| POST /elections/:id/vote | vote token | Cast vote (`verificationToken`, `candidate`); returns `explorerUrl` |
| GET /elections/:id/results | none | Verified results: `eligibleVoterCount`, `totalSupply`, `mintAddress`, `mintExplorerUrl`, `results[]`; cached 5 seconds |

Admin routes need the header `Authorization: Bearer <ADMIN_API_TOKEN>`. There is no cancel endpoint; a closed election cannot be reopened.

## Honest limits
- **Devnet prototype only.** Test tokens, no security review.
- **The backend relayer is a trust point.** It derives and controls each voter's token account and submits votes on their behalf. The fixed on-chain token supply caps how many votes can exist, but voters rely on the backend to cast their token for the candidate they chose.
- **Votes are pseudonymous, not secret.** The ledger shows token accounts, never emails, but whoever holds the backend secret can link an email to its account. There is no zero-knowledge privacy.
- **Not for official or high-stakes elections.** It does not stop coercion or vote-buying, and it cannot make an unfair voter list fair.

## Security notes
Devnet only (enforced in code). Rate limits, hashed expiring one-time codes, single-use vote sessions, and no raw emails stored or logged. Secrets live only in `.env` (git-ignored, along with `.solana/`, `node_modules` and `dist`).

## Documentation
`PRD.md`, `ARCHITECTURE.md`, `DEV_PLAN.md`, `AI_Starter.md` and `Build-Context-Memory.json` describe scope, design, plan, AI-agent rules and the session log.

## Roadmap
Payment collection for organisers, multiple elections at once, configurable allowed origins for deployment, anonymous voting credentials, multisig admin approval and a security review.
