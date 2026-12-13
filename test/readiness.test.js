import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateIssue, evaluateRelease, openQuestions } from '../src/core/readiness.js';
import { textToAdf } from '../src/core/adf.js';

const NOW = new Date('2026-12-14T12:00:00Z');
const TODO = { name: 'To Do', statusCategory: { key: 'new' } };
const DOING = { name: 'In Progress', statusCategory: { key: 'indeterminate' } };
const DONE = { name: 'Done', statusCategory: { key: 'done' } };

const issue = (key, over = {}) => ({
  key,
  fields: {
    summary: `Summary ${key}`, status: TODO, assignee: { accountId: 'a' }, issuetype: { name: 'Task' },
    description: textToAdf('Acceptance criteria: works.'), updated: NOW.toISOString(), labels: [], issuelinks: [], subtasks: [], ...over,
  },
});
const blockedBy = (key, status = TODO) => ({ type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }, inwardIssue: { key, fields: { summary: key, status } } });
const blocks = (key) => ({ type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }, outwardIssue: { key, fields: { summary: key, status: TODO } } });
const comment = (who, text, at) => ({ author: { accountId: who, displayName: who }, body: textToAdf(text), created: at });
const rules = (r) => r.findings.map((f) => f.rule).sort();

test('a finished clean issue is ready', () => {
  assert.equal(evaluateIssue(issue('A-1', { status: DONE }), NOW).verdict, 'READY');
});

test('a clean open issue is not done yet', () => {
  assert.equal(evaluateIssue(issue('A-1'), NOW).verdict, 'NOT DONE YET');
});

test('only an open "is blocked by" link blocks', () => {
  assert.equal(evaluateIssue(issue('A-1', { issuelinks: [blockedBy('A-2')] }), NOW).verdict, 'BLOCKED');
  assert.equal(evaluateIssue(issue('A-1', { issuelinks: [blockedBy('A-2', DONE)] }), NOW).verdict, 'NOT DONE YET');
  assert.equal(evaluateIssue(issue('A-1', { issuelinks: [blocks('A-2')] }), NOW).verdict, 'NOT DONE YET');
});

test('open subtasks block even a Done issue', () => {
  const r = evaluateIssue(issue('A-1', { status: DONE, subtasks: [{ key: 'A-3', fields: { status: DOING } }] }), NOW);
  assert.equal(r.verdict, 'BLOCKED');
});

test('warnings: criteria, owner, due date, stale', () => {
  const r = evaluateIssue(issue('A-1', {
    status: DOING, assignee: null, duedate: '2026-12-01', updated: '2026-12-01T00:00:00Z',
    description: textToAdf('just do it'),
  }), NOW);
  assert.equal(r.verdict, 'AT RISK');
  assert.deepEqual(rules(r), ['no-assignee', 'no-criteria', 'overdue', 'stale']);
});

test('due today is not overdue; bugs need no acceptance criteria', () => {
  const r = evaluateIssue(issue('A-1', { duedate: '2026-12-14', issuetype: { name: 'Bug' }, description: null }), NOW);
  assert.deepEqual(rules(r), []);
});

test('a question stays open until someone else comments after it', () => {
  const ask = comment('ann', 'Which address should we use?', '2026-12-10T10:00:00Z');
  const self = comment('ann', 'Anyone?', '2026-12-10T11:00:00Z');
  const reply = comment('bob', 'Use the billing one.', '2026-12-11T10:00:00Z');
  assert.equal(openQuestions(issue('A-1', { comment: { comments: [ask, self] } })).length, 2);
  assert.equal(openQuestions(issue('A-1', { comment: { comments: [reply, ask, self] } })).length, 0);
  assert.equal(openQuestions(issue('A-1', { comment: { comments: [comment('ann', 'See https://x.test/a?b=1', NOW.toISOString())] } })).length, 0);
});

test('release: chain, outside dependency and unblock order', () => {
  const r = evaluateRelease([
    issue('A-1'),
    issue('A-2', { issuelinks: [blockedBy('A-1'), blockedBy('X-9')] }),
    issue('A-3', { issuelinks: [blockedBy('A-2')] }),
  ], NOW);
  assert.equal(r.decision, 'NO-GO');
  assert.deepEqual(r.unblockFirst.map((u) => [u.key, u.unblocks]), [
    ['A-1', ['A-2', 'A-3']], ['X-9', ['A-2', 'A-3']], ['A-2', ['A-3']],
  ]);
  assert.deepEqual(r.outside.map((o) => o.blocker), ['X-9']);
  assert.deepEqual(r.circular, []);
  assert.equal(r.issues[0].verdict, 'BLOCKED');
});

test('release: circular links are reported and do not loop forever', () => {
  const r = evaluateRelease([
    issue('A-1', { issuelinks: [blockedBy('A-2')] }),
    issue('A-2', { issuelinks: [blockedBy('A-1')] }),
  ], NOW);
  assert.deepEqual(r.circular.sort(), ['A-1', 'A-2']);
});

test('release decisions', () => {
  assert.equal(evaluateRelease([], NOW).decision, 'EMPTY');
  assert.equal(evaluateRelease([issue('A-1', { status: DONE })], NOW).decision, 'GO');
  assert.equal(evaluateRelease([issue('A-1')], NOW).decision, 'NOT YET');
  const asked = issue('A-1', { status: DONE, comment: { comments: [comment('ann', 'Is this safe?', NOW.toISOString())] } });
  assert.equal(evaluateRelease([asked], NOW).decision, 'GO WITH CAUTION');
});
