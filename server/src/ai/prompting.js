// Small helpers shared by every Claude request the server builds.

// The fact bank is ~35k tokens and identical across calls, so the system
// prompt (and the tools before it) is marked for prompt caching: a second
// analyze/build within a few minutes reads it at ~10% of the price. `tail`
// is the per-request part, kept after the breakpoint so it doesn't split
// the cache.
export function cachedSystem(text, tail = "") {
  const blocks = [{ type: "text", text, cache_control: { type: "ephemeral" } }];
  if (tail) blocks.push({ type: "text", text: tail });
  return blocks;
}

// One line per Claude call in the server log, so where the credit goes
// (and whether the cache is hit) can be read back later.
export function logUsage(kind, message) {
  const u = message?.usage;
  if (!u) return;
  console.log(
    `[claude] ${kind} in=${u.input_tokens} cache_read=${u.cache_read_input_tokens ?? 0} ` +
      `cache_write=${u.cache_creation_input_tokens ?? 0} out=${u.output_tokens}`
  );
}
