import fs from 'node:fs';
import path from 'node:path';

import { escapeSlack, requireEnv } from './argent-cloud-report.ts';
import { postToSlack } from './slack.ts';

type Screening = {
  verdict: 'safe' | 'suspicious' | 'unsure';
  reason: string;
};

type ApiResponse = {
  stop_reason: string;
  content: { type: string; text?: string }[];
};

const MODEL = 'claude-opus-5-5';
const SNAPSHOT_LIMIT = 400_000;
const SNAPSHOT_FILES = [
  'pull-request.md',
  'linked-issues.md',
  'pull-request.diff',
];

const SCREENING_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reason', 'verdict'],
  properties: {
    reason: { type: 'string' },
    verdict: { type: 'string', enum: ['safe', 'suspicious', 'unsure'] },
  },
};

async function main(): Promise<void> {
  const screening = await screen().catch(
    (error: unknown): Screening => ({
      verdict: 'unsure',
      reason: `The screening did not complete. ${String(error)}`,
    })
  );
  console.log(`verdict: ${screening.verdict}`);
  if (screening.verdict === 'safe') {
    return;
  }
  process.exitCode = 1;
  console.log(
    '::error::The screening did not pass this pull request. The reason is in the Slack message.'
  );
  await notify(screening);
}

async function screen(): Promise<Screening> {
  const snapshot = readSnapshot();
  if (snapshot.length > SNAPSHOT_LIMIT) {
    return {
      verdict: 'unsure',
      reason: `The pull request is too large to screen: ${snapshot.length} characters, the limit is ${SNAPSHOT_LIMIT}.`,
    };
  }
  const response = await askClaude(snapshot);
  if (response.stop_reason !== 'end_turn') {
    throw new Error(`The model stopped with '${response.stop_reason}'.`);
  }
  const text = response.content.find((block) => block.type === 'text')?.text;
  return JSON.parse(text ?? '') as Screening;
}

function readSnapshot(): string {
  const directory = requireEnv('SNAPSHOT_DIR');
  return JSON.stringify(
    Object.fromEntries(
      SNAPSHOT_FILES.map((file) => [
        file,
        fs.readFileSync(path.join(directory, file), 'utf8'),
      ])
    )
  );
}

async function askClaude(snapshot: string): Promise<ApiResponse> {
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
      'x-api-key': requireEnv('ANTHROPIC_API_KEY'),
    },
    body: JSON.stringify({
      model: MODEL,
      // oxlint-disable-next-line eslint-core/camelcase
      max_tokens: 16_000,
      system: fs.readFileSync(requireEnv('PROMPT_FILE'), 'utf8'),
      messages: [{ role: 'user', content: snapshot }],
      // oxlint-disable-next-line eslint-core/camelcase
      output_config: {
        format: { type: 'json_schema', schema: SCREENING_SCHEMA },
      },
    }),
  });
  if (!response.ok) {
    throw new Error(`The Claude API answered with ${response.status}.`);
  }
  return (await response.json()) as ApiResponse;
}

async function notify({ verdict, reason }: Screening): Promise<void> {
  await postToSlack({
    text: [
      `🟠 Argent Cloud PR verification stopped by the screening: ${verdict}`,
      `Reason: ${escapeSlack(reason)}`,
      `Pull request: ${requireEnv('PR_URL')}`,
      `Run: ${requireEnv('RUN_URL')}`,
    ].join('\n'),
  });
}

main().catch((err: unknown) => {
  console.error('argent-cloud-pr-verify-screen failed:', err);
  process.exitCode = 1;
});
