import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, { Button, Inline, SectionMessage, Spinner, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';
import { Finding, Verdict } from './shared';

const HEADLINE = {
  READY: 'Nothing is holding this back.',
  'NOT DONE YET': 'No risks found. The work is just not finished.',
  'AT RISK': 'It can move, but check these first.',
  BLOCKED: 'This cannot ship yet.',
};

const Panel = () => {
  const [report, setReport] = useState(null);

  const load = useCallback(() => {
    setReport(null);
    invoke('checkIssue')
      .then(setReport)
      .catch(() => setReport({ error: 'ShipCheck could not load. Please try again.' }));
  }, []);
  useEffect(load, [load]);

  if (!report) return <Spinner label="Checking readiness" />;
  if (report.error) return <SectionMessage appearance="error"><Text>{report.error}</Text></SectionMessage>;

  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center">
        <Verdict value={report.verdict} />
        <Text>{HEADLINE[report.verdict]}</Text>
      </Inline>
      {report.findings.map((finding) => (
        <Finding key={finding.rule + finding.evidence} finding={finding} />
      ))}
      <Inline><Button appearance="subtle" onClick={load}>Check again</Button></Inline>
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><Panel /></React.StrictMode>);
