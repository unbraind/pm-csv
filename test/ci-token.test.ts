import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parse } from 'yaml';

/** One workflow step, as far as this contract reads it. */
interface Step { run?: string; env?: Record<string, string> }

test('CI authenticates every step that runs tests or the release gate', () => {
  for (const [file, count] of [['ci.yml', 3], ['ci-deep.yml', 2]] as const) {
    const workflow = parse(readFileSync(`.github/workflows/${file}`, 'utf8')) as { jobs: Record<string, { steps?: Step[] }> };
    const steps = Object.values(workflow.jobs).flatMap(job => job.steps ?? [])
      .filter(step => /\b(?:npm|bun) (?:test|run (?:test|release:check|coverage)\b)|node --test/u.test(step.run ?? ''));
    assert.equal(steps.length, count, file);
    for (const step of steps) assert.equal(step.env?.GH_TOKEN, '${{ github.token }}', step.run);
  }
});
