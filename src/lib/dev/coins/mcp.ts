import mcpSchema from "@/lib/system/mcp/schema";
import type { RuntimeMcpTool } from "@/lib/system/mcp/types";

import { coinMetadataSync } from "./tag-sync";
import type { CoinTagState } from "./tag-types";
import coinTags from "./tags";

type Args = Record<string, unknown>;

/** The tag state narrowed to one coin; the whole state when no symbol is given. */
function pickCoinMetadata(state: CoinTagState, symbol?: string) {
  const normalizedSymbol = symbol?.trim().toUpperCase().replace(/_?USDT$/, "");
  if (!normalizedSymbol) return state;

  return {
    coinDescriptions: state.coinDescriptions[normalizedSymbol]
      ? { [normalizedSymbol]: state.coinDescriptions[normalizedSymbol] }
      : {},
    coinTags: {
      [normalizedSymbol]: state.coinTags[normalizedSymbol] ?? [],
    },
    tags: state.tags,
  };
}

/** Sends the changed tag state to peer instances without holding up the reply. */
function synced(state: CoinTagState): CoinTagState {
  void coinMetadataSync.broadcast(state);
  return state;
}

function createTag(args: Args) {
  return synced(
    coinTags.create(
      String(args.text ?? ""),
      String(args.color ?? ""),
      String(args.description ?? ""),
      Object.hasOwn(args, "filters") ? args.filters : undefined,
    ),
  );
}

function updateTag(args: Args) {
  return synced(
    coinTags.update(
      Number(args.tagId),
      String(args.text ?? ""),
      String(args.color ?? ""),
      String(args.description ?? ""),
      Object.hasOwn(args, "filters") ? args.filters : undefined,
    ),
  );
}

function deleteTag(args: Args) {
  return synced(coinTags.delete(Number(args.tagId)));
}

function updateCoinMetadata(args: Args) {
  const symbol = String(args.symbol ?? "");
  let state = coinTags.list();
  if (Object.hasOwn(args, "description")) {
    state = coinTags.setDescription(symbol, String(args.description ?? ""));
  }
  if (Object.hasOwn(args, "tags")) {
    const tagTexts = Array.isArray(args.tags) ? args.tags.map(String) : [];
    state = coinTags.set(symbol, tagTexts);
  }
  return pickCoinMetadata(synced(state), symbol);
}

async function broadcastCoinMetadata(args: Args) {
  const peers = Array.isArray(args.peers)
    ? args.peers.map(String)
    : coinMetadataSync.manualPeers;
  return {
    peers,
    results: await coinMetadataSync.broadcastToPeers(coinTags.list(), peers),
  };
}

/** Coin tag and coin metadata tools. */
const tools: RuntimeMcpTool[] = [
  {
    name: "tags_list",
    description:
      "List reusable coin tags, their descriptions, filter JSON, and assigned coin symbols.",
    permissions: ["tags.read"],
    readOnly: true,
    inputSchema: mcpSchema.object({}),
    handler: () => coinTags.list(),
  },
  {
    name: "tags_create",
    description: `${mcpSchema.WRITE_TOOL_NOTICE} Create one reusable coin tag.`,
    permissions: ["tags.write"],
    inputSchema: mcpSchema.object(
      {
        text: { type: "string", description: "Tag name." },
        color: { type: "string", description: "Hex color, for example #00ff00." },
        description: { type: "string", description: "Optional tag description." },
        filters: {
          type: ["object", "null"],
          description: "Optional coin filter JSON stored on the tag.",
        },
      },
      ["text", "color"],
    ),
    handler: ({ args }) => createTag(args),
  },
  {
    name: "tags_update",
    description: `${mcpSchema.WRITE_TOOL_NOTICE} Update one reusable coin tag, including its optional filters JSON.`,
    permissions: ["tags.write"],
    inputSchema: mcpSchema.object(
      {
        tagId: { type: "number", description: "Existing tag id." },
        text: { type: "string", description: "Tag name." },
        color: { type: "string", description: "Hex color, for example #00ff00." },
        description: { type: "string", description: "Optional tag description." },
        filters: {
          type: ["object", "null"],
          description: "Optional coin filter JSON stored on the tag.",
        },
      },
      ["tagId", "text", "color"],
    ),
    handler: ({ args }) => updateTag(args),
  },
  {
    name: "tags_delete",
    description: `${mcpSchema.WRITE_TOOL_NOTICE} Delete one reusable coin tag and all coin attachments for it.`,
    permissions: ["tags.write"],
    inputSchema: mcpSchema.object(
      {
        tagId: { type: "number", description: "Existing tag id." },
      },
      ["tagId"],
    ),
    handler: ({ args }) => deleteTag(args),
  },
  {
    name: "coin_metadata_get",
    description:
      "Read coin descriptions and tag attachments. Pass a symbol to return only one coin.",
    permissions: ["coin_metadata.read"],
    readOnly: true,
    inputSchema: mcpSchema.object({
      symbol: {
        type: "string",
        description: "Optional coin symbol, for example BTC.",
      },
    }),
    handler: ({ args }) => pickCoinMetadata(coinTags.list(), String(args.symbol ?? "")),
  },
  {
    name: "coin_metadata_update",
    description: `${mcpSchema.WRITE_TOOL_NOTICE} Update one coin description and/or replace its attached tags. This auto-broadcasts through the current coin metadata sync behavior.`,
    permissions: ["coin_metadata.write"],
    inputSchema: mcpSchema.object(
      {
        symbol: { type: "string", description: "Coin symbol, for example BTC." },
        description: {
          type: "string",
          description: "Optional description. Empty string clears it.",
        },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Optional replacement tag names for this coin.",
        },
      },
      ["symbol"],
    ),
    handler: ({ args }) => updateCoinMetadata(args),
  },
  {
    name: "coin_metadata_broadcast",
    description:
      "Manually broadcast the current coin metadata state to configured/manual peer instances.",
    permissions: ["coin_metadata.broadcast"],
    inputSchema: mcpSchema.object({
      peers: {
        type: "array",
        items: { type: "string" },
        description:
          "Optional peer origins. Defaults to the project manual broadcast peers.",
      },
    }),
    handler: ({ args }) => broadcastCoinMetadata(args),
  },
];

const coinMcp = { tools } as const;

export default coinMcp;
