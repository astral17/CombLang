import { describe, expect, it } from 'vitest';

import { inspectProjectFileReferences } from './project-file-reference.js';

describe('project file reference Worker payload', () => {
  it('returns cloneable AST reference spans for every file and preserves the request identity', () => {
    const response = inspectProjectFileReferences({
      kind: 'inspect-project-file-references',
      requestId: 42,
      snapshot: {
        circuitEntry: 'src/main.ts',
        files: [
          { path: 'src/main.ts', text: `import { value } from '../lib/value.ts';` },
          { path: 'unused/helper.ts', text: `const load = import('../lib/lazy.ts');` },
          { path: 'lib/value.ts', text: 'export const value = 1;' },
        ],
      },
    });

    expect(response).toMatchObject({ requestId: 42, ok: true });
    if (!response.ok) return;
    expect(response.references).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          importerPath: 'src/main.ts',
          kind: 'import',
          targetPath: 'lib/value.ts',
          safelyRewritable: true,
          specifierStart: 23,
          specifierEnd: 38,
        }),
        expect.objectContaining({
          importerPath: 'unused/helper.ts',
          kind: 'dynamic-import',
          targetPath: 'lib/lazy.ts',
          safelyRewritable: false,
        }),
      ]),
    );
    expect(() => structuredClone(response)).not.toThrow();
  });

  it('fails closed when the snapshot cannot be normalized', () => {
    expect(
      inspectProjectFileReferences({
        kind: 'inspect-project-file-references',
        requestId: 9,
        snapshot: { circuitEntry: '../outside.ts', files: [{ path: '../outside.ts', text: '' }] },
      }),
    ).toEqual({ kind: 'project-file-references', requestId: 9, ok: false });
  });
});
