# Bushido Virtue Registry (BVS) on Base

Records signed trades, turns them into an honor score, and weights WRunes votes by honor. Not deployed yet, and not
independently audited.

| Role | Address on Base |
|---|---|
| Registry, once deployed with `build/safe-deploy-registry.json` | `0xA88Bb57A9Eba0A977f1Ec884a55C091E7Ec2aaBA` |
| Admin and recorder (Safe v1.5.0, 1-of-2 on 2026-12-31) | `0x2c46cb71717134E44095b68Da7437E9ba06342C5` |
| Recorder (EIP-7702 wallet) | `0x4DC07B1c2167CC1aAAa75424b3229Bc55C6186f8` |
| Voting token, WRunes (supply 0 on 2026-12-31) | `0x4Eb63A8b02d0BDc538Ab78c5A3C3bDb0a25FcfBC` |
| Runes, wrapped 1:1 by WRunes | `0x68E63f682AB383A9132317349125fF7618C96e01` |

## Rules

- **Honor:** the average of five 0-10 virtues, times 10. Across trades it is a running mean. 9,8,8,9,10 gives 88.
- **Decay:** 1 honor point (of 100) per full 7 days since the last recorded trade, down to 0. It is counted from the
  trader's own last trade, not from the rooms gauge's epochs. This is a constant: it cannot be changed after deployment.
- **Patience:** decay only penalizes being idle now. The next recorded trade ends it, and the average of all trades is what
  counts, so one good trade a month keeps honor at 84-88 instead of wearing it down.
- **Votes:** `tokens * (1 + honor / 100)`, at most 2.0x. 1,000 WRunes at honor 88 is 1,880 votes. `getPastVotes` reads both
  tokens and honor at the snapshot. Holders must wrap Runes and delegate, even to themselves, before votes count.
- **Trades:** need an EIP-712 signature from any one recorder (a key, a Safe, or an EIP-7702 wallet), the trader's next nonce
  and a deadline. A source transaction is scored once per trader. Anyone may submit the signed trade.

The Safe adds and removes recorders with `grantRole` and `revokeRole`.

## Known risks

- Any single recorder signature decides honor, so one key can give a trader up to 2.0x.
- One small perfect trade is enough for 2.0x. There is no minimum trade size or count.
- One trade also ends any idle penalty, however long. Recorders should only sign trades worth scoring.
- Votes delegated to a high-honor account get that account's multiplier.

## Tests

```bash
npm ci
npm test            # the new registry, plus what the older contracts do against the same spec
npm run test:fork   # the live Safe, Runes and WRunes on a local fork of Base; sends nothing
npm run test:fuzz   # Foundry, 50,000 runs per test, about a minute
```

## Deploy

**One button:** open `deploy/index.html` in the browser inside the wallet app, with the Safe owner
`0xBA397fAae1D5Fe10C0356f2e585bef34577ab111` connected:
https://raw.githack.com/Tgood91/BTG1-2-idao/main/bvs-registry/deploy/index.html. The page simulates first, refuses if the
address would differ, and checks the live contract afterwards. The signing wallet gets no rights: the Safe is the admin.

**Or from the Safe:**

1. In the Safe app, open Transaction Builder and load `build/safe-deploy-registry.json`. Or turn on Custom data and
   paste `build/safe-custom-data.txt`. `build/registry-abi.json` is for using the registry once it is deployed.
2. Check that it is one call to the CREATE2 factory `0x4e59b44847b379578588920cA78FbF26c0B4956C` with value 0. Simulate, sign.
3. Verify on Basescan as Standard-Json-Input, compiler v0.8.24+commit.e11b9ed9, with `build/standard-input.json` and
   `build/constructor-args.txt`.

`npm run deploy:safe` rebuilds those files and rehearses the transaction through the live Safe on a fork. It stops if the
compiler version or the resulting address changes. Build settings: solc 0.8.24, Shanghai, optimizer 50,000 runs.

`contracts/monad-v1/` is the source of the first registry, deployed on Monad. It is here only for the comparison tests.
