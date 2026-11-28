# ARCHITECTURE: Transparent Voting on Solana (working title)

Status: Draft v2 | Sections 1-9 are the original Anchor-based design; the system as built is in section 10 (updated 2026-11-28)

## 1. Overview
```
Admin UI ──► Backend ──► Postgres (voter list, off-chain)
                │
Voter UI ──► Backend (verify email + second factor)
                │  issues authorisation, pays fee (relayer)
                ▼
          Solana program (Anchor)
   Election account | Voter record PDAs | Tally
                ▲
Results UI ──── reads chain directly ──► Solana Explorer links
```

## 2. Components
| Component | Role | Notes |
|---|---|---|
| Solana program (Anchor, Rust) | Holds election rules, voter records, tally; blocks double voting | Devnet for hackathon |
| Backend (Node.js or Python) | Voter list, email verification, second factor, relayer that pays fees | The main trust point in the MVP |
| Database (Postgres) | Eligible voter list and verification state, off-chain only | Never published |
| Frontend (React/Next.js, @solana/web3.js) | Admin page, voter page, public results page | Voters never see a wallet |
| RPC provider | Reads and writes to Solana | Any standard provider |

## 3. On-chain design (MVP)
Accounts:
- **Election**: authority, title, candidate list and tallies, eligible voter count, status (draft, list locked, open, closed).
- **VoterRecord (PDA)**: address derived from election + salted/HMAC hash of the voter identifier; flag `has_voted`. The salt or HMAC secret is held by the backend, so nobody can map a hash back to a person without it.

Instructions:
- `create_election`, `add_candidate`
- `register_voters` (batch of hashes) then `lock_list` (freezes list, publishes count)
- `open_election`, `close_election`
- `cast_vote(candidate)`: requires election open and VoterRecord `has_voted == false`; sets it to true and increments the candidate tally. A repeat attempt fails.

Authorisation: the backend authority co-signs the vote after verifying the voter, so only verified voters trigger votes.

## 4. Voter flow
1. Voter enters school email (or matric number) on the web app.
2. Backend checks the voter list and verifies a second factor (hackathon: one-time code; later: school portal or OTP to registered phone).
3. Browser creates a temporary keypair; backend relayer pays the fee and submits the transaction.
4. Program records the vote and marks the VoterRecord as voted.
5. Voter sees a confirmation with a link to the transaction on the Solana Explorer.

## 5. Privacy model and known limits
- Never on-chain: raw email, matric number, name.
- Public: per-candidate totals, voter-record hashes, transactions.
- **Limit:** in the MVP the voter-record hash and the candidate appear in the same transaction, so votes are only pseudonymous. If the backend secret leaks, votes could be linked to people. The backend also could link a voter to a vote, so do not log that mapping.
- **Limit:** in small elections, the timing of a live counter can reveal how someone voted.
- Planned fix: separate eligibility from ballot with anonymous credentials (zero-knowledge) in a later phase.

## 6. Gas and costs
- The platform pays through a funded relayer wallet; the organisation's fee covers it.
- Network fees per transaction are very small (check current figure in Solana docs).
- Account rent for VoterRecords is a refundable deposit if accounts are closed after the election.
- Only submit votes for voters who passed verification, so the relayer wallet cannot be drained by spam.
- Hackathon: devnet with airdropped test SOL, so no real cost.

## 7. Trust and verifiability
- Results page links every number to the Solana Explorer.
- Program address is displayed so people can confirm the rules.
- Code is open source on GitHub.
- Publish the eligible voter count before voting opens.

## 8. Planned upgrades (post-hackathon)
- Multisig (two or three people approve setup and voter list).
- Merkle-root voter list and zero-knowledge anonymous credentials.
- Real email or portal verification, SMS or email OTP.
- Cancel/re-run election rules with published reasons, tie-breaking, candidate withdrawal.
- Accessibility, supervised voting desk, appeals process.
- Security review or audit before any real, high-stakes use.

---
## 9. Update (session_003): build path options (developer decision pending)

Developer has no Rust or Anchor experience and about 2 days. Two paths:

| | Path A: custom Anchor program | Path B: SPL token voting (TypeScript only) |
|---|---|---|
| Rust needed | Yes | No |
| Time risk for a no-Rust team | High | Low |
| Rules enforced on-chain | Election states, one vote per voter, tally | Fixed token supply caps total votes; 1 token per voter |
| Explorer-verifiable | Yes | Yes (token balances, supply, revoked mint authority) |
| Looks impressive to judges | More | Still genuinely on Solana; honest about being simpler |

**Recommendation: build Path B first as the guaranteed demo. Treat Path A (Anchor) as a stretch only if time and energy remain.**

### Path B design
1. Admin creates election; backend creates a token mint with 0 decimals.
2. Admin uploads the voter list; backend creates one token account per eligible voter (owned by the election authority) and mints exactly 1 token to each.
3. Backend revokes the mint authority and locks the list. Anyone can check on the explorer that total supply equals the published eligible count and that no more tokens can be minted. This is the "votes cannot exceed eligible voters" proof.
4. Each candidate has a token account.
5. Voter verifies (email plus second factor); backend transfers that voter's 1 token to the chosen candidate. A voter with 0 tokens cannot vote again.
6. Results page reads candidate token balances from chain and links to the explorer.
7. Backend relayer wallet pays fees; voters need no wallet.

