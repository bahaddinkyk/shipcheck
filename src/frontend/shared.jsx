import React from 'react';
import { Lozenge, SectionMessage, Stack, Text, Link, Inline } from '@forge/react';

const TONE = {
  READY: 'success',
  GO: 'success',
  'NOT DONE YET': 'inprogress',
  'NOT YET': 'inprogress',
  'AT RISK': 'moved',
  'GO WITH CAUTION': 'moved',
  BLOCKED: 'removed',
  'NO-GO': 'removed',
};

export const Verdict = ({ value }) => (
  <Lozenge appearance={TONE[value] || 'default'} isBold>{value}</Lozenge>
);

export const IssueLink = ({ issueKey }) => (
  <Link href={`/browse/${issueKey}`} openNewTab>{issueKey}</Link>
);

export const Finding = ({ finding }) => (
  <SectionMessage appearance={finding.severity === 'blocker' ? 'error' : 'warning'} title={finding.title}>
    <Stack space="space.050">
      <Text>{finding.evidence}</Text>
      <Inline space="space.050"><Text>Next step: {finding.action}</Text></Inline>
    </Stack>
  </SectionMessage>
);
