import type { RuntimeMcpInputSchema } from "./types";

/** Shown first in every write tool's description. */
const WRITE_TOOL_NOTICE =
  "WRITE TOOL: Before calling this tool, show the user a draft of exactly what will change and ask for confirmation.";

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Builds a tool input schema: a flat object that rejects unknown arguments. */
function object(
  properties: RuntimeMcpInputSchema["properties"] = {},
  required: string[] = [],
): RuntimeMcpInputSchema {
  return { additionalProperties: false, properties, required, type: "object" };
}

/**
 * `mode` argument shared by every tool that reads one trading mode. `note`
 * adds what live and sandbox mean for that tool.
 */
function mode(subject: string, note = "", fallback: "active" | "live" = "active") {
  return {
    description:
      `${subject} mode. active uses the mode the engine is trading in` +
      `${note ? `; ${note}` : "."} Defaults to ${fallback}.`,
    enum: ["active", "live", "sandbox"],
    type: "string",
  };
}

/** Inclusive UTC calendar-date argument, YYYY-MM-DD. */
function day(description: string) {
  return { description: `${description} Inclusive UTC date, YYYY-MM-DD.`, type: "string" };
}

/** True for a real UTC calendar date written as YYYY-MM-DD. */
function isDay(value: unknown): value is string {
  return (
    typeof value === "string" &&
    DAY_PATTERN.test(value) &&
    new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value
  );
}

/** JSON type name of a value, as input schemas spell it. */
function typeOf(value: unknown): string {
  if (Array.isArray(value)) return "array";
  if (value === null) return "null";
  return typeof value;
}

/**
 * Checks arguments against a tool's input schema: unknown names, missing
 * required ones, wrong JSON types, and values outside an enum. Nested
 * objects and array items are the handler's to check. Throws the first
 * problem as a message the caller can act on.
 */
function validate(
  schema: RuntimeMcpInputSchema,
  args: Record<string, unknown>,
): void {
  for (const name of Object.keys(args)) {
    if (!Object.hasOwn(schema.properties, name)) {
      const known = Object.keys(schema.properties);
      throw new Error(
        `Unknown argument "${name}". ` +
          (known.length ? `Expected: ${known.join(", ")}.` : "This tool takes no arguments."),
      );
    }
  }
  for (const name of schema.required) {
    if (args[name] === undefined || args[name] === null) {
      throw new Error(`Missing required argument "${name}".`);
    }
  }
  for (const [name, value] of Object.entries(args)) {
    if (value === undefined || value === null) continue;
    const property = schema.properties[name];
    const expected = property.type;
    if (typeof expected === "string" && typeOf(value) !== expected) {
      // JSON has one number type; "integer" still arrives as a number.
      const integerOk = expected === "integer" && Number.isInteger(value);
      if (!integerOk) {
        throw new Error(`Argument "${name}" must be ${expected}, got ${typeOf(value)}.`);
      }
    }
    if (Array.isArray(property.enum) && !property.enum.includes(value)) {
      throw new Error(`Argument "${name}" must be one of: ${property.enum.join(", ")}.`);
    }
  }
}

/** Grouped helpers for declaring and checking tool input schemas. */
const mcpSchema = {
  WRITE_TOOL_NOTICE,
  day,
  isDay,
  mode,
  object,
  validate,
} as const;

export default mcpSchema;
