import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { readAppVersion } from "../src/services/appVersion.js";

let dir, versionPath;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "version-test-"));
  versionPath = path.join(dir, "version.json");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("reads the file the Docker build writes", async () => {
  const built = { commit: "abc1234", committed_at: "2026-12-26T16:24:58-05:00", built_at: "2026-12-26T21:26:00Z" };
  writeFileSync(versionPath, JSON.stringify({ ...built, release: "" }));
  expect(await readAppVersion({ versionPath, repoDir: dir })).toEqual({ ...built, release: null, local: false });
});

it("is null, not an error, for a broken or empty file", async () => {
  for (const text of ["nope", '{"commit":""}']) {
    writeFileSync(versionPath, text);
    expect(await readAppVersion({ versionPath, repoDir: dir })).toBe(null);
  }
});

it("asks git in a local copy, and is null without a repo", async () => {
  const local = await readAppVersion({ versionPath, repoDir: path.resolve(import.meta.dirname, "../..") });
  expect(local).toMatchObject({ local: true, commit: expect.stringMatching(/^[0-9a-f]{7,}$/) });
  expect(await readAppVersion({ versionPath, repoDir: dir })).toBe(null);
});
