import { describe, expect, it } from "vitest";

import runtimeAccounts from "@/lib/system/runtime/accounts";
import leverageLimit from "@/lib/system/trading/leverage-limit";

// PROD:ACCOUNT_LEVERAGE_CAP — an account says whether it is a sub-account
// and may carry the exchange's own leverage ceiling.

describe("account leverage cap", () => {
  it("keeps the sub-account flag and a usable cap when accounts are saved", () => {
    const [sub, main, odd] = runtimeAccounts.normalize({
      accounts: [
        { leverageCap: 20, name: "Second", slug: "second", subAccount: true },
        { name: "Main", slug: "main" },
        { leverageCap: 500, name: "Odd", slug: "odd", subAccount: "yes" },
      ],
    });
    expect(sub).toMatchObject({ leverageCap: 20, subAccount: true });
    // A main account stores neither field; an unusable cap or flag is dropped.
    expect(main).not.toHaveProperty("subAccount");
    expect(main).not.toHaveProperty("leverageCap");
    expect(odd).not.toHaveProperty("subAccount");
    expect(odd).not.toHaveProperty("leverageCap");
  });

  it("caps a sub-account at 5× unless the account names its own ceiling", () => {
    expect(leverageLimit.account.cap(undefined)).toBeUndefined();
    expect(leverageLimit.account.cap({})).toBeUndefined();
    expect(leverageLimit.account.cap({ subAccount: true })).toBe(5);
    expect(leverageLimit.account.cap({ leverageCap: 20 })).toBe(20);
    expect(leverageLimit.account.cap({ leverageCap: 50, subAccount: true })).toBe(50);
  });

  it("takes the lower of the coin's limit and the account's ceiling", () => {
    const tiers = [
      { from: 0, max: 75, to: 5_000 },
      { from: 5_000, max: 50, to: 25_000 },
    ];
    const limit = (account: { subAccount?: boolean; leverageCap?: number } | undefined, marginUsdt = 10) =>
      leverageLimit.limitFor({ account, marginUsdt, tiers });
    expect(limit(undefined)).toEqual({ by: "coin", max: 75 });
    expect(limit({ subAccount: true })).toEqual({ by: "account", max: 5 });
    // A ceiling above the coin's own limit changes nothing.
    expect(limit({ leverageCap: 100 })).toEqual({ by: "coin", max: 75 });
    // Without the coin's tiers the account's ceiling is still known.
    expect(leverageLimit.limitFor({ account: { subAccount: true }, marginUsdt: 10, tiers: [] })).toEqual({ by: "account", max: 5 });
    expect(leverageLimit.limitFor({ account: undefined, marginUsdt: 10, tiers: [] })).toBeUndefined();
  });
});
