# DEV_PLAN: Transparent Voting on Solana (working title)

Status: Draft v2 | updated 2026-11-28 | hackathon runs 27-29 Nov 2026 | current status and next steps are in section 8

## 1. Hackathon plan (about 48 hours)
| Time | Goal |
|---|---|
| Day 1, first 3-4 hrs | Lock scope, set up Anchor, deploy a hello-world program to devnet |
| Day 1, rest | Program: create election, register voters, lock list, vote, tally, plus tests |
| Day 2, morning | Frontend: admin page, voter page, public results page connected to devnet |
| Day 2, afternoon | End-to-end test with fake voters; fix bugs |
| Final 3-4 hrs | Demo video, README, pitch deck, submission. Keep real buffer for upload problems. |

### Must-have for the demo
- Explorer link next to results
- Public GitHub repo
- Scheduled registration close freezes and publishes eligible voter count
- Rejected double vote shown live
- Slide on how disputes are handled
- Backup demo video in case of Wi-Fi or devnet problems

### Roadmap-only (mention in pitch, do not build now)
Multisig, zero-knowledge credentials, accessibility features, supervised voting desk, appeals flow, audit.

## 2. Demo script
1. Create election, add 2-3 candidates, add test voters (fake accounts only, never real student data).
2. Wait for registration to close and on-chain setup to finish; show the published eligible count.
3. During the scheduled voting window, 3 voters vote; tally moves live.
4. Same voter tries again; it is rejected.
5. Open the Solana Explorer from the results page to show the raw numbers.

## 3. Pitch outline
1. Problem: disputed results and distrust in school and association elections.
2. Live demo.
3. Why Solana: a vote costs a tiny fraction of a cent, so small organisations can afford it.
4. Business model: the organisation pays; contestants never pay.
5. Roadmap and honest limits.

