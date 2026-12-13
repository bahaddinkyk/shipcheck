import Resolver from '@forge/resolver';
import { evaluateIssue, evaluateRelease } from './core/readiness.js';
import {
  UserError, cleanProjectKey, createSampleRelease, getIssue, getReleaseIssues, getVersions,
} from './jira.js';

async function safely(work) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    console.error(error.message);
    return { error: 'ShipCheck could not read Jira just now. Please try again.' };
  }
}

const openVersions = async (projectKey) =>
  (await getVersions(projectKey))
    .filter((v) => !v.archived)
    .map((v) => ({ name: v.name, released: Boolean(v.released), releaseDate: v.releaseDate || null }));

const releaseReport = async (projectKey, versionName) => {
  const { issues, truncated } = await getReleaseIssues(projectKey, versionName);
  return { project: cleanProjectKey(projectKey), version: versionName, truncated, ...evaluateRelease(issues) };
};

// ---- UI ----
const resolver = new Resolver();

resolver.define('checkIssue', ({ context }) =>
  safely(async () => evaluateIssue(await getIssue(context.extension?.issue?.key))));

resolver.define('listVersions', ({ context }) =>
  safely(async () => ({ versions: await openVersions(context.extension?.project?.key) })));

resolver.define('checkRelease', ({ context, payload }) =>
  safely(() => releaseReport(context.extension?.project?.key, payload.versionName)));

resolver.define('createSample', ({ context }) =>
  safely(() => createSampleRelease(context.extension?.project?.key, context.accountId)));

export const handler = resolver.getDefinitions();

// ---- Rovo agent actions and MCP tools ----
export const checkIssueAction = (payload) =>
  safely(async () => evaluateIssue(await getIssue(payload.issueKey || payload.context?.jira?.issueKey)));

export const checkReleaseAction = (payload) =>
  safely(async () => {
    const projectKey = payload.projectKey || payload.context?.jira?.projectKey;
    if (payload.versionName) return releaseReport(projectKey, payload.versionName);
    return {
      message: 'No version was given. Ask which one to check.',
      versions: await openVersions(projectKey),
    };
  });
