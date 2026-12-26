import { existsSync, readFileSync, writeFileSync } from "fs";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  draftMessages, NOTE_LIMIT, NOTES_PER_MONTH, peopleSearches, relevantExamples, sameCompany,
} from "../src/domain/wayIn.js";
import { addDays } from "../src/recruiterNext.js";
import { todayISO } from "../src/text.js";
import { FOLDER_A, FOLDER_B, makeDataDir, startApp, testConfig } from "./fixture.js";

describe("way in: rules", () => {
  it("matches an employer written with its legal name in brackets, but not a different one", () => {
    expect(sameCompany("Acme Bank of Canada (Acme Mortgage Corporation)", "Acme Bank of Canada")).toBe(true);
    expect(sameCompany("Globex (INITECH Corporation)", "Initech Corp.")).toBe(true);
    expect(sameCompany("Northern Bank of Canada (NBC)", "Acme Bank of Canada")).toBe(false);
    expect(sameCompany("", "")).toBe(false);
  });

  it("puts the bullets closest to the posting first and leaves out unrelated or long ones", () => {
    const bullets = [
      { fact_id: "a", text: "Tracked inventory and stock." },
      { fact_id: "b", text: "Wrote stored procedures in SQL Server." },
      { fact_id: "c", text: "Built a React front end over SQL Server with Azure." },
      { fact_id: "d", text: `Azure React SQL Server ${"x".repeat(300)}` },
    ];
    expect(relevantExamples(bullets, "React, Azure and SQL Server").map((e) => e.fact_id)).toEqual(["c", "b"]);
    expect(relevantExamples(undefined, "React")).toEqual([]);
  });

  const draft = (over = {}) => draftMessages({
    row: { company: "Acme (client)", role: "Backend Developer (Remote)" },
    person: { name: "Sarah Lee", source: "manager" },
    example: "Built a thing.", me: "Test Person", sentDate: "2026-12-12", today: "2026-12-26", ...over,
  });

  it("writes to the person by first name, with the date once it's no longer fresh", () => {
    const { message } = draft();
    expect(message).toContain("Hi Sarah,");
    expect(message).toContain("I applied for the Backend Developer role at Acme on December 12");
    expect(message).toContain("Built a thing.");
    expect(message.endsWith("Test Person")).toBe(true);
    expect(draft({ sentDate: "2026-12-25" }).message).toContain("I just applied for the Backend Developer role");
  });

  it("asks someone on the team for a chat, not for a referral", () => {
    const { message } = draft({ person: { name: "Ali R", source: "referral" } });
    expect(message).toContain("15 minutes");
    expect(message).not.toMatch(/refer/i);
  });

  it("leaves no gap or placeholder when there is no built résumé or name", () => {
    const { message, note, followup } = draft({ example: null, me: "", person: { name: "", source: "" } });
    for (const text of [message, note, followup]) {
      expect(text).toMatch(/^Hi there,/);
      expect(text).not.toMatch(/null|undefined|\{/);
    }
  });

  it("keeps the invite note inside LinkedIn's limit however long the names are", () => {
    for (const n of [5, 40, 90, 200]) {
      const { note } = draft({ row: { company: "C".repeat(n), role: "R".repeat(n) } });
      expect(note.length).toBeLessThanOrEqual(NOTE_LIMIT);
    }
  });

  it("searches for the agency's recruiter only, on an agency posting", () => {
    expect(peopleSearches({ company: "Acme" }).map((s) => s.kind)).toEqual(["manager", "inhouse", "referral"]);
    expect(peopleSearches({ company: "Acme", poster_type: "staffing_agency" }).map((s) => s.kind)).toEqual(["agency"]);
    expect(peopleSearches({ company: "A & B (x)" })[0].url).toContain(encodeURIComponent('"A & B"'));
  });

  it("uses the everyday company name, not the legal one", () => {
    expect(peopleSearches({ company: "Umbra Inc." })[0].url).toContain(encodeURIComponent('"Umbra"'));
    expect(draft({ row: { company: "Hooli Financial LP", role: "Developer" } }).message)
      .toContain("role at Hooli Financial on");
    expect(peopleSearches({ company: "Lincorp" })[0].url).toContain(encodeURIComponent('"Lincorp"'));
  });
});

describe("way in: API", () => {
  let data, server;
  beforeEach(() => {
    data = makeDataDir();
    // Both postings score 85; only Acme has someone (Jane Doe) on the list.
    const ledger = path.join(data.engine, "ledger.csv");
    writeFileSync(ledger, readFileSync(ledger, "utf-8").replaceAll(",70,", ",85,"));
    writeFileSync(path.join(data.engine, "facts", "identity.yml"), '- id: identity.name\n  claim: "Test Person"\n');
  });
  afterEach(async () => {
    await server?.close();
    data.cleanup();
  });

  const start = async () => { server = await startApp(testConfig(data.root)); };
  const call = async (method, url, body) => {
    const res = await server.call(method, url, body === undefined ? {} : { body });
    return { status: res.status, body: await res.json() };
  };
  const stage = (folder, key, date) => call("POST", "/api/pipeline-events", { folder, stage: key, date });
  const cardUrl = (folder) => `/api/applications/${folder}/way-in`;
  const wayInFile = (folder) => path.join(data.engine, "applications", folder, "way_in.json");
  const jane = async () => (await call("GET", "/api/recruiters")).body.rows.find((r) => r.name === "Jane Doe");

  it("shows only on a sent posting that scores 80 or more", async () => {
    await start();
    expect((await call("GET", cardUrl(FOLDER_A))).body).toEqual({ show: false }); // still a draft
    await stage(FOLDER_A, "applied", todayISO());
    const { body } = await call("GET", cardUrl(FOLDER_A));
    expect(body).toMatchObject({ show: true, open: true, company: "Acme", notes: { used: 0, perMonth: NOTES_PER_MONTH } });
    expect(body.people.map((p) => p.name)).toEqual(["Jane Doe"]);
    expect(body.people[0]).toMatchObject({ suggested: "note" });
    expect(body.people[0].drafts[0].message).toContain("Test Person");
    expect((await call("GET", cardUrl("nope"))).status).toBe(404);
  });

  it("stays away from a posting under 80", async () => {
    const ledger = path.join(data.engine, "ledger.csv");
    writeFileSync(ledger, readFileSync(ledger, "utf-8").replaceAll(",85,", ",79,"));
    await start();
    await stage(FOLDER_A, "applied", todayISO());
    expect((await call("GET", cardUrl(FOLDER_A))).body).toEqual({ show: false });
    expect((await call("GET", "/api/way-in")).body.queue).toEqual([]);
  });

  it("quotes the built résumé's own bullets", async () => {
    const dir = path.join(data.engine, "applications", FOLDER_A);
    writeFileSync(path.join(dir, "posting.txt"), "We use C# and SQL Server");
    writeFileSync(path.join(dir, "plan.json"), JSON.stringify({
      bullets: [{ fact_id: "x.one", text: "Moved boxes." }, { fact_id: "x.two", text: "Tuned SQL Server queries." }],
    }));
    await start();
    await stage(FOLDER_A, "applied", todayISO());
    const { body } = await call("GET", cardUrl(FOLDER_A));
    expect(body.examples.map((e) => e.fact_id)).toEqual(["x.two"]);
    expect(body.people[0].drafts[0].message).toContain("Tuned SQL Server queries.");
  });

  it("adds a person once, cleans the link, and keeps the nightly run from looking again", async () => {
    await start();
    await stage(FOLDER_B, "applied", "2026-01-05");
    expect((await call("GET", "/api/recruiters/candidates")).body.candidates).toHaveLength(1);

    const input = { name: "Gil Bates", linkedin_url: "ca.linkedin.com/in/gil?trk=abc", kind: "manager" };
    const added = await call("POST", `${cardUrl(FOLDER_B)}/people`, input);
    expect(added.status).toBe(201);
    expect(added.body.people[0]).toMatchObject({ name: "Gil Bates", kind: "manager", linkedin_url: "https://www.linkedin.com/in/gil" });
    expect((await call("POST", `${cardUrl(FOLDER_B)}/people`, input)).body.added.known).toBe(true);
    expect((await call("GET", "/api/recruiters")).body.rows).toHaveLength(2);
    expect((await call("GET", "/api/recruiters/candidates")).body.candidates).toEqual([]);
  });

  it("links someone the list has under another company", async () => {
    await start();
    await stage(FOLDER_B, "applied", todayISO());
    const res = await call("POST", `${cardUrl(FOLDER_B)}/people`, { name: "Jane Doe", linkedin_url: "https://www.linkedin.com/in/jane/" });
    expect(res.body.added.known).toBe(true);
    expect(res.body.people.map((p) => p.name)).toEqual(["Jane Doe"]);
  });

  it("refuses a missing name, a foreign link, an unknown channel and an unknown person", async () => {
    await start();
    await stage(FOLDER_A, "applied", todayISO());
    const url = cardUrl(FOLDER_A);
    expect((await call("POST", `${url}/people`, { name: " " })).status).toBe(400);
    for (const linkedin_url of ["https://evil.example/in/x", "javascript:alert(1)", "https://linkedin.com.evil.example/in/x"]) {
      expect((await call("POST", `${url}/people`, { name: "X", linkedin_url })).status).toBe(400);
    }
    expect((await call("POST", `${url}/sent`, { person: (await jane()).id, channel: "toString" })).status).toBe(400);
    expect((await call("POST", `${url}/sent`, { person: "nobody", channel: "note" })).status).toBe(404);
    expect(existsSync(wayInFile(FOLDER_A))).toBe(false);
  });

  it("logs a note, counts it against the month, and undo puts the list back", async () => {
    await start();
    await stage(FOLDER_A, "applied", todayISO());
    const { id } = await jane();
    const sent = await call("POST", `${cardUrl(FOLDER_A)}/sent`, { person: id, channel: "note", text: "Hi Jane" });
    expect(sent.status).toBe(201);
    expect(sent.body.sent[0]).toMatchObject({ name: "Jane Doe", channel: "note", date: todayISO(), text: "Hi Jane" });
    expect(sent.body.notes.used).toBe(1);
    expect((await jane()).connect_sent).toBe(todayISO());

    const undone = await call("DELETE", `${cardUrl(FOLDER_A)}/sent/${sent.body.sent[0].id}`);
    expect(undone.body.sent).toEqual([]);
    expect((await jane()).connect_sent).toBe("");
  });

  it("undoing a follow-up brings back the first message's date", async () => {
    await start();
    await stage(FOLDER_A, "applied", todayISO());
    const { id } = await jane();
    const url = `${cardUrl(FOLDER_A)}/sent`;
    const first = (await call("POST", url, { person: id, channel: "message", text: "a" })).body.sent[0];
    const file = JSON.parse(readFileSync(wayInFile(FOLDER_A), "utf-8"));
    const earlier = addDays(todayISO(), -8);
    file.sent[0].date = earlier;
    writeFileSync(wayInFile(FOLDER_A), JSON.stringify(file));
    const list = path.join(data.engine, "target_list.csv");
    writeFileSync(list, readFileSync(list, "utf-8").replace(todayISO(), earlier));

    expect((await call("GET", cardUrl(FOLDER_A))).body.people[0].suggested).toBe("followup");
    const after = (await call("POST", url, { person: id, channel: "followup", text: "b" })).body.sent;
    expect((await jane()).followup_sent).toBe(todayISO());
    await call("DELETE", `${url}/${after.find((e) => e.id !== first.id).id}`);
    expect((await jane()).followup_sent).toBe(earlier);
  });

  it("marks a reply on the card and the Recruiters list, and can take it back", async () => {
    await start();
    await stage(FOLDER_A, "applied", todayISO());
    const { id } = await jane();
    const entry = (await call("POST", `${cardUrl(FOLDER_A)}/sent`, { person: id, channel: "message" })).body.sent[0];
    const url = `${cardUrl(FOLDER_A)}/sent/${entry.id}/reply`;
    expect((await call("POST", url, { replied: true })).body.sent[0].replied).toBe(todayISO());
    expect((await jane()).replied).toBe(todayISO());
    await call("POST", url, { replied: false });
    expect((await jane()).replied).toBe("");
  });

  it("won't write over a log it can't read", async () => {
    await start();
    await stage(FOLDER_A, "applied", todayISO());
    writeFileSync(wayInFile(FOLDER_A), "{ broken");
    const res = await call("POST", `${cardUrl(FOLDER_A)}/sent`, { person: (await jane()).id, channel: "message" });
    expect(res.status).toBe(500);
    expect(readFileSync(wayInFile(FOLDER_A), "utf-8")).toBe("{ broken");
    expect((await jane()).followup_sent).toBe("");
  });

  it("compares postings with a message to those without, and lists the ones still to do", async () => {
    await start();
    await stage(FOLDER_A, "applied", todayISO());
    await stage(FOLDER_B, "applied", todayISO());
    let { body } = await call("GET", "/api/way-in");
    expect(body.queue.map((q) => q.folder).sort()).toEqual([FOLDER_A, FOLDER_B]);
    expect(body.queue.find((q) => q.folder === FOLDER_A).people).toBe(1);
    expect(body.results.without.sent).toBe(2);

    // An invite without a note is not a message.
    const { id } = await jane();
    await call("POST", `${cardUrl(FOLDER_A)}/sent`, { person: id, channel: "invite" });
    body = (await call("GET", "/api/way-in")).body;
    expect(body.queue.find((q) => q.folder === FOLDER_A).invited).toBe(true);
    expect(body.results.with.sent).toBe(0);

    await call("POST", `${cardUrl(FOLDER_A)}/sent`, { person: id, channel: "message", text: "Hi" });
    body = (await call("GET", "/api/way-in")).body;
    expect(body.queue.map((q) => q.folder)).toEqual([FOLDER_B]);
    expect(body.results).toMatchObject({ with: { sent: 1, calls: 0 }, without: { sent: 1 } });
  });

  it("drops a posting too old for a first message from the list", async () => {
    await start();
    await stage(FOLDER_A, "applied", addDays(todayISO(), -30));
    expect((await call("GET", "/api/way-in")).body.queue).toEqual([]);
  });
});
