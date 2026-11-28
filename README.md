# Transparent Voting on Solana (working title)

A neutral platform where schools and organisations run elections with a live, publicly verifiable tally on Solana.

**Status:** prototype built for the Dev3pack Solana university hackathon (27-29 Nov 2026). Devnet only, fake data only.

## How it works
1. **Admin creates a scheduled election** with registration and voting times and chooses live or hidden results. The UI displays schedule times in Africa/Lagos; the API stores UTC instants.
2. **Registration is time-limited.** Upload a CSV of eligible voter emails (header: `email`) while registration is open. Emails are stored only as keyed hashes. Registration close freezes the voter list and candidate list automatically; an empty voter list is cancelled with reason `no registered voters`.
3. **On-chain setup runs automatically** after registration closes. The backend creates the 0-decimal SPL token, candidate and voter token accounts, mints exactly **1 token per eligible voter**, then permanently disables minting. Voting opens and closes according to the schedule; codes and votes are accepted only while voting is open and setup is complete.
4. **Voter verifies and votes.** The voter gets a one-time code (demo mode displays it locally), verifies, and picks a candidate. The backend moves the voter's single token to that candidate and pays the network fee. Voters need no wallet.
5. **Anyone can check the result.** Candidate balances, total supply and the disabled mint authority are all visible on Solana Explorer, and the results endpoint verifies them. An admin may extend voting up to three times, by at most 72 hours total, with a recorded reason.
6. **Public election actions are memoed on devnet.** Election creation records a hash of the schedule; registration close records a SHA-256 fingerprint of sorted keyed voter hashes plus the mint and candidate token-account addresses; each extension records its number, old/new deadline and reason; voting close records a hash of the final tally. The backend persists each confirmed signature and retries failed memo submissions asynchronously, so memo delays do not block voting.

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
| TOKEN_VOTING_STATE_PATH | Optional shared backend/token CLI state-file path; defaults to `.solana/token-voting-state.json` |
| DEMO_MODE | Optional, default `false`; set to `true` only for local demos. Shows demo OTPs in the UI and binds the API to localhost. |

Fund the relayer with devnet SOL at https://faucet.solana.com/.

Run:
```
npm run backend   # API on http://localhost:3001
npm run dev       # frontend on http://localhost:3000 (in progress)
```

For a local demo, set `DEMO_MODE="true"` in `.env` and start both commands. The demo minimum registration and voting windows are one minute each; non-demo windows must each be at least one hour. Demo mode only changes code delivery and timing minimums; scheduled voter setup and votes still submit devnet transactions.

`npm run test:e2e` runs a five-voter scheduled end-to-end test and submits devnet transactions, including public memo transactions. It waits for the scheduled registration and voting windows and preserves `.solana/token-voting-state.json` after success. Do not run it unless you intend to write to devnet. To rehearse again, stop the backend and run `npm run reset:demo`; confirm by typing `RESET`. This removes only local schedules, snapshots, retry state, and token state. Confirmed devnet accounts, transactions, and public memos are not removed.

### Five-voter, two-minute-window manual check

This is a demo-mode procedure; creating the election and freezing its voter list will write to devnet. The test uses fake addresses only:

1. In `/admin`, create an election with two candidates and four Africa/Lagos schedule times in strictly increasing order. Set registration to open in two minutes and close two minutes later. Set voting to open two minutes after registration closes and close two minutes after voting opens. Choose live results.
2. Use this CSV during the registration window:
   ```
   email
   voter1@example.test
   voter2@example.test
   voter3@example.test
   voter4@example.test
   voter5@example.test
   ```
3. At registration close, confirm the UI shows the frozen voter count and on-chain setup status. Wait until setup is complete; setup time depends on devnet. Do not attempt codes or votes early.
4. During the two-minute voting window, request a code for voter 1, use the displayed demo-only code, and cast one vote. Confirm the receipt and live results. Requesting another code for voter 1 should show the already-voted message.
5. If testing extensions, submit a later deadline and reason before the current close. Otherwise let the voting deadline pass and confirm the election closes automatically.

The backend lifecycle scheduler checks deadlines every 15 seconds. Test timings are minimums, not guarantees that devnet setup completes before a short voting window.

Other helpers: `npm run setup:devnet`, `npm run check:balance`, and `npm run token:voting -- setup|vote|tally` (fake IDs only).

### Verify an election from public data

With the backend running, verify by election ID or mint address:

```
npm run verify -- <electionId-or-mint>
```

The verifier reads the Task 4 public memo log from `http://localhost:3001` and Solana devnet using public RPC data only. It checks every logged memo signature and payload, registration memo completeness, mint supply against eligible voter count, revoked mint authority, candidate token-account balances, total votes against supply minus unspent tokens, and the final tally hash when a voting-closed memo exists. It prints a PASS/FAIL line for each check and exits nonzero if any check fails. It does not load `.env`, read local election state, or need a wallet or other secret.

For a backend on a different address or a public devnet RPC endpoint, pass `--api-url URL` and/or `--rpc-url URL`. A mint address is resolved against the current election's public log; use its election ID if the corresponding election log is available only by ID. The verifier fails instead of guessing when the log lacks a mint or complete candidate-account list.

Run focused verifier tests with `npm run test:verify`.

## API (under /api)
| Method and path | Auth | Purpose |
|---|---|---|
| GET /health | none | Health check |
| POST /elections | admin | Create election with four UTC schedule times and a fixed tally visibility setting |
| POST /elections/:id/voters | admin | Upload voter CSV during registration |
| POST /elections/:id/extensions | admin | Extend the voting deadline before it closes (3 extensions, 72 hours total) |
| GET /elections/:id/log | none | Confirmed public memo events, persisted signatures and Explorer links; also reports pending event count |
| GET /elections/current | none | Restore the current election after a page refresh; 404 if none exists |
| GET /elections/:id | none | Election info |
| POST /elections/:id/verification-codes | none | Request one-time code |
| POST /elections/:id/verify | none | Verify code, get vote token |
| POST /elections/:id/vote | vote token | Cast vote |
| GET /elections/:id/results | none | Verified live or post-close results; successful responses cached for 5 seconds |

Lifecycle statuses are `registration`, `registration_closed`, `voting`, `closed`, and `cancelled`. Schedule times must be strict UTC ISO timestamps; each registration/voting window must be at least one minute in demo mode or one hour otherwise. The results visibility choice cannot be changed after creation.

The public log uses Solana's Memo program and the relayer pays its transaction fees. Memos contain only schedule hashes, voter-set fingerprints (not individual voter hashes or emails), on-chain account addresses, short extension reasons, and the final tally hash. Extension reasons containing `@` are refused to avoid putting email addresses on-chain. A failed memo is retried in order with exponential backoff; voting and lifecycle transitions continue while it is pending. The final tally hash is SHA-256 over candidate token-account addresses and final token amounts sorted by address.

Admin routes need the header `Authorization: Bearer <ADMIN_API_TOKEN>`.

## Security notes
Devnet only (enforced in code). Rate limits, hashed expiring one-time codes, single-use vote sessions, and no raw emails stored or logged. The demo code delivery (server console) is for the prototype only. A security review is needed before any real use.

## Documentation
`PRD.md`, `ARCHITECTURE.md`, `DEV_PLAN.md`, `AI_Starter.md` and `Build-Context-Memory.json` describe scope, design, plan, AI-agent rules and the session log.

## Roadmap
Closed and cancelled election states, live-or-hidden tally setting, admin action log, real email or portal verification, anonymous voting credentials, multisig admin approval, accessibility options and a supervised voting desk.
