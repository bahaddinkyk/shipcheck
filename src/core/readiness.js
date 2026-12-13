// Pure readiness rules: Jira issue JSON in, verdict plus evidence out.
import { adfToText, hasTaskList } from './adf.js';

export const STALE_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;
const NEEDS_CRITERIA = /^(story|task|feature|new feature|improvement)$/i;
const CRITERIA_TEXT = /acceptance criteria|definition of done|kabul kriter|\bgiven\b[\s\S]*\bwhen\b[\s\S]*\bthen\b/i;

const isDone = (status) => status?.statusCategory?.key === 'done';
const clip = (text, max = 160) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export function blockersOf(issue) {
  return (issue.fields.issuelinks || [])
    .filter((link) => link.inwardIssue && /blocked/i.test(link.type?.inward || ''))
    .map((link) => ({
      key: link.inwardIssue.key,
      summary: link.inwardIssue.fields?.summary || '',
      status: link.inwardIssue.fields?.status?.name || '',
      done: isDone(link.inwardIssue.fields?.status),
    }));
}

// A question is open when nobody other than its author commented after it.
export function openQuestions(issue) {
  const comments = [...(issue.fields.comment?.comments || [])].sort(
    (a, b) => new Date(a.created) - new Date(b.created),
  );
  const open = [];
  comments.forEach((comment, index) => {
    const text = adfToText(comment.body).replace(/https?:\/\/\S+/g, '').trim();
    const question = text.match(/[^.!?\n]*\?/);
    if (!question) return;
    const answered = comments
      .slice(index + 1)
      .some((later) => later.author?.accountId !== comment.author?.accountId);
    if (!answered) {
      open.push({ author: comment.author?.displayName || 'Someone', text: clip(question[0].trim()) });
    }
  });
  return open;
}

export function evaluateIssue(issue, now = new Date()) {
  const f = issue.fields;
  const done = isDone(f.status);
  const findings = [];
  const add = (severity, rule, title, evidence, action) =>
    findings.push({ severity, rule, title, evidence, action });

  for (const b of blockersOf(issue).filter((x) => !x.done)) {
    add('blocker', 'blocked-by', `Blocked by ${b.key}`, `${b.key} "${clip(b.summary, 90)}" is still ${b.status}.`, `Finish ${b.key} or remove the link if it no longer applies.`);
  }
  const openSubtasks = (f.subtasks || []).filter((s) => !isDone(s.fields?.status));
  if (openSubtasks.length) {
    add('blocker', 'open-subtasks', `${openSubtasks.length} unfinished subtask(s)`, openSubtasks.map((s) => `${s.key} (${s.fields?.status?.name})`).join(', '), 'Close the subtasks or move them out of this issue.');
  }
  const flags = (f.labels || []).filter((l) => /^(blocked|impediment)$/i.test(l));
  if (flags.length && !done) {
    add('blocker', 'flagged', 'Marked as blocked', `Label: ${flags.join(', ')}`, 'Resolve the impediment, then remove the label.');
  }
  for (const q of openQuestions(issue).slice(0, 3)) {
    add('warning', 'open-question', 'Question with no reply', `${q.author} asked: "${q.text}"`, 'Answer it in the comments before shipping.');
  }
  if (!done) {
    const type = f.issuetype?.name || '';
    if (NEEDS_CRITERIA.test(type) && !CRITERIA_TEXT.test(adfToText(f.description)) && !hasTaskList(f.description)) {
      add('warning', 'no-criteria', 'No acceptance criteria', `This ${type.toLowerCase()} does not say what "done" means.`, 'Add acceptance criteria or a checklist to the description.');
    }
    if (!f.assignee) {
      add('warning', 'no-assignee', 'Nobody owns this', 'The issue has no assignee.', 'Assign an owner.');
    }
    if (f.duedate && new Date(`${f.duedate}T23:59:59Z`) < now) {
      add('warning', 'overdue', 'Past its due date', `Due ${f.duedate}.`, 'Agree a new date or cut it from the release.');
    }
    const idle = Math.floor((now - new Date(f.updated)) / DAY);
    if (f.status?.statusCategory?.key === 'indeterminate' && idle >= STALE_DAYS) {
      add('warning', 'stale', 'In progress but quiet', `No update for ${idle} days.`, 'Ask the owner for a status update.');
    }
  }

  const blocked = findings.some((x) => x.severity === 'blocker');
  let verdict = 'READY';
  if (blocked) verdict = 'BLOCKED';
  else if (findings.length) verdict = 'AT RISK';
  else if (!done) verdict = 'NOT DONE YET';

  return {
    key: issue.key,
    summary: f.summary || '',
    status: f.status?.name || '',
    done,
    verdict,
    findings,
  };
}

// Everything that directly or indirectly waits for `start`.
function downstream(start, waiting) {
  const seen = new Set();
  const queue = [...(waiting.get(start) || [])];
  while (queue.length) {
    const key = queue.shift();
    if (seen.has(key)) continue;
    seen.add(key);
    queue.push(...(waiting.get(key) || []));
  }
  return seen;
}

export function evaluateRelease(issues, now = new Date()) {
  const results = issues.map((issue) => evaluateIssue(issue, now));
  const inRelease = new Set(issues.map((i) => i.key));
  const waiting = new Map(); // blocker key -> keys waiting for it
  const info = new Map();
  const outside = [];

  for (const issue of issues) {
    for (const b of blockersOf(issue).filter((x) => !x.done)) {
      if (!waiting.has(b.key)) waiting.set(b.key, new Set());
      waiting.get(b.key).add(issue.key);
      info.set(b.key, b);
      if (!inRelease.has(b.key)) {
        outside.push({ issue: issue.key, blocker: b.key, summary: b.summary, status: b.status });
      }
    }
  }

  const unblockFirst = [...waiting.keys()]
    .map((key) => {
      const affected = [...downstream(key, waiting)].filter((k) => k !== key);
      return {
        key,
        summary: info.get(key).summary,
        status: info.get(key).status,
        inRelease: inRelease.has(key),
        unblocks: affected.sort(),
        circular: downstream(key, waiting).has(key),
      };
    })
    .sort((a, b) => b.unblocks.length - a.unblocks.length || a.key.localeCompare(b.key));

  const count = (verdict) => results.filter((r) => r.verdict === verdict).length;
  const counts = {
    total: results.length,
    done: results.filter((r) => r.done).length,
    ready: count('READY'),
    notDone: count('NOT DONE YET'),
    atRisk: count('AT RISK'),
    blocked: count('BLOCKED'),
  };

  let decision = 'GO';
  if (!counts.total) decision = 'EMPTY';
  else if (counts.blocked) decision = 'NO-GO';
  else if (counts.done < counts.total) decision = 'NOT YET';
  else if (counts.atRisk) decision = 'GO WITH CAUTION';

  const order = { BLOCKED: 0, 'AT RISK': 1, 'NOT DONE YET': 2, READY: 3 };
  results.sort((a, b) => order[a.verdict] - order[b.verdict] || a.key.localeCompare(b.key));

  return {
    decision,
    counts,
    unblockFirst,
    outside,
    circular: unblockFirst.filter((x) => x.circular).map((x) => x.key),
    issues: results,
  };
}
