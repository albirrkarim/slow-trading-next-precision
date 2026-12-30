import fs from "fs-extra";
import path from "path";
import { jsonFile } from "@/lib/system/storage";
import {
  isProfileMetricId,
  PROFILE_DESC_MAX_LENGTH,
  PROFILE_WEIGHT_MAX,
} from "./leaves";
import type { LeaderboardProfile } from "./types";

/** Profiles live beside the per-entry files: storage/leaderboards/profiles.json. */
function filePath(): string {
  return path.join(
    process.env.BACKTEST_LEADERBOARDS_DIR?.trim() ||
      path.resolve("storage/leaderboards"),
    "profiles.json",
  );
}

/**
 * Built-in profiles — written on first list so users can edit or delete them.
 * Daily Income targets the "profit every day" goal: frequent closed trades,
 * high hit rate, smooth monthly compounding, and no dead months.
 */
const SEED_PROFILES: LeaderboardProfile[] = [
  {
    name: "Daily Income",
    t: 0,
    weights: {
      "leaderboard.sharpeRatio": 0.3,
      "leaderboard.tradesPerDay": 0.3,
      "leaderboard.winRate": 0.2,
      "leaderboard.monthlyGain.min": 0.2,
    },
  },
];

function isProfile(value: unknown): value is LeaderboardProfile {
  const profile = value as LeaderboardProfile | null;
  return (
    typeof profile === "object" &&
    profile !== null &&
    typeof profile.name === "string" &&
    profile.name.trim() !== "" &&
    typeof profile.weights === "object" &&
    profile.weights !== null
  );
}

/**
 * Validates a profile for upsert: a non-empty name plus at least one weight
 * over known metric leaf ids with finite |weight| ≤ 10, and an optional
 * description of at most 300 characters.
 */
function validate(
  profile: unknown,
): { error?: string; profile?: LeaderboardProfile } {
  if (!isProfile(profile)) {
    return {
      error: 'Profile must be { name: string, weights: { "<leafId>": number } }.',
    };
  }
  const name = profile.name.trim();
  if (name.length === 0 || name.length > 64) {
    return { error: "Profile name must be 1-64 characters." };
  }
  const rawDesc: unknown = profile.desc;
  const desc = typeof rawDesc === "string" ? rawDesc.trim() : "";
  if (desc.length > PROFILE_DESC_MAX_LENGTH) {
    return {
      error: `Profile description must be at most ${PROFILE_DESC_MAX_LENGTH} characters.`,
    };
  }
  const entries = Object.entries(profile.weights);
  if (entries.length === 0) {
    return { error: "Profile must weight at least one metric." };
  }
  const weights: Record<string, number> = {};
  for (const [id, raw] of entries) {
    const weight = Number(raw);
    if (!isProfileMetricId(id)) {
      return { error: `Unknown metric leaf "${id}".` };
    }
    if (!Number.isFinite(weight) || Math.abs(weight) > PROFILE_WEIGHT_MAX) {
      return {
        error: `Weight for "${id}" must be a finite number within ±${PROFILE_WEIGHT_MAX}.`,
      };
    }
    weights[id] = weight;
  }
  return {
    profile: { name, ...(desc ? { desc } : {}), t: Date.now(), weights },
  };
}

/** Lists saved profiles, seeding the defaults when the file does not exist. */
async function list(): Promise<LeaderboardProfile[]> {
  const file = filePath();
  if (!(await fs.pathExists(file))) {
    await jsonFile.write.atomic(file, { profiles: SEED_PROFILES });
    return [...SEED_PROFILES];
  }
  try {
    const parsed = (await fs.readJson(file)) as { profiles?: unknown };
    return Array.isArray(parsed.profiles)
      ? parsed.profiles.filter(isProfile)
      : [];
  } catch {
    return [];
  }
}

/** Index of the profile with this name (case-insensitive), or -1. */
function indexOfName(profiles: LeaderboardProfile[], name: string): number {
  const key = name.trim().toLowerCase();
  return profiles.findIndex((profile) => profile.name.toLowerCase() === key);
}

/**
 * Upserts a profile by name (case-insensitive match). `from` renames: the
 * profile saved under that name is replaced in place by the new one, and the
 * save is refused when the new name belongs to another profile.
 */
async function save(
  profile: unknown,
  from?: string,
): Promise<{ error?: string; profile?: LeaderboardProfile }> {
  const result = validate(profile);
  if (!result.profile) return result;
  const profiles = await list();
  const index = indexOfName(profiles, result.profile.name);
  const fromIndex = from ? indexOfName(profiles, from) : -1;
  if (fromIndex >= 0 && fromIndex !== index) {
    if (index >= 0) {
      return {
        error: `A profile named "${profiles[index].name}" already exists.`,
      };
    }
    profiles[fromIndex] = result.profile;
  } else if (index >= 0) profiles[index] = result.profile;
  else profiles.push(result.profile);
  await jsonFile.write.atomic(filePath(), { profiles });
  return result;
}

/** Deletes a profile by name (case-insensitive); false when not found. */
async function remove(name: string): Promise<boolean> {
  const profiles = await list();
  const remaining = profiles.filter(
    (profile) => profile.name.toLowerCase() !== name.trim().toLowerCase(),
  );
  if (remaining.length === profiles.length) return false;
  await jsonFile.write.atomic(filePath(), { profiles: remaining });
  return true;
}

const leaderboardProfiles = {
  filePath,
  list,
  remove,
  save,
} as const;

export default leaderboardProfiles;
