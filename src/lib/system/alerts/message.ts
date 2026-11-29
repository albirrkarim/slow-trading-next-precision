/**
 * The notification a manual alert sends: what turned true, the suggested
 * plan, and a link that opens /live with that plan drawn. Pure; no I/O.
 */
import type {
  ManualAlertEvaluation,
  ManualAlertResolvedPlan,
  ManualAlertRule,
} from "./types";

/** A price with six significant digits and no trailing zeros. */
function formatPrice(value: number): string {
  return String(Number(value.toPrecision(6)));
}

/**
 * `/live` address that selects the coin and draws the suggested plan.
 * Relative when the site address is unknown.
 */
function link(params: {
  origin?: string;
  symbol: string;
  /** Price when the alert fired — the drawn plan's entry. */
  price: number;
  plan?: ManualAlertResolvedPlan;
}): string {
  const query = new URLSearchParams({ symbol: params.symbol });
  const { plan } = params;
  if (plan) {
    query.set("dir", plan.dir);
    query.set("entry", formatPrice(params.price));
    if (plan.tp !== undefined) query.set("tp", formatPrice(plan.tp));
    if (plan.sl !== undefined) query.set("sl", formatPrice(plan.sl));
    if (plan.expH !== undefined) query.set("expH", String(plan.expH));
  }
  return `${params.origin ?? ""}/live?${query.toString()}`;
}

/** "LONG · TP 76.1 · SL 71.2 · timeout 24h" */
function describePlan(plan: ManualAlertResolvedPlan): string {
  return [
    plan.dir,
    plan.tp !== undefined && `TP ${formatPrice(plan.tp)}`,
    plan.sl !== undefined && `SL ${formatPrice(plan.sl)}`,
    plan.expH !== undefined && `timeout ${plan.expH}h`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Title and body of one alert notification. */
function build(params: {
  rule: ManualAlertRule;
  price: number;
  evaluation: ManualAlertEvaluation;
  plan?: ManualAlertResolvedPlan;
  origin?: string;
}): { title: string; message: string } {
  const { evaluation, plan, price, rule } = params;
  return {
    message: [
      `Rule: ${rule.name}`,
      `Price: ${formatPrice(price)}`,
      ...evaluation.parts.map((part) => `${part.met ? "✓" : "·"} ${part.text}`),
      plan && `Plan: ${describePlan(plan)}`,
      `Chart: ${link({ origin: params.origin, plan, price, symbol: rule.symbol })}`,
      "This is only an alert. Nothing was opened.",
    ]
      .filter(Boolean)
      .join("\n"),
    title: `[ALERT] ${rule.symbol}${plan ? ` ${plan.dir}` : ""} · ${rule.name}`,
  };
}

const alertMessage = { build, describePlan, formatPrice, link } as const;

export default alertMessage;
