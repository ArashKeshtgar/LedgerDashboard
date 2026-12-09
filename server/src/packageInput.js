// The build call forces the submit_package tool, but the model has still
// returned its input in the wrong shape: on 2026-12-07 (SGI "Developer &
// Intermediate Developer") both the build and the repair turn came back with
// no `bullets` and no `skill_ids` at all, so every employment role looked
// missing and build.py crashed with KeyError: 'skill_ids'. The repair turn was
// told only "roles missing" and sent the same broken shape again.
//
// normalizePackageInput fixes the two shapes that can be fixed without
// guessing: the whole package wrapped in one extra object key, and an array
// field sent as a JSON string. missingPackageFields names what is still
// absent, so the repair turn can be told exactly that.

export const REQUIRED_PACKAGE_FIELDS = ["summary", "bullets", "skill_ids", "cover_letter_markdown"];
const ARRAY_FIELDS = ["bullets", "skill_ids"];

function parseJsonArray(value) {
  if (typeof value !== "string") return value;
  const text = value.trim();
  if (!text.startsWith("[")) return value;
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : value;
  } catch {
    return value;
  }
}

export function normalizePackageInput(input) {
  let pkg = input && typeof input === "object" && !Array.isArray(input) ? { ...input } : {};

  // {"package": {...}} / {"submit_package": {...}}: one key whose object
  // holds the real fields while the top level has none of them.
  const hasTopLevel = REQUIRED_PACKAGE_FIELDS.some((f) => f in pkg);
  if (!hasTopLevel) {
    const wrapped = Object.values(pkg).find(
      (v) => v && typeof v === "object" && !Array.isArray(v) && REQUIRED_PACKAGE_FIELDS.some((f) => f in v)
    );
    if (wrapped) pkg = { ...wrapped };
  }

  for (const field of ARRAY_FIELDS) {
    if (field in pkg) pkg[field] = parseJsonArray(pkg[field]);
  }
  return pkg;
}

// Fields that are absent or of the wrong type after normalizing. bullets must
// also be non-empty; an empty skill_ids list is something build.py can render
// (no Skills lines), the crash was the key being absent.
export function missingPackageFields(pkg) {
  return REQUIRED_PACKAGE_FIELDS.filter((field) => {
    const value = pkg?.[field];
    if (field === "bullets") return !Array.isArray(value) || value.length === 0;
    if (ARRAY_FIELDS.includes(field)) return !Array.isArray(value);
    return typeof value !== "string" || !value.trim();
  });
}