## 4. Likely judge questions (prepare short honest answers)
- Can I see who voted for whom on the blockchain? (MVP is pseudonymous; anonymous credentials are the planned fix.)
- Who decides the voter list? (Organisation's registry; list locked and count published before voting; multisig planned.)
- Who pays gas? (Platform relayer, covered by the organisation's fee; devnet free for the demo.)
- What if the admin cheats or there is a dispute? (Signed agreement that the on-chain count is official; public logs; multisig.)

## 5. After the hackathon
- Weeks 1-2: secure a real pilot school or union, agree the rules in writing.
- Weeks 3-6: real verification, polish, apply for Solana Foundation grant using the working demo.
- Weeks 7-9: run a real low-stakes election, collect feedback.
- Later: security review, anonymous credentials, charge the next few organisations, more organisation types.
(Timelines are rough estimates.)

## 6. Working with multiple AI agents (Claude, ChatGPT, Gemini, GitHub Copilot, others)
- Keep AI_Starter.md, PRD.md, ARCHITECTURE.md, DEV_PLAN.md and Build-Context-Memory.json in the project root.
- Start every session by pasting the exact prompt from the BuildContextMemory README.
- After every meaningful change, append a new session object to Build-Context-Memory.json (append-only; never edit old sessions or project_identity).
- Suggested split (adjust to your team): editor agent (Copilot) for Anchor and TypeScript autocomplete; chat agents for design review, test writing and debugging; always review code before running it, since agents can make mistakes.

---
## 7. Update (session_003): task breakdown for a no-Rust team (Path B recommended, pending developer confirmation)

Note: Section 1 assumed an Anchor program. If the developer confirms Path B, tasks below replace it; Anchor becomes stretch.

### Rules to avoid context-window limits
1. One task = one chat. Start a new chat for each task.
2. Start every chat with the exact prompt from the BuildContextMemory README and attach AI_Starter.md, PRD.md, ARCHITECTURE.md, DEV_PLAN.md and Build-Context-Memory.json.
3. Paste only the code files the task needs, never the whole repo.
4. Finish each task by asking the agent for a session object; append it to Build-Context-Memory.json (append-only).
5. If a chat gets long or the tool runs out of credits, ask for a handoff summary in session format and continue in another tool with the same prompt and files.
6. Never paste keys or secrets into any AI tool.

### Tasks (suggested tool is a suggestion; use whatever you have credits for)
| # | Task | Done when | Suggested tool |
|---|---|---|---|
| 1 | Create repo, copy the 5 context files, .gitignore, .env.example | Repo public, secrets ignored | You + any chat |
| 2 | Install Node, set Solana devnet, create wallet, airdrop test SOL | Balance shows on devnet | ChatGPT or Gemini (paste exact errors) |
| 3 | TypeScript script connects to devnet and reads balance | Script prints balance | Copilot in editor |
| 4 | Script: create mint (0 decimals) | Mint address on explorer | Copilot, chat for errors |
| 5 | Script: candidate token accounts | Accounts exist | Copilot |
| 6 | Script: voter token accounts, mint 1 each, revoke mint authority | Supply equals voter count; mint authority gone | Claude or any chat for design check, Copilot for code |
| 7 | Script: cast vote (transfer 1 token); second attempt fails | Double vote rejected | Copilot, chat for errors |
| 8 | Script: read tally and print explorer links | Tally matches votes | Copilot |
| 9 | Backend API: create election, upload CSV, lock list, verify voter, vote, results | Endpoints work with test calls | Copilot, any chat |
| 10 | Storage (SQLite or JSON file), email hashing, one-time codes | Voter verified once | Any chat |
| 11 | Rate limits; only verified voters trigger votes | Spam test fails safely | Claude (security review) |
| 12 | Admin page | Can create and lock election | Copilot or any chat |
| 13 | Voter page | Verify, pick, confirm with explorer link | Copilot or any chat |
| 14 | Results page, auto-refresh, explorer links, supply proof | Live tally updates | Copilot or any chat |
| 15 | Cancelled status with reason; live vs hidden tally setting | Both visible in UI | Any chat |
| 16 | Dry run with 5 fake voters | Full flow passes; bugs logged | You + chat |
| 17 | README, public repo cleanup | Anyone can run it | Claude or any chat |
| 18 | Backup demo video | Recorded | You |
| 19 | Pitch deck and judge Q&A | Rehearsed | Claude |
| 20 | Submit early | Submission confirmed | You |

Stretch (only if time remains): Anchor program (learn with AI help), shuffled batch ballots, accessibility, multisig.

### Priority if time runs short
Tasks 1-8, 12-14 and 16-20 are the demo. Tasks 9-11 can be simplified. Task 15 and all stretch items are optional.

---
## 8. Update (session_010): status and next steps (2026-11-28)

### 8.1 Task status (from the repo review)
| Tasks | Status | Notes |
|---|---|---|
| 1-3 | Done | Repo, context files, .gitignore, devnet connection; `npm run check:balance` verified |
| 4-8 | Code written, not yet run on devnet | `scripts/token-voting.ts` (setup, vote, tally); lint, build and help pass |
| 9-11 | Code written, partly tested | `server.ts`; isolated smoke test passed (admin auth, create election, CSV hashing, rate limits); lock, vote and results not yet run on-chain |
| 12-14 | Not started | `src/App.tsx` is an empty stub |
| 15 | Not started | No closed or cancelled status, no tally setting |
| 16-20 | Not started | Dry run, README (replaced in session_010), video, pitch, submit |

### 8.2 Do next, in this order
1. **Secrets (about 15 min).** Create a throwaway devnet relayer wallet (not a wallet you use for real funds), a new VOTER_HMAC_SECRET and a 32+ character ADMIN_API_TOKEN in `.env`. Fund the relayer at https://faucet.solana.com/ with 1-2 devnet SOL. Never zip, commit or paste `.env`. Done when `npm run backend` starts without errors.
2. **Prove the chain flow (1-2 hrs).** Run the manual test in 8.3 with 3 fake emails. If something fails, paste the exact error (never keys) into a fresh chat. Done when: lock completes, a vote confirms, results show 1 vote, supply is 3 and mint authority is revoked on the explorer.
3. **Reset helper (needs your approval).** Ask Copilot for `npm run reset:demo` that deletes `.solana/backend-state.json` and `.solana/token-voting-state.json`, so you can rehearse repeatedly.
4. **Frontend, one chat per page (Copilot).** 4a Admin page: token pasted at runtime and kept in memory only, create election, upload CSV, lock. 4b Voter page: email, code, pick candidate, confirmation with explorer link, clear "already voted" message. 4c Results page: poll `/results` every 3-5 seconds, show eligible count, total supply, per-candidate votes, explorer links and a "minting disabled" badge. Give each chat the endpoint table from ARCHITECTURE.md section 10 and the 5 context files.
5. **Decide and approve (your call, since AI_Starter forbids unrequested features).** A) `DEMO_MODE` that shows the one-time code on the page, clearly labelled, so judges and the video can see it. B) A close election and cancel (with public reason) endpoint. C) Live-or-hidden tally setting. At minimum do A and B.
6. **Dry run with 5 fake voters (Task 16).** Include a repeat-vote attempt and log any bugs.
7. **Repo cleanup.** Make sure `.env`, `node_modules`, `dist` and `.solana` are never shared. Rotate any secret that was ever in a zip or chat. Then make the repo public.
8. **Backup demo video.** Record as soon as the flow works, before polishing.
9. **Pitch deck and judge Q&A** (use Claude), including the honest limits in section 4 above.
10. **Submit early.** Confirm the exact deadline and time zone now.