Honest limits (disclose): backend controls the authority wallet, so it is still a trust point (it could move unclaimed tokens, up to the supply cap); voter-token-account to candidate transfers are visible on chain, so votes are pseudonymous. Fixes are roadmap items (anonymous credentials, open source, audit).

### Added behaviours (all paths)
- Election status includes `cancelled` with a public reason; fixes mean cancel and re-run.
- Tally display setting: live, or hidden until close; optional minimum-voter threshold.
- Secrets (relayer key, hashing secret) in environment variables only; devnet only; never pasted into any AI tool.

---
## 10. As built (session_010 review of the repo, 2026-11-28)

Sections 1-8 describe the original Anchor and Postgres design. The build follows Path B and differs as listed here.

### Differences from the original design
| Original | As built |
|---|---|
| Anchor program, voter-record PDAs | No custom program; SPL token mint (0 decimals) and token accounts |
| Postgres | Gitignored JSON files in `.solana/` (`backend-state.json`, `token-voting-state.json`) |
| Browser creates a temporary keypair | Backend derives each voter's key from VOTER_HMAC_SECRET; voters never hold keys |
| Original manual statuses | Scheduled statuses: registration, registration_closed, voting, closed, cancelled |

### Components
| Component | Detail |
|---|---|
| Frontend | Vite + React 19 + Tailwind, dev port 3000. `src/App.tsx` serves `/admin`, `/vote`, and `/results`. Schedule times display in Africa/Lagos. |
| Backend | `server.ts`, Express, port 3001 (override with PORT). Elections and frozen voter snapshots persist to `.solana/backend-state.json`; one-time codes, vote sessions and rate-limit counters are in memory and reset on restart. A 15-second clock scheduler advances lifecycle state and retries setup. |
| Token CLI | `scripts/token-voting.ts` with `setup`, `vote`, `tally`. Setup is automatically started after registration closes and safely recognizes a matching completed setup after restart. |
| Libraries | @solana/web3.js 1.99.x, @solana/spl-token 0.4.x, express, dotenv |
| Network | Devnet only; RPC genesis hash is checked before any chain operation |

### Environment variables (names only; never commit values)
SOLANA_CLUSTER (must be `devnet`), SOLANA_RPC_URL, DEVNET_WALLET_ADDRESS, RELAYER_SECRET_KEY (base64 of the 64-byte key), VOTER_HMAC_SECRET (at least 32 bytes), ADMIN_API_TOKEN (at least 32 characters), optional PORT and BACKEND_STATE_PATH.

### API (all under /api)
| Method and path | Auth | Purpose |
|---|---|---|
| GET /health | none | Health check |
| POST /elections | admin | Create election (name, candidates, four strict UTC schedule times, tally visibility); one election at a time |
| POST /elections/:id/voters | admin | Upload CSV (`text/csv`, header `email`) during registration; stored as keyed hashes |
| POST /elections/:id/extensions | admin | Extend voting deadline with reason, at most 3 times and 72 total added hours |
| GET /elections/:id | none | Public election info and eligible count |
| POST /elections/:id/verification-codes | none (rate limited) | Request a one-time code (demo: printed in server console) |
| POST /elections/:id/verify | none (rate limited) | Exchange email and code for a single-use vote token |
| POST /elections/:id/vote | vote token | Transfer the voter's 1 token to the chosen candidate; returns explorer link |
| GET /elections/:id/results | none | Reads chain; checks supply equals frozen eligible count and mint authority is revoked; honors live/hidden setting |

### Flow as built
1. Admin creates an election with fixed registration/voting windows and a live or after-close tally setting; times are validated in UTC.
2. During registration, voter emails are normalised and stored only as HMAC hashes. Registration close freezes the hash list and candidates; an empty list auto-cancels.
3. The 15-second scheduler launches on-chain setup after registration close and retries incomplete setup after failure or process restart.
4. Voter requests a code only during scheduled voting, verifies, and receives a single-use vote token (valid 10 minutes).
5. Vote: the backend marks the voter as `voting`, spawns the CLI to transfer the token, then marks `voted`. On failure the voter returns to `eligible`.
6. Results are read from the chain and cross-checked against the frozen election; hidden tallies are exposed only after scheduled close.

### Safeguards in place
Constant-time admin token check, per-IP and per-voter rate limits, hashed and expiring one-time codes with attempt limits, single-use vote sessions, no raw emails stored or logged, no voter-to-transaction mapping stored, CSV validation, devnet-only guard, state files with owner-only permissions.

### Limits and gotchas found in review
- Elections persisted under the old manual lifecycle require stopping the backend and explicitly running `npm run reset:demo`; on-chain accounts are not removed.
- The voter list is passed to the CLI as a command-line argument, so very large lists will hit OS length limits.
- Setup sends transactions one voter at a time and each vote starts a new process, so keep the demo to 5-10 voters. The public devnet RPC may rate-limit; a free RPC key (kept in `.env`) helps.
- CORS only allows http://localhost:3000. A deployed demo needs a different origin or the backend serving the built frontend.
- Per-IP limits use `req.ip`; behind a proxy this needs `trust proxy` configured.
- A crash while a voter is in `voting` can leave that voter stuck in that status; recovery for ambiguous in-flight vote transactions remains unresolved.
- The admin token must never be placed in frontend build variables; the admin page should take it at runtime and keep it in memory only.
- The keyed-hash secret doubles as the voter key root (see PRD section 11).
