# DEV_PLAN: Transparent Voting on Solana (working title)

Status: Draft v1 | 2026-11-27 (hackathon runs 27-29 Nov 2026)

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
- "Lock list" button and published eligible voter count
- Rejected double vote shown live
- Slide on how disputes are handled
- Backup demo video in case of Wi-Fi or devnet problems

### Roadmap-only (mention in pitch, do not build now)
Multisig, zero-knowledge credentials, accessibility features, supervised voting desk, appeals flow, audit.

## 2. Demo script
1. Create election, add 2-3 candidates, add test voters (fake accounts only, never real student data).
2. Lock the list; show the published eligible count.
3. Open voting; 3 voters vote; tally moves live.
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
