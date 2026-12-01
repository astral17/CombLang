import { describe, expect, it } from 'vitest';
import { sourceFileId } from '@comblang/shared';

import {
  projectDefinitionResponseMatches,
  type ProjectDefinitionResponse,
} from './project-definition.js';

const pending = {
  requestId: 7,
  sourceRevision: 12,
  filePath: 'src/main.ts',
  offset: 45,
};
const response: ProjectDefinitionResponse = {
  kind: 'project-definition',
  ...pending,
  target: {
    declaration: { fileId: sourceFileId('lib/value.ts'), start: 5, end: 10 },
    label: 'value',
  },
};

describe('project definition navigation freshness', () => {
  it('accepts only the matching request, source revision, mounted file and caret', () => {
    expect(projectDefinitionResponseMatches(response, pending, pending)).toBe(true);
    expect(projectDefinitionResponseMatches({ ...response, requestId: 6 }, pending, pending)).toBe(
      false,
    );
    expect(
      projectDefinitionResponseMatches(response, pending, { ...pending, sourceRevision: 13 }),
    ).toBe(false);
    expect(
      projectDefinitionResponseMatches(response, pending, {
        ...pending,
        filePath: 'src/renamed.ts',
      }),
    ).toBe(false);
    expect(projectDefinitionResponseMatches(response, pending, { ...pending, offset: 46 })).toBe(
      false,
    );
    expect(projectDefinitionResponseMatches(response, undefined, pending)).toBe(false);
  });
});
