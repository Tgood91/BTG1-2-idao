BTG DAO
This is the on-chain governance system for BTG. In plain terms: it's a set of rules, written into smart contracts, that let token holders vote on decisions — and it has one twist. Voting power isn't just about how many tokens you hold. It's also boosted by a wallet's Bushido Virtue Score, an on-chain reputation record built up from real trading activity and scored across eight traditional virtues.
What's in this repo
Four pieces work together: two foundation layers, a registry that builds reputation from trades, and the voting engine that uses it.
BTG1 — the foundation
The base rulebook every DAO here follows: how funds move in and out, how permissions are granted, how the DAO's basic settings get updated. Nothing about virtues yet — just the plumbing.
BTG2 — the virtue layer
Builds directly on top of BTG1 and adds one new idea: every wallet has a Bushido Virtue Score, tracked across eight virtues:
Virtue
Japanese
Meaning
Righteousness
Gi
Justice / doing what's right
Courage
Yu
Heroic courage
Benevolence
Jin
Compassion
Respect
Rei
Politeness
Honesty
Makoto
Sincerity
Honour
Meiyo
Reputation, honour
Duty
Chugi
Loyalty
Self-Control
Jisei
Discipline
Virtue Audit Registry — where scores actually get built
BTG2 defines what a virtue score looks like; this contract is what actually creates one. Every time someone swaps tokens through the Bushido Trading Protocol, the trade gets scored across five of the eight virtues and permanently logged here. Those scores then accumulate onto the wallet's running total:
Comes from trading
Comes from elsewhere
Righteousness (Gi)
Honour (Meiyo)
Courage (Yu)
Duty (Chugi)
Benevolence (Jin)
Self-Control (Jisei)
Respect (Rei)

Honesty (Makoto)

