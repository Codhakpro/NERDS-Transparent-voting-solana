# PRD: Transparent Voting on Solana (working title)

Status: Draft v2 (updated 2026-11-28; latest facts in section 11) | Created: 2026-11-27 | Event: Dev3pack Solana university hackathon, 27-29 Nov 2026 (about 2 days of build time)

## 1. Problem
Election results are disputed everywhere, and many school and association elections in Nigeria have no transparent audit trail. People distrust the process, which leads to apathy. Elections in these settings are usually small, with a closed and known voter list.

## 2. Goal
- Hackathon: one election working end to end on Solana devnet, with a live public tally that anyone can verify on a Solana explorer.
- Beyond: a neutral, paid platform that schools and corporate organisations use to run verifiable elections.

## 3. Target users
- Electoral committees (university SUGs, secondary schools, departments).
- Corporate and association bodies (staff unions, cooperatives, professional bodies, estate or religious groups).
- Voters (students and members with a verified school or organisation email).
- Public observers (anyone who wants to check the count).

## 4. Scope

### In scope (hackathon MVP)
- Admin creates an election, adds candidates, uploads the eligible voter list.
- "Lock list" action before voting opens; total eligible voter count is published.
- Voter verifies with school email (or matric number) plus a second factor, then votes once.
- Public results page showing +1 per candidate in real time, with a "Verify on Solana Explorer" link.
- Voters do not need a crypto wallet or SOL; a server-side relayer pays the fees.
- Runs on Solana devnet using free test SOL.

### Out of scope (roadmap only)
- Zero-knowledge anonymous credentials.
- Multisig admin approval.
- Real OTP or school-portal integration (demo uses a one-time code).
- Accessibility features beyond a clean, simple UI; supervised voting desk; appeals flow.
- Security audit, mainnet launch, multi-election dashboards, white-labelling.

## 5. Key rules and decisions (from planning)
- Eligibility comes from the organisation's official list of registered students or members. The idea of "email must be under about 7 years old" is a rough backup filter only, and the age limit must be a setting per organisation.
- One verified email equals one voting credential. No double voting.
- The email-to-voter mapping stays off-chain. Raw matric numbers or emails are never written on-chain.
- The public tally shows only totals per candidate; no voter information is displayed.
- Live tally is a setting the organisation chooses (live, or hidden until voting closes). The demo shows it live.
- The organisation pays the platform. Contestants do not fund it (conflict of interest).

## 6. Business model
- Customer: the organisation (school, union, company).
- Charges: base setup fee plus a per-eligible-voter price, optional yearly plan, optional extras (branding, audit report, observer dashboard, support).
- Cost to the platform: network fees, account rent (recoverable by closing accounts after the election), hosting, email or SMS costs.
- Funding to start: Solana Foundation grants (via Superteam Nigeria), hackathon prizes, civic-tech grants, pilot sponsors.

## 7. Risks (summary; details in Build-Context-Memory.json)
- Blockchain is public: voter pseudonyms and votes could be linked if the secret mapping leaks.
- Small elections can leak privacy through timing of the live counter.
- Admin power over the voter list; disputes between committee and on-chain count.
- School emails can be weak or shared; people without devices or on no list need a fallback.
- Immutability: needs rules for cancelling or re-running an election.
- Hackathon timebox and possible Rust/Anchor skill gap.

## 8. Hackathon success criteria
- Live demo: create election, lock list, 3 or more test voters vote, a second vote by the same voter is rejected, tally updates live, explorer link works.
- Public GitHub repo, README, demo video, pitch deck, submitted before deadline.

## 9. Open questions
- Hackathon tracks, judging criteria and submission requirements (dashboard was behind login).
- Team members, roles, and Rust/Anchor experience.
- Final project name.
- Frontend framework choice.

---
## 10. Update (session_003): confirmed facts and resolved issues

### Confirmed by developer
- Hackathon has no specific judging criteria beyond integrating with Solana.
- Team has no experience with Rust or Anchor.
- Still open: exact submission deadline and time zone, team members and roles, final project name.

