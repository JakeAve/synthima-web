// lib/webmcp.ts
//
// WebMCP: the page itself hands tools to an in-browser agent through
// `document.modelContext` (https://webmachinelearning.github.io/webmcp/). No
// server, no transport — the agent calls `execute` inside this tab, so tools
// can change what the user is looking at. Same core as the server MCP tools.

import type { Requirement } from "@jakeave/synthima";
import {
  DEFAULT_LENGTH,
  DEFAULT_REQUIREMENTS,
  generatePasswords,
  listPresets,
  MAX_LENGTH,
  MIN_LENGTH,
  type RequirementInput,
  resolveRequirements,
} from "./password-core.ts";

// The API is a W3C draft behind a flag / origin trial, so no lib.dom types yet.
export interface WebMcpTool {
  name: string;
  title?: string;
  description: string;
  inputSchema: object;
  annotations?: { readOnlyHint?: boolean; consequentialHint?: boolean };
  // Return values, not JSON strings: Chrome treats a returned string that
  // parses as JSON as already serialized, so "123456" would reach the agent
  // as a number.
  execute(input: Record<string, unknown>): unknown;
}

interface ModelContext {
  registerTool(
    tool: WebMcpTool,
    options?: { signal?: AbortSignal },
  ): Promise<void>;
}

declare global {
  interface Document {
    modelContext?: ModelContext;
  }
}

/** What the tools need from the page: how many rows it shows, and a way to show new ones. */
export interface GeneratorPage {
  passwordCount: number;
  show(length: number, requirements: Requirement[], passwords: string[]): void;
}

const requirementsSchema = {
  type: "array",
  description: "Character-set requirements. Omit for a strong default mix " +
    "of uppercase, lowercase, numbers, and special characters.",
  items: {
    type: "object",
    properties: {
      preset: {
        type: "string",
        description:
          'A preset key from list_charset_presets (e.g. "uppercase", "greek").',
      },
      charSet: {
        type: "string",
        description: "A literal set of characters. Use instead of `preset`.",
      },
      min: {
        type: "integer",
        minimum: 0,
        maximum: MAX_LENGTH,
        description: "Minimum occurrences per password (default 1).",
      },
      max: {
        type: "integer",
        minimum: 0,
        maximum: MAX_LENGTH,
        description: "Maximum occurrences per password.",
      },
    },
  },
};

const lengthSchema = {
  type: "integer",
  minimum: MIN_LENGTH,
  maximum: MAX_LENGTH,
  description:
    `Password length (${MIN_LENGTH}–${MAX_LENGTH}, default ${DEFAULT_LENGTH}).`,
};

function requirementsFrom(input: Record<string, unknown>): Requirement[] {
  // An empty list means the default mix too, so the page and passwords agree.
  return Array.isArray(input.requirements) && input.requirements.length > 0
    ? resolveRequirements(input.requirements as RequirementInput[])
    : DEFAULT_REQUIREMENTS;
}

export function createTools(page: GeneratorPage): WebMcpTool[] {
  return [
    {
      name: "generate_password",
      title: "Generate password",
      description: "Generate cryptographically random passwords in the " +
        "generator the user is looking at: sets its length and character " +
        "sets (as its own controls would), regenerates the passwords it " +
        "shows, and updates the shareable URL. Returns those passwords as an " +
        "array.",
      inputSchema: {
        type: "object",
        properties: { length: lengthSchema, requirements: requirementsSchema },
      },
      execute: (input) => {
        const length = Number(input.length ?? DEFAULT_LENGTH);
        const requirements = requirementsFrom(input);
        // Throws on bad input before anything on screen changes.
        const passwords = generatePasswords({
          length,
          count: page.passwordCount,
          requirements,
        });
        page.show(length, requirements, passwords);
        return passwords;
      },
    },
    {
      name: "list_charset_presets",
      title: "List charset presets",
      description: "List the character-set presets (key, name, size, " +
        "sample). Use a `key` as a requirement's `preset`.",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
      execute: () => listPresets(),
    },
  ];
}

/** Register the tools if this browser speaks WebMCP. Returns an unregister function. */
export function registerTools(page: GeneratorPage): () => void {
  const modelContext = globalThis.document?.modelContext;
  if (!modelContext) return () => {};
  const controller = new AbortController();
  for (const tool of createTools(page)) {
    modelContext.registerTool(tool, { signal: controller.signal }).catch((e) =>
      console.warn(`WebMCP: could not register ${tool.name}`, e)
    );
  }
  return () => controller.abort();
}