### 8.3 Manual end-to-end test (curl)
Replace `<ADMIN_API_TOKEN>` and `<ID>`. On Windows PowerShell use `curl.exe`. Put request bodies in small files to avoid quoting problems. Do not paste your real token into any AI chat. The request times below must be strict UTC ISO timestamps; in demo mode each registration and voting window must be at least one minute, and in normal mode each must be at least one hour.

Files to create:
- `create.json`: `{"name":"Demo Election","candidates":["Alice","Bob"],"registrationOpensAt":"<UTC>","registrationClosesAt":"<UTC>","votingOpensAt":"<UTC>","votingClosesAt":"<UTC>","tallyVisibility":"live"}`
- `voters.csv`: first line `email`, then five fake addresses such as `v1@example.test` through `v5@example.test` (one per line)

Steps (backend running with `npm run backend`):
1. Create the election with its four increasing UTC schedule instants and tally setting; note the returned `id`.
2. During the registration window, upload the five fake voters with the CSV command above. Do not use real voter addresses.
3. Wait for registration close. The backend freezes the list and starts on-chain setup automatically; poll `GET /api/elections/<ID>` until `setupStatus` is `complete` and status is `voting`.
4. During voting, request a code, verify it, and vote. `DEMO_MODE=true` returns a clearly labelled demo code; non-demo mode uses the configured email provider.
5. Confirm the results endpoint and attempt a second vote from the same voter. Live results are visible during voting; `after_close` results remain hidden until the scheduled close.
6. If testing an extension, POST `/api/elections/<ID>/extensions` with a later `votingClosesAt` UTC timestamp and a reason before the current deadline. Maximum three extensions and 72 total added hours.

The lifecycle scheduler runs every 15 seconds. The five-voter manual flow writes setup and vote transactions to devnet. `npm run test:e2e` also writes to devnet and must not be used as a local-only test.

### 8.4 Demo-day notes
- The repeat-vote refusal appears at verification (the voter is already marked as voted); the token transfer would also fail because the voter holds 0 tokens.
- Show the backend terminal for the demo code unless DEMO_MODE is approved and built.
- Keep to 5-10 fake voters and show a loading state while automatic on-chain setup runs.
- Say the honest limits out loud: backend is a trust point, votes are pseudonymous, devnet prototype with fake data.
