// End to end against a small in-memory Jira: seed the sample, then read it back.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SAMPLE_VERSION, createSampleRelease, getReleaseIssues, cleanIssueKey, cleanProjectKey, useRequest, UserError,
} from '../src/jira.js';
import { evaluateRelease } from '../src/core/readiness.js';

const TODO = { name: 'To Do', statusCategory: { key: 'new' } };
const DONE = { name: 'Done', statusCategory: { key: 'done' } };

function fakeJira() {
  const issues = new Map();
  const versions = [];
  const reply = (body, status = 200) => ({
    ok: status < 300, status, text: async () => (body === undefined ? '' : JSON.stringify(body)),
  });
  const view = (issue) => issue && { key: issue.key, fields: issue.fields };
  // Like Jira, a linked issue only carries a summary and a status.
  const brief = (issue) => ({ key: issue.key, fields: { summary: issue.fields.summary, get status() { return issue.fields.status; } } });

  return async (path, options) => {
    const url = typeof path === 'string' ? path : path.value;
    const body = options.body ? JSON.parse(options.body) : null;
    // A Turkish site: built-in names are translated unless the caller forces English.
    const english = options.headers['X-Force-Accept-Language'] === 'true' && options.headers['Accept-Language'] === 'en-US';
    const names = english ? ['Sub-task', 'Epic', 'Task', 'Story', 'Bug'] : ['Alt görev', 'Epik', 'Görev', 'Hikaye', 'Hata'];
    if (url === '/rest/api/3/project/DEMO') {
      const level = [-1, 1, 0, 0, 0];
      return reply({ id: '10000', issueTypes: names.map((name, i) => ({ id: String(i), name, hierarchyLevel: level[i], subtask: i === 0 })) });
    }
    if (url === '/rest/api/3/project/DEMO/versions') return reply(versions);
    if (url === '/rest/api/3/version') {
      versions.push({ id: '500', name: body.name });
      return reply({ id: '500', name: body.name }, 201);
    }
    if (url === '/rest/api/3/issue') {
      const key = `DEMO-${issues.size + 1}`;
      assert.ok(Number(body.fields.issuetype.id) >= 2, 'the sample must not use subtasks or epics');
      const type = names[body.fields.issuetype.id];
      issues.set(key, { key, fields: { ...body.fields, issuetype: { name: type }, status: TODO, issuelinks: [], subtasks: [], comment: { comments: [] }, updated: new Date().toISOString() } });
      return reply({ key }, 201);
    }
    if (url === '/rest/api/3/issueLink') {
      // Jira: inwardIssue blocks outwardIssue, so the blocked issue lists it as inwardIssue.
      const blocker = issues.get(body.inwardIssue.key);
      const blocked = issues.get(body.outwardIssue.key);
      const type = { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };
      blocked.fields.issuelinks.push({ type, inwardIssue: brief(blocker) });
      blocker.fields.issuelinks.push({ type, outwardIssue: brief(blocked) });
      return reply(undefined, 201);
    }
    let match = url.match(/^\/rest\/api\/3\/issue\/(DEMO-\d+)\/comment$/);
    if (match) {
      issues.get(match[1]).fields.comment.comments.push({ body: body.body, author: { accountId: 'me', displayName: 'Me' }, created: new Date().toISOString() });
      return reply({}, 201);
    }
    match = url.match(/^\/rest\/api\/3\/issue\/(DEMO-\d+)\/transitions$/);
    if (match && !body) return reply({ transitions: [{ id: '31', to: DONE }] });
    if (match) {
      issues.get(match[1]).fields.status = DONE;
      return reply(undefined, 204);
    }
    if (url === '/rest/api/3/search/jql') {
      const found = [...issues.values()].filter((i) => i.fields.fixVersions?.length);
      const start = Number(body.nextPageToken || 0);
      const next = start + 2;
      return reply({ issues: found.slice(start, next).map(view), isLast: next >= found.length, nextPageToken: String(next) });
    }
    return reply({ message: `no route for ${url}` }, 404);
  };
}

test('keys are validated before they reach a URL or a query', () => {
  assert.equal(cleanProjectKey(' demo '), 'DEMO');
  assert.equal(cleanIssueKey('demo-12'), 'DEMO-12');
  for (const bad of ['', 'D', 'DEMO" OR project != "X', '../x', undefined]) {
    assert.throws(() => cleanProjectKey(bad), UserError);
  }
  assert.throws(() => cleanIssueKey('DEMO-1/../../x'), UserError);
});

test('sample release tells the story the app is meant to show', async () => {
  useRequest(fakeJira());
  const made = await createSampleRelease('DEMO', 'me');
  assert.equal(made.created.length, 6);
  await assert.rejects(() => createSampleRelease('DEMO', 'me'), UserError);

  const { issues, truncated } = await getReleaseIssues('DEMO', SAMPLE_VERSION);
  assert.equal(issues.length, 5);
  assert.equal(truncated, false);

  const report = evaluateRelease(issues);
  assert.equal(report.decision, 'NO-GO');
  assert.deepEqual(report.counts, { total: 5, done: 1, ready: 1, notDone: 1, atRisk: 1, blocked: 2 });
  assert.equal(report.unblockFirst[0].key, 'DEMO-1');
  assert.deepEqual(report.unblockFirst[0].unblocks, ['DEMO-2', 'DEMO-3']);
  assert.deepEqual(report.outside.map((o) => o.blocker), ['DEMO-6']);
  useRequest();
});

// "type": "module" makes Forge's bundler treat default imports strictly and the resolver crashes on load.
test('the package stays in the module mode Forge expects', async () => {
  const { readFile } = await import('node:fs/promises');
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.type, undefined);
});
