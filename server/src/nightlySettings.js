// Settings for the nightly search, edited on the Search settings page and read
// by the nightly task (GET /api/nightly/settings) at the start of each run.
// The defaults are the rules the task followed before this page existed
// (SKILL.md and Search_Patterns.md, 2026-12-20), so an empty file changes
// nothing. Every save is also appended to a history file.
import { appendFileSync, existsSync, readFileSync } from "fs";
import path from "path";
import { writeFileAtomic } from "./csv.js";

export const SETTINGS_FILE = "nightly_settings.json";
export const HISTORY_FILE = "nightly_settings_history.jsonl";

export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

export const DEFAULT_SETTINGS = {
  sites: { linkedin: true, indeed: true, ziprecruiter: true, jobbank: true },
  max_age_days: 7,
  thresholds: { dev: 55, it: 70 },
  quotas: { dev: 25, it: 5 },
  page_budget: { linkedin_search_pages: 5, linkedin_job_views: 15 },
  linkedin: {
    ai_dev_query: "Intermediate .NET developer jobs with C# and SQL Server in Canada",
    ai_it_query: "Help desk or IT support jobs in Canada",
    daily_searches: [".NET Developer", "Software Engineer SQL Server", "Help Desk"],
    weekday_pages: {
      mon: "SQL Server Developer",
      tue: "Application Support Analyst",
      wed: "Clinical Applications Analyst",
      thu: "Integration Developer",
      fri: "Full Stack Developer .NET",
      sat: "Test Automation Engineer",
      sun: "Automation Engineer Python",
    },
  },
  indeed_queries: [
    'title:(".net developer" OR "backend developer" OR "software engineer") ("C#" OR ".NET") "SQL Server"',
    'title:(developer OR engineer) ("C#" OR ".NET") (Azure OR "Azure Functions") -"Power BI" -Dataverse',
    'title:("automation engineer" OR "automation developer" OR "test automation" OR "qa automation" OR sdet OR "automation technician" OR "test technician") (Python OR "C#" OR Playwright OR Selenium) -PLC -SCADA',
    'title:("help desk" OR "IT support" OR "service desk" OR "desktop support" OR "IT technician")',
  ],
  ziprecruiter_keywords: [".NET Developer SQL Server", "C# Developer"],
  jobbank_keywords: [
    ".NET developer", "C# developer", "SQL developer", "test automation",
    "application support analyst", "IT support", "help desk",
  ],
  title_priority: [
    "Integration",
    ".NET / C# / Backend",
    "Automation (software)",
    "SQL / Database Developer",
    "Associate / Intermediate / Junior / II",
    "Full Stack .NET / Application Developer",
    "Software Engineer (generic)",
  ],
  blocked_titles: [
    "Power Platform Developer", "Dynamics 365", "D365", "CRM Developer",
    "PLC", "SCADA", "HMI", "Building Automation", "Marketing Automation",
  ],
  extra_instructions: "",
};

const LIMITS = {
  max_age_days: [1, 30],
  threshold: [0, 100],
  quota: [0, 50],
  linkedin_search_pages: [0, 10],
  linkedin_job_views: [0, 40],
};
const MAX_TEXT = 300;
const MAX_LIST = 20;
const MAX_EXTRA = 2000;

export class SettingsValidationError extends Error {
  constructor(errors) {
    super(errors.join(" "));
    this.errors = errors;
  }
}

const clone = (v) => JSON.parse(JSON.stringify(v));

