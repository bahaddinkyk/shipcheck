// The only file that talks to Jira. Every call runs with the current user's permissions.
import api, { route } from '@forge/api';
import { textToAdf } from './core/adf.js';

export const FIELDS = ['summary', 'status', 'assignee', 'priority', 'issuetype', 'description', 'comment', 'issuelinks', 'subtasks', 'duedate', 'updated', 'labels'];
const PROJECT_KEY = /^[A-Z][A-Z0-9_]+$/;
const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;
const MAX_ISSUES = 200;

export class UserError extends Error {}

const forgeRequest = (path, options) => api.asUser().requestJira(path, options);

// Jira translates built-in names such as issue types into the user's language.
// The readiness rules and the sample data match the English names, so ask for those.
const HEADERS = {
  Accept: 'application/json',
  'Content-Type': 'application/json',
  'Accept-Language': 'en-US',
  'X-Force-Accept-Language': 'true',
};
let request = forgeRequest;
export const useRequest = (fn) => { request = fn || forgeRequest; };

async function call(path, { method = 'GET', body } = {}) {
  const response = await request(path, {
    method,
    headers: HEADERS,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    if (response.status === 404) throw new UserError('Not found, or you do not have access to it.');
    const error = new Error(`Jira returned ${response.status}: ${detail}`);
    error.status = response.status;
    throw error;
  }
  const text = await response.text();
  return text ? JSON.parse(text) : {};
}

export function cleanProjectKey(value) {
  const key = String(value || '').trim().toUpperCase();
  if (!PROJECT_KEY.test(key)) throw new UserError('That is not a valid project key.');
  return key;
}

export function cleanIssueKey(value) {
  const key = String(value || '').trim().toUpperCase();
  if (!ISSUE_KEY.test(key)) throw new UserError('That is not a valid issue key.');
  return key;
}

export const getIssue = (issueKey) =>
  call(route`/rest/api/3/issue/${cleanIssueKey(issueKey)}?fields=${FIELDS.join(',')}`);

export const getVersions = (projectKey) =>
  call(route`/rest/api/3/project/${cleanProjectKey(projectKey)}/versions`);

export async function getReleaseIssues(projectKey, versionName) {
  const version = String(versionName).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const jql = `project = "${cleanProjectKey(projectKey)}" AND fixVersion = "${version}" ORDER BY key ASC`;
  const issues = [];
  let nextPageToken;
  do {
    const page = await call(route`/rest/api/3/search/jql`, {
      method: 'POST',
      body: { jql, fields: FIELDS, maxResults: 100, ...(nextPageToken ? { nextPageToken } : {}) },
    });
    issues.push(...(page.issues || []));
    nextPageToken = page.isLast ? undefined : page.nextPageToken;
  } while (nextPageToken && issues.length < MAX_ISSUES);
  return { issues, truncated: Boolean(nextPageToken) };
}

// ---- Optional sample data, only created when someone presses the button ----

export const SAMPLE_VERSION = 'ShipCheck sample 1.0';

async function createIssue(fields, optional) {
  try {
    return await call(route`/rest/api/3/issue`, { method: 'POST', body: { fields: { ...fields, ...optional } } });
  } catch (error) {
    if (error.status !== 400) throw error;
    // Some project types hide due date or assignee on create. Keep the essentials.
    const { fixVersions } = optional;
    return call(route`/rest/api/3/issue`, { method: 'POST', body: { fields: { ...fields, ...(fixVersions ? { fixVersions } : {}) } } });
  }
}

export async function createSampleRelease(projectKey, accountId, now = new Date()) {
  const key = cleanProjectKey(projectKey);
  const project = await call(route`/rest/api/3/project/${key}`);
  const versions = await getVersions(key);
  if (versions.some((v) => v.name === SAMPLE_VERSION)) {
    throw new UserError('The sample release already exists in this project.');
  }
  // Only standard types: subtasks need a parent and epics sit above a release's work items.
  const types = (project.issueTypes || []).filter((t) => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
  if (!types.length) throw new UserError('This project has no standard issue type to create the sample with.');
  const named = (name) => types.find((t) => (t.untranslatedName || t.name) === name);
  const typeFor = (name) => ({ id: (named(name) || named('Task') || types[0]).id });
  const version = await call(route`/rest/api/3/version`, {
    method: 'POST',
    body: { name: SAMPLE_VERSION, projectId: Number(project.id) },
  });
  const me = accountId ? { assignee: { accountId } } : {};
  const make = (summary, type, description, { inRelease = true, extra = me } = {}) =>
    createIssue(
      { project: { key }, issuetype: typeFor(type), summary, description: textToAdf(description), labels: ['shipcheck-sample'] },
      { ...(inRelease ? { fixVersions: [{ id: version.id }] } : {}), ...extra },
    );

  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const webhook = await make('Verify payment webhook signatures', 'Task', 'Acceptance criteria: unsigned webhook calls are rejected.');
  const confirm = await make('Show order confirmation after checkout', 'Story', 'Acceptance criteria: the buyer sees an order number.');
  const receipt = await make('Email a receipt to the buyer', 'Story', 'Send a receipt after payment.');
  const privacy = await make('Update the privacy note on checkout', 'Task', 'Acceptance criteria: new legal text is live.', { extra: { duedate: yesterday, assignee: null } });
  const rounding = await make('Fix rounding in the cart total', 'Bug', 'Totals are off by one cent for some carts.');
  const fraud = await make('Publish fraud rules service (another team)', 'Task', 'Owned outside this release.', { inRelease: false });

  const block = (blocker, blocked) =>
    call(route`/rest/api/3/issueLink`, {
      method: 'POST',
      body: { type: { name: 'Blocks' }, inwardIssue: { key: blocker.key }, outwardIssue: { key: blocked.key } },
    });
  await block(webhook, confirm);
  await block(fraud, confirm);
  await block(confirm, receipt);

  await call(route`/rest/api/3/issue/${receipt.key}/comment`, {
    method: 'POST',
    body: { body: textToAdf('Which sender address should the receipt come from?') },
  });

  const { transitions = [] } = await call(route`/rest/api/3/issue/${rounding.key}/transitions`);
  const finish = transitions.find((t) => t.to?.statusCategory?.key === 'done');
  if (finish) {
    await call(route`/rest/api/3/issue/${rounding.key}/transitions`, { method: 'POST', body: { transition: { id: finish.id } } });
  }

  return { version: SAMPLE_VERSION, created: [webhook, confirm, receipt, privacy, rounding, fraud].map((i) => i.key) };
}
