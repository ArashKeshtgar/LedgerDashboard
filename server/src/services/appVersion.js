// Which version of the dashboard is running. The Docker build writes
// server/version.json (the image has no .git); a local copy asks git.
import { existsSync, readFileSync } from "fs";
import { runProcess } from "../process.js";

export async function readAppVersion({ versionPath, repoDir }) {
  if (existsSync(versionPath)) {
    try {
      const v = JSON.parse(readFileSync(versionPath, "utf-8"));
      return v.commit ? { ...v, release: v.release || null, local: false } : null;
    } catch {
      return null; // not worth stopping the server for
    }
  }
  const res = await runProcess("git", ["log", "-1", "--format=%h %cI"], { cwd: repoDir, timeoutMs: 5_000 });
  if (res.status !== 0) return null;
  const [commit, committed_at] = res.stdout.trim().split(" ");
  return { commit, committed_at, built_at: null, release: null, local: true };
}