// Validates a full settings object (the page always sends all of it) and
// returns a clean copy with only known fields.
export function validateSettings(input) {
  const errors = [];
  if (!input || typeof input !== "object") throw new SettingsValidationError(["Settings must be an object."]);

  const bool = (v, name) => {
    if (typeof v !== "boolean") errors.push(`${name} must be on or off.`);
    return v === true;
  };
  const int = (v, name, [min, max]) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) {
      errors.push(`${name} must be a whole number from ${min} to ${max}.`);
      return min;
    }
    return n;
  };
  const text = (v, name, { required = true, max = MAX_TEXT } = {}) => {
    if (typeof v !== "string") {
      errors.push(`${name} must be text.`);
      return "";
    }
    const s = v.trim();
    if (required && !s) errors.push(`${name} can't be empty.`);
    if (s.length > max) errors.push(`${name} is longer than ${max} characters.`);
    if (max === MAX_TEXT && /[\r\n]/.test(s)) errors.push(`${name} must be one line.`);
    return s;
  };
  const list = (v, name, { min = 0 } = {}) => {
    if (!Array.isArray(v)) {
      errors.push(`${name} must be a list.`);
      return [];
    }
    const items = v.map((x, i) => text(x, `${name} #${i + 1}`)).filter(Boolean);
    if (items.length < min) errors.push(`${name} needs at least ${min} item${min === 1 ? "" : "s"}.`);
    if (items.length > MAX_LIST) errors.push(`${name} can have at most ${MAX_LIST} items.`);
    return items;
  };

  const s = input;
  const out = {
    sites: {
      linkedin: bool(s.sites?.linkedin, "LinkedIn"),
      indeed: bool(s.sites?.indeed, "Indeed"),
      ziprecruiter: bool(s.sites?.ziprecruiter, "ZipRecruiter"),
      jobbank: bool(s.sites?.jobbank, "Job Bank"),
    },
    max_age_days: int(s.max_age_days, "Maximum posting age", LIMITS.max_age_days),
    thresholds: {
      dev: int(s.thresholds?.dev, "Developer threshold", LIMITS.threshold),
      it: int(s.thresholds?.it, "IT threshold", LIMITS.threshold),
    },
    quotas: {
      dev: int(s.quotas?.dev, "Developer quota", LIMITS.quota),
      it: int(s.quotas?.it, "IT quota", LIMITS.quota),
    },
    page_budget: {
      linkedin_search_pages: int(s.page_budget?.linkedin_search_pages, "LinkedIn search pages", LIMITS.linkedin_search_pages),
      linkedin_job_views: int(s.page_budget?.linkedin_job_views, "LinkedIn job views", LIMITS.linkedin_job_views),
    },
    linkedin: {
      ai_dev_query: text(s.linkedin?.ai_dev_query, "LinkedIn AI developer search"),
      ai_it_query: text(s.linkedin?.ai_it_query, "LinkedIn AI IT search"),
      daily_searches: list(s.linkedin?.daily_searches, "LinkedIn daily searches"),
      weekday_pages: Object.fromEntries(
        WEEKDAYS.map((d) => [d, text(s.linkedin?.weekday_pages?.[d] ?? "", `LinkedIn page for ${d}`, { required: false })])
      ),
    },
    indeed_queries: list(s.indeed_queries, "Indeed queries"),
    ziprecruiter_keywords: list(s.ziprecruiter_keywords, "ZipRecruiter keywords"),
    jobbank_keywords: list(s.jobbank_keywords, "Job Bank keywords"),
    title_priority: list(s.title_priority, "Title priority", { min: 1 }),
    blocked_titles: list(s.blocked_titles, "Blocked titles"),
    extra_instructions: text(s.extra_instructions ?? "", "Extra instructions", { required: false, max: MAX_EXTRA }),
  };
  if (!Object.values(out.sites).some(Boolean)) errors.push("Turn on at least one site.");
  if (errors.length) throw new SettingsValidationError(errors);
  return out;
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf-8"));
  } catch {
    return null;
  }
}

// The saved settings, or the defaults when nothing was saved (or the file is
// unreadable). `custom` tells the page and the task which one it is.
export function readSettings(dir) {
  const saved = readJson(path.join(dir, SETTINGS_FILE));
  if (saved?.settings) {
    try {
      return { settings: validateSettings(saved.settings), updated_at: saved.updated_at || null, custom: true };
    } catch {
      // A hand-edited file that no longer validates: fall back, don't break the run.
    }
  }
  return { settings: clone(DEFAULT_SETTINGS), updated_at: null, custom: false };
}

// Saves only if `baseUpdatedAt` still matches what is on disk, so two open
// tabs can't silently overwrite each other.
export function saveSettings(dir, input, baseUpdatedAt) {
  const current = readSettings(dir);
  if ((baseUpdatedAt || null) !== current.updated_at) {
    const err = new Error("The settings were changed somewhere else. Reload the page and try again.");
    err.status = 409;
    throw err;
  }
  const settings = validateSettings(input);
  const updated_at = new Date().toISOString();
  writeFileAtomic(path.join(dir, SETTINGS_FILE), JSON.stringify({ updated_at, settings }, null, 2) + "\n");
  appendFileSync(path.join(dir, HISTORY_FILE), JSON.stringify({ at: updated_at, settings }) + "\n");
  return { settings, updated_at, custom: true };
}

export function readSettingsHistory(dir, limit = 20) {
  const file = path.join(dir, HISTORY_FILE);
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf-8")
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .slice(-limit)
    .reverse();
}
