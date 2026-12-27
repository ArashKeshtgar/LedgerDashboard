// What to do next with each recruiter, and when — derived only from the
// stage dates already stored, so no schema change. Templates are the
// #R tags in Context/engine/data/recruit.py (same wording, truth-bank checked).

// LinkedIn (free) allows only a few personalised invites a month but ~100
// plain invites a week, so connects go out WITHOUT a note and the real
// message waits until they accept (1st-degree messages are unlimited).
export const CONNECT_DAILY_CAP = 12;
export const CONNECT_WEEKLY_CAP = 60;
export const FIRST_MESSAGE_AFTER_DAYS = 1;  // after the connect is accepted
export const FOLLOWUP_AFTER_DAYS = 7;       // no reply to the message
export const STALE_CONNECT_DAYS = 14;       // no accept marked by then
export const LINKEDIN_CHECK_DAYS = 7;       // look at your LinkedIn this often
export const INVITE_LIFE_DAYS = 180;        // after this an old invite isn't worth checking
export const CHECKIN_AFTER_DAYS = 28;       // monthly check-in once they replied

export const STEPS = {
  connect: { label: "Send LinkedIn connect — no note", fa: "دعوت لینکدین بفرست — بدون یادداشت", tag: "", field: "connect_sent" },
  wait_accept: { label: "Waiting for accept", fa: "منتظر قبول دعوت", tag: "", field: "" },
  stale: { label: "No accept marked yet: check your LinkedIn Connections", fa: "قبول دعوت ثبت نشده — صفحه‌ی Connections لینکدین را چک کن", tag: "", field: "" },
  first_message: { label: "Accepted — send the first message", fa: "دعوت را قبول کرد — پیام اول را بفرست", tag: "#R:msg.cold", field: "followup_sent" },
  followup: { label: "Follow up (no reply in 7 days)", fa: "پیگیری — ۷ روز جواب نداده", tag: "#R:msg.followup", field: "followup_sent" },
  answer: { label: "They wrote to you: answer them", fa: "به تو پیام داده — جوابش را بده", tag: "#R:msg.reply", field: "followup_sent" },
  checkin: { label: "Monthly check-in", fa: "سر زدن ماهانه", tag: "#R:msg.checkin", field: "followup_sent" },
};

// The first message depends on who they are (source chosen in the add form).
const FIRST_MESSAGE_TAG = {
  inhouse: "#R:msg.inhouse",
  referral: "#R:community.first_msg_fa",
  manager: "#R:msg.hiring_manager",
};

export function addDays(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysBetween(fromIso, toIso) {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86400000);
}

// One recruiter → { step, due } (due = yyyy-mm-dd, or "" while only waiting).
// A repeat follow-up or a check-in is logged by stamping followup_sent again.
export function nextStep(r, today) {
  // They wrote after your last message (or wrote first): it's your turn.
  if (r.replied && r.replied > (r.followup_sent || "")) return { step: "answer", due: r.replied };
  if (r.replied) {
    const last = r.followup_sent > r.replied ? r.followup_sent : r.replied;
    return { step: "checkin", due: addDays(last, CHECKIN_AFTER_DAYS) };
  }
  if (r.followup_sent) return { step: "followup", due: addDays(r.followup_sent, FOLLOWUP_AFTER_DAYS) };
  if (r.connect_accepted) return { step: "first_message", due: addDays(r.connect_accepted, FIRST_MESSAGE_AFTER_DAYS) };
  if (r.connect_sent) {
    const staleOn = addDays(r.connect_sent, STALE_CONNECT_DAYS);
    // Neither has a due date of its own: linkedinCheck() asks about all of them at once.
    return { step: staleOn <= today ? "stale" : "wait_accept", due: "" };
  }
  return { step: "connect", due: r.date_added || today };
}

// What a look at LinkedIn could change: `invited` have no accept marked yet,
// `connected` may have written to you. Newest first. Due a week after the last
// look, or after the first of them came on the list.
export function linkedinCheck(rows, today, lastChecked = "") {
  const newest = (field) => (a, b) => b[field].localeCompare(a[field]) || a.name.localeCompare(b.name);
  const invited = rows
    .filter((r) => r.connect_sent && !r.connect_accepted && !r.followup_sent && !r.replied)
    .filter((r) => daysBetween(r.connect_sent, today) <= INVITE_LIFE_DAYS)
    .sort(newest("connect_sent"));
  // Someone you owe an answer is already on the "today" list.
  const connected = rows
    .filter((r) => r.connect_accepted && nextStep(r, today).step !== "answer")
    .sort(newest("connect_accepted"));
  const toAnswer = rows.filter((r) => nextStep(r, today).step === "answer").length;
  const since = [...invited.map((r) => r.connect_sent), ...connected.map((r) => r.connect_accepted)].sort()[0];
  if (!since) return { invited, connected, toAnswer, lastChecked, nextCheck: "", due: false };
  const nextCheck = addDays(lastChecked > since ? lastChecked : since, LINKEDIN_CHECK_DAYS);
  return { invited, connected, toAnswer, lastChecked, nextCheck, due: nextCheck <= today };
}

// The "today" list: everything due on or before today, oldest first, with
// new connects limited to what is left of the daily and weekly caps.
export function planToday(rows, today, sentToday, sentThisWeek = 0) {
  const withNext = rows.map((r) => {
    const n = nextStep(r, today);
    const overdueDays = n.due ? Math.max(0, daysBetween(n.due, today)) : 0;
    const step = { ...STEPS[n.step] };
    if (n.step === "first_message" && FIRST_MESSAGE_TAG[r.source]) step.tag = FIRST_MESSAGE_TAG[r.source];
    return { ...r, next: { ...n, ...step, overdueDays } };
  });

  const due = withNext
    .filter((r) => r.next.due && r.next.due <= today && r.next.step !== "connect")
    .sort((a, b) => (b.next.step === "answer") - (a.next.step === "answer")
      || a.next.due.localeCompare(b.next.due) || a.name.localeCompare(b.name));

  const connectRoom = Math.max(0, Math.min(CONNECT_DAILY_CAP - sentToday, CONNECT_WEEKLY_CAP - sentThisWeek));
  const connects = withNext
    .filter((r) => r.next.step === "connect")
    .sort((a, b) => (a.date_added || "").localeCompare(b.date_added || "") || a.name.localeCompare(b.name));

  return {
    rows: withNext,
    today: [...due, ...connects.slice(0, connectRoom)].map((r) => r.id),
    queuedConnects: Math.max(0, connects.length - connectRoom),
  };
}
