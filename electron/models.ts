// models.ts
// Single source of truth for which Claude models Undertone runs. Modes and env vars
// use short tiers ("haiku" | "sonnet" | "opus"); everything resolves to a pinned
// model ID here, so an upgrade is a one-line change and the running version is
// always visible in logs and the UI.

export type ModelTier = "haiku" | "sonnet" | "opus"

export const MODEL_IDS: Record<ModelTier, string> = {
  haiku: "claude-haiku-5-5", // fast — live audio, quick insights
  sonnet: "claude-sonnet-5-5", // deep — coding, system design
  opus: "claude-opus-5-5" // deepest — hardest problems, slower
}

export const MODEL_LABELS: Record<ModelTier, string> = {
  haiku: "Haiku 5.5 · fast",
  sonnet: "Sonnet 5.5 · deep",
  opus: "Opus 5.5 · deepest"
}

export const MODEL_TIERS: ModelTier[] = ["haiku", "sonnet", "opus"]

export function isModelTier(value: unknown): value is ModelTier {
  return typeof value === "string" && (MODEL_TIERS as string[]).includes(value)
}

/**
 * Resolve a tier ("sonnet") or a full model ID ("claude-sonnet-5-5") to the ID
 * passed to `claude --model`. Unknown/empty input falls back to the given tier.
 */
export function resolveModel(value: string | undefined, fallback: ModelTier): string {
  const v = (value || "").trim()
  if (!v) return MODEL_IDS[fallback]
  if (isModelTier(v)) return MODEL_IDS[v]
  if (/^claude-[a-z0-9-]+$/.test(v)) return v // already a full ID
  return MODEL_IDS[fallback]
}