The other three virtues aren't trade-related — they're set separately, for example based on governance participation. Anyone can look up a wallet's full trade history and score breakdown; nothing here is hidden.
MyGovernance — the voting engine
Where actual votes happen. Built from a well-established, widely-used open-source voting toolkit (OpenZeppelin), configured like this:
A short delay (about an hour) after a proposal is submitted before voting opens
A 7-day voting window (timed in seconds, so block speed doesn't matter)
A 4% quorum: at least 4% of the token supply must take part for a result to count
No minimum token holding required to submit a proposal
A safety delay after a vote passes, before the change can actually go into effect — giving the community a window to notice and react
How a trade turns into voting power
This is the full loop, start to finish:
Someone swaps tokens through the trading dashboard
The swap is scored across five virtues (execution quality, conviction, liquidity depth, slippage adherence, token transparency)
Those scores are sent to the Virtue Audit Registry, logged permanently, and added onto the wallet's running virtue total
When it's time to vote, MyGovernance reads that wallet's total and adds a voting bonus on top of their normal token balance:
Every 100 combined virtue points adds 1% extra voting weight
That bonus is capped at +100% — virtue can at most double your voting power, never more
A wallet with zero tokens gets no bonus either way — virtue boosts a vote, it doesn't create one out of thin air
So two wallets holding the same number of tokens can end up with different amounts of voting power, depending on their track record.
How a proposal actually moves through the system
Someone submits a proposal
After the short delay, voting opens for about a week
Everyone's vote is weighted by tokens held, plus their virtue bonus
If it passes, it goes into a holding period (the safety delay)
Once that holding period ends, anyone can trigger the change to actually happen
Trust & security notes
Only one designated address can write virtue scores. The Virtue Audit Registry restricts trade-logging and score updates to a "recorder" role — meant to be the trusted service that actually calculates scores from real trade data, never the trader themselves. That's what stops a wallet from just handing itself a perfect score.
That recorder address needs real protection. Whoever controls it can shape everyone's voting power, so it should sit behind something more robust than a single private key long-term — a multisig, for instance — even though the contract itself doesn't enforce that.
What this is built with
Solidity 0.8.20, used consistently across all files
OpenZeppelin's governance toolkit (Governor + extensions) — a widely-used, security-audited set of building blocks for DAOs, rather than writing voting logic from scratch
OpenZeppelin's AccessControl — powers the recorder-role permission system in the Virtue Audit Registry
A governance token that tracks voting history (so past balances can be checked fairly): WRunes (WrappedRunesVotes, token name "Wrapped Runes"), a 1:1 wrapper of Runes on Base (0x68E63f682AB383A9132317349125fF7618C96e01). Runes itself doesn't track votes, so holders deposit Runes to get WRunes, delegate them (to themselves or someone else) to activate their votes, and can swap back to Runes at any time
A timelock — the mechanism behind the safety delay mentioned above
Compiled contracts
build/ holds the ABI and bytecode for WrappedRunesVotes, VirtueAuditRegistry, MyGovernance and OpenZeppelin's TimelockController, ready to deploy on Base. They were compiled with solc 0.8.24, OpenZeppelin Contracts 5.1.0, optimizer on (200 runs), EVM version cancun and viaIR on (VirtueAuditRegistry's recordTrade has too many parameters for the default pipeline). Use the same settings when verifying on an explorer.
Deployment order (all on Base)
The easiest way is deploy/base-mainnet/index.html, opened in your wallet's browser at https://raw.githack.com/Tgood91/BTG1-2-idao/main/deploy/base-mainnet/index.html. It deploys the real contracts from build/ (nothing marked mock or test) and leaves the deploying wallet with no admin role. It refuses the faucet wallet (its key lives on a server) and refuses a registry owner equal to the deploying wallet. Steps:
1. Deploy WrappedRunesVotes (WRunes, no constructor arguments; it is fixed to Runes), the Virtue Audit Registry, a TimelockController (delay of your choice, 48 hours by default) and MyGovernance (WRunes, timelock, registry)
2. Give MyGovernance the timelock's proposer and canceller roles (anyone may execute), then the deploying wallet renounces its timelock admin role, so only governance can change the timelock
3. Grant the registry's admin role to its owner (a Safe) and the recorder role to the scoring service, then the deploying wallet renounces both registry roles
4. Read everything back and show a checklist
Testing on a testnet (Monad testnet by default)
test/ holds testnet-only contracts: MockRunes (tRUNES, a free-mint stand-in for Runes), WrappedRunesVotesTest (the vote wrapper, token name "Test Wrapped Runes", symbol TWRunes, pointed at MockRunes) and MyGovernanceTest (MyGovernance with a 60 s voting delay and 5 min voting). test/testnet/index.html deploys them with your own wallet and runs one proposal end to end: deploy, wrap and delegate, record a scored trade, check votes (token votes plus the virtue bonus), propose, vote, queue, execute. Your wallet only signs and sends; gas, reads and confirmations go through the chain's public RPC. Open https://raw.githack.com/Tgood91/BTG1-2-idao/main/test/testnet/index.html in your wallet's browser (Monad testnet, chain 10143), or add ?chain=base-sepolia for Base Sepolia. Never deploy the test contracts to mainnet.
License
BTG1 and BTG2 carry an AGPL-3.0-or-later license, inherited from the Aragon framework they're adapted from. MyGovernance and the Virtue Audit Registry are MIT licensed. Worth double-checking license compatibility before combining these with other code in the repo.On-chain governance for BTG. Voting power blends token balance with a Bushido Virtue Score earned from real trading activity across 8 virtues — trade well, gain more say.
Governance V1.1 and the rooms gauge (not yet deployed)
BushidoGovernanceV1_1 is a plain OpenZeppelin Governor: one WRune, one vote, no virtue bonus (that returns in V2, once virtue scores keep history). 1 day voting delay, 7 days voting, 4% quorum, proposal threshold set at deploy, and a timelock (2 days for a new one). Its EIP-712 name is "BushidoGovernance V1.1". MyGovernance is unchanged.
BushidoRoomsGauge is owned by that timelock. Each room is a gauge with a recipient; governance adds rooms, switches them on or off and changes recipients. Every week (an epoch), invokers — anyone with delegated WRunes — split their votes across rooms in basis points, and may re-vote during the week. Votes are read one second before the week starts, so moving WRunes mid-week adds nothing. Anyone can fund a week with Runes; when the week ends each room's recipient can claim its share (pot × room weight ÷ total weight). If nobody voted in a week, its pot can be rolled into the current one.
Foundry: forge build, forge test (needs npm install first for OpenZeppelin 5.1.0). Scripts: script/DeployGovernanceV1_1.s.sol and script/DeployRoomsGauge.s.sol (dry-run without --broadcast first). Wallet deploy page: deploy/base-mainnet-v1_1/index.html, which deploys both and hands the timelock admin role away.
Bushido Virtue Registry (not yet deployed)
bvs-registry/ is a separate project with its own build settings: signed trades, an honor score with weekly decay for idle traders, and honor-weighted votes on WRunes (0x4Eb63A8b02d0BDc538Ab78c5A3C3bDb0a25FcfBC on Base). MyGovernance does not read it yet. See bvs-registry/README.md.
