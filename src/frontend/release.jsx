import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, DynamicTable, Heading, Inline, LoadingButton, SectionMessage, Select, Spinner, Stack, Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { IssueLink, Verdict } from './shared';

const toOption = (v) => ({ label: v.released ? `${v.name} (released)` : v.name, value: v.name });

const Report = ({ report }) => {
  const { counts, unblockFirst, outside, circular, issues } = report;
  return (
    <Stack space="space.300">
      <Inline space="space.150" alignBlock="center">
        <Verdict value={report.decision} />
        <Text>
          {counts.done} of {counts.total} done · {counts.blocked} blocked · {counts.atRisk} at risk · {counts.ready} ready
        </Text>
      </Inline>
      {report.truncated && <Text>Only the first {counts.total} issues were checked.</Text>}

      {unblockFirst.length > 0 && (
        <Stack space="space.100">
          <Heading size="small">Unblock these first</Heading>
          {unblockFirst.slice(0, 5).map((item) => (
            <Inline key={item.key} space="space.100">
              <IssueLink issueKey={item.key} />
              <Text>
                {item.summary} ({item.status}) frees {item.unblocks.length}: {item.unblocks.join(', ')}
                {item.inRelease ? '' : ' · not in this release'}
              </Text>
            </Inline>
          ))}
        </Stack>
      )}

      {outside.length > 0 && (
        <SectionMessage appearance="warning" title="Hidden dependencies outside this release">
          <Stack space="space.050">
            {outside.map((d) => (
              <Text key={d.issue + d.blocker}>{d.issue} waits for {d.blocker} "{d.summary}" ({d.status}), which is not part of this release.</Text>
            ))}
          </Stack>
        </SectionMessage>
      )}

      {circular.length > 0 && (
        <SectionMessage appearance="error" title="Circular dependency">
          <Text>{circular.join(', ')} block each other. Remove one of the links.</Text>
        </SectionMessage>
      )}

      <DynamicTable
        head={{ cells: [{ key: 'key', content: 'Issue' }, { key: 'sum', content: 'Summary' }, { key: 'v', content: 'Verdict' }, { key: 'why', content: 'Why' }] }}
        rows={issues.map((issue) => ({
          key: issue.key,
          cells: [
            { content: <IssueLink issueKey={issue.key} /> },
            { content: <Text>{issue.summary}</Text> },
            { content: <Verdict value={issue.verdict} /> },
            { content: <Text>{issue.findings.map((f) => f.title).join(' · ') || issue.status}</Text> },
          ],
        }))}
        rowsPerPage={25}
      />
    </Stack>
  );
};

const ReleasePage = () => {
  const [versions, setVersions] = useState(null);
  const [selected, setSelected] = useState(null);
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [error, setError] = useState(null);

  const loadVersions = async () => {
    const data = await invoke('listVersions');
    if (data.error) setError(data.error);
    setVersions(data.versions || []);
    return data.versions || [];
  };

  const check = async (name) => {
    setSelected(name);
    setReport(null);
    setError(null);
    setBusy(true);
    try {
      const data = await invoke('checkRelease', { versionName: name });
      if (data.error) setError(data.error);
      else setReport(data);
    } catch (e) {
      setError('The check did not finish. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  // Answer straight away for the next unreleased version instead of waiting for a pick.
  useEffect(() => {
    loadVersions()
      .then((list) => {
        const next = list.find((v) => !v.released);
        return next && check(next.name);
      })
      .catch(() => { setVersions([]); setError('Could not load versions.'); });
  }, []);

  const seed = async () => {
    setSeeding(true);
    setError(null);
    try {
      const data = await invoke('createSample');
      if (data.error) setError(data.error);
      else {
        await loadVersions();
        await check(data.version);
      }
    } catch (e) {
      setError('Could not create the sample release.');
    } finally {
      setSeeding(false);
    }
  };

  if (!versions) return <Spinner label="Loading versions" />;

  return (
    <Stack space="space.200">
      <Heading size="medium">Is this release ready to ship?</Heading>
      {versions.length > 0 ? (
        <Select
          placeholder="Pick a version"
          options={versions.map(toOption)}
          value={versions.map(toOption).find((o) => o.value === selected) || null}
          onChange={(option) => option && check(option.value)}
        />
      ) : (
        <Text>This project has no versions yet. Create one in Releases, or add the sample below.</Text>
      )}
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      {busy && <Spinner label="Checking the release" />}
      {report && report.decision === 'EMPTY' && <Text>No issues are assigned to this version.</Text>}
      {report && report.decision !== 'EMPTY' && <Report report={report} />}
      <Inline space="space.100">
        {selected && <Button appearance="subtle" onClick={() => check(selected)}>Check again</Button>}
        {!versions.some((v) => v.name.startsWith('ShipCheck sample')) && (
          <LoadingButton appearance="subtle" isLoading={seeding} onClick={seed}>
            Add a sample release (creates 6 issues in this project)
          </LoadingButton>
        )}
      </Inline>
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><ReleasePage /></React.StrictMode>);