### Issue register (how each issue is treated)
| Issue | Treatment | When |
|---|---|---|
| Double voting | One token (or voter record) per eligible voter; second attempt fails | MVP |
| Website could mislead | Explorer links next to results, open-source code, show mint/program address | MVP |
| Admin power over list | Lock list, publish eligible count, public admin-action log; multisig later | MVP (basic), roadmap (multisig) |
| Disputes | Signed agreement that on-chain count is official; published rules; complaint window | Pitch slide now, real agreement at pilot |
| Mistakes / immutability | "Cancelled" status with public reason; cancel and re-run, never edit votes | MVP |
| Leaked secrets | Keys and secrets in environment variables, devnet keys only, never pasted into AI tools, .gitignore | MVP |
| Spam draining relayer wallet | Only verified voters can trigger a vote; rate limits | MVP |
| Weak or shared school emails | Verify at voting time; organisation registry is the source of truth; email age is a backup filter only | MVP (basic) |
| Live counter leaks votes in small elections | Organisation setting: live or hidden until close; minimum-voter threshold | MVP setting |
| Votes only pseudonymous; backend is a trust point | Disclose; stretch: shuffled batch ballots; later: zero-knowledge credentials, open source, decentralise | Stretch / roadmap |
| Network or server downtime | Retry, backup demo video, paper fallback for real elections | MVP (retry), real use (paper) |
| Accessibility, no device, not on list | Simple UI now; supervised voting desk and appeals later | Roadmap |
| Program upgrade authority | For real use, move to multisig or lock; publish holder | Roadmap |
| Coercion and vote-buying | Cannot be solved remotely; limit to low-stakes elections; disclose | Accepted |
| Fairness of voter list | Depends on organisation; partly mitigated by lock and published count | Accepted |
| Legal recognition and data protection (NDPA) | Organisation signs agreement; consent and minimal data; consult a lawyer before pilot | Before pilot |

### Conclusion
Viable as a hackathon prototype and plausibly for low-stakes organisational elections. Value is trust and visibility, not unbreakable security. Do not pitch as a replacement for official or national elections. The organisation pays; contestants never fund it.

---
## 11. Update (session_010): status of the build and what changed

### Confirmed
- Path B (SPL token voting in TypeScript) is the build path (confirmed by the developer in session_006). Anchor is stretch only.
- Hackathon has no specific judging criteria beyond integrating with Solana; team has no Rust or Anchor experience.
- Still open: exact submission deadline and time zone, team members and roles, final project name.

### In-scope items: status (reviewed from the repo, 2026-11-28)
| MVP item | Status |
|---|---|
| Admin creates election and candidates | Backend API done; no admin page yet |
| Upload eligible voter list | Backend API done (CSV with an `email` header; stored only as keyed hashes) |
| Lock list and publish eligible count | Backend API done; locking runs the on-chain setup (mint, accounts, 1 token each, mint authority revoked) |
| Voter verification (email plus one-time code) | Backend API done; demo code prints in the server console only |
| Vote once | Backend API and token transfer code done; NOT yet run on devnet |
| Public results with explorer links | Results API done (verifies supply and revoked mint authority); no results page yet |
| No wallet for voters, relayer pays fees | Done in code |
| Devnet only | Enforced in code (genesis hash check) |
| Frontend (admin, voter, results pages) | Not started (src/App.tsx is an empty stub) |

### Planned in this PRD but not yet built
- Election `closed` and `cancelled` status with a public reason.
- Live-or-hidden tally setting and minimum-voter threshold.
- Public admin-action log.
- Support for more than one election at a time (the demo supports one).

### Additional risks found in review
- A `.env` with real keys was shared inside a zip. Use a throwaway devnet relayer wallet, rotate secrets, never share `.env`.
- The keyed-hash secret (VOTER_HMAC_SECRET) is also the root for every voter's key. Whoever holds it can link voters to votes and move unspent tokens. This is the backend trust point already disclosed.
- The demo needs a way for judges to see the one-time code (terminal on screen, or a clearly labelled demo mode, which needs developer approval).
- Setup is sequential and slow for large lists; keep the demo to 5-10 fake voters.
