import { describe, expect, it } from 'vitest';
import { sourceFileId } from '@comblang/shared';

import {
  projectOperatorExplanationResponseMatches,
  type ProjectOperatorExplanationResponse,
} from './project-definition.js';

const pending = {
  requestId: 8,
  sourceRevision: 14,
  filePath: 'src/main.ts',
  offset: 45,
  role: 'circuit' as const,
  bias: 'exact' as const,
};
const response: ProjectOperatorExplanationResponse = {
  kind: 'project-operator-explanation',
  ...pending,
  explanation: {
    operator: '*',
    domain: 'circuit-arithmetic',
    span: { fileId: sourceFileId('src/main.ts'), start: 45, end: 46 },
  },
};

describe('project operator explanation freshness', () => {
  it('accepts only the latest request for the active revision, file, role and position', () => {
    expect(projectOperatorExplanationResponseMatches(response, pending, pending)).toBe(true);
    expect(
      projectOperatorExplanationResponseMatches({ ...response, requestId: 7 }, pending, pending),
    ).toBe(false);
    expect(
      projectOperatorExplanationResponseMatches(response, pending, {
        ...pending,
        sourceRevision: 15,
      }),
    ).toBe(false);
    expect(
      projectOperatorExplanationResponseMatches(response, pending, {
        ...pending,
        filePath: 'src/other.ts',
      }),
    ).toBe(false);
    expect(
      projectOperatorExplanationResponseMatches(response, pending, { ...pending, offset: 46 }),
    ).toBe(false);
    expect(
      projectOperatorExplanationResponseMatches(response, pending, { ...pending, role: 'test' }),
    ).toBe(false);
    expect(projectOperatorExplanationResponseMatches(response, undefined, pending)).toBe(false);
  });
});
