import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sourceProjectLimits } from '@comblang/language';

import { SOURCE_DRAFT_KEY } from './source-draft.js';
import { TEST_DRAFT_KEY } from './test-draft.js';
import {
  addWorkbenchProjectFile,
  createWorkbenchProject,
  editWorkbenchProjectFile,
  loadWorkbenchProject,
  saveWorkbenchProject,
  setWorkbenchActiveFile,
  setWorkbenchCircuitEntry,
  setWorkbenchTestEntry,
  WORKBENCH_PROJECT_KEY,
} from './workbench-project.js';

function storage(seed: Record<string, string> = {}) {
  const values = new Map(Object.entries(seed));
  return {
    values,
    getItem(key: string) {
      return values.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      values.set(key, value);
    },
  };
}

const examples = { source: 'const output = new Network();', tests: 'test("sample", () => {});' };
const mainSource = readFileSync(new URL('./main.ts', import.meta.url), 'utf8');

describe('multi-file workbench project state', () => {
  it('migrates legacy drafts exactly, including an empty draft, without removing legacy keys', () => {
    const local = storage();
    const legacy = storage({
      [SOURCE_DRAFT_KEY]: '',
      [TEST_DRAFT_KEY]: '  test("kept", () => {});\n',
    });

    const loaded = loadWorkbenchProject(local, legacy, examples.source, examples.tests);

    expect(loaded.migrated).toBe(true);
    expect(loaded.project.snapshot.files).toEqual([
      { path: 'main.factorio.ts', text: '' },
      { path: 'circuit.test.ts', text: '  test("kept", () => {});\n' },
    ]);
    expect(legacy.values.get(SOURCE_DRAFT_KEY)).toBe('');
    expect(legacy.values.get(TEST_DRAFT_KEY)).toBe('  test("kept", () => {});\n');
    expect(local.values.has(WORKBENCH_PROJECT_KEY)).toBe(true);
  });

  it('uses examples only when both legacy drafts are absent', () => {
    const loaded = loadWorkbenchProject(storage(), storage(), examples.source, examples.tests);
    expect(loaded.migrated).toBe(false);
    expect(loaded.project.snapshot.files.map(({ text }) => text)).toEqual([
      examples.source,
      examples.tests,
    ]);
  });

  it('never replaces an existing valid project when legacy drafts differ', () => {
    const original = JSON.stringify({
      snapshot: {
        files: [{ path: 'src/circuit.ts', text: 'const original = 1;' }],
        circuitEntry: 'src/circuit.ts',
      },
      activeFile: 'src/circuit.ts',
    });
    const local = storage({ [WORKBENCH_PROJECT_KEY]: original });
    const legacy = storage({
      [SOURCE_DRAFT_KEY]: 'legacy changed',
      [TEST_DRAFT_KEY]: 'legacy test',
    });

    const loaded = loadWorkbenchProject(local, legacy, examples.source, examples.tests);

    expect(loaded.project.snapshot.files).toEqual([
      { path: 'src/circuit.ts', text: 'const original = 1;' },
    ]);
    expect(loaded.migrated).toBe(false);
    expect(local.values.get(WORKBENCH_PROJECT_KEY)).toBe(original);
  });

  it('reloads every file, active selection, and entry role from the saved project', () => {
    const local = storage();
    const created = createWorkbenchProject(
      {
        files: [
          { path: 'src/circuit.ts', text: 'const output = new Network();' },
          { path: 'src/helper.ts', text: '' },
          { path: 'qa/suite.ts', text: 'test("reload", () => {});' },
        ],
        circuitEntry: 'src/circuit.ts',
        testEntry: 'qa/suite.ts',
      },
      'src/helper.ts',
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    expect(saveWorkbenchProject(local, created.project)).toBe(true);
    const restored = loadWorkbenchProject(local, storage(), examples.source, examples.tests);

    expect(restored.project).toEqual(created.project);
    expect(restored.project.activeFile).toBe('src/helper.ts');
    expect(restored.project.snapshot.circuitEntry).toBe('src/circuit.ts');
    expect(restored.project.snapshot.testEntry).toBe('qa/suite.ts');
  });

  it('does not discard in-memory text when storage writes fail', () => {
    const project = createWorkbenchProject({
      files: [{ path: 'circuit.ts', text: 'before' }],
      circuitEntry: 'circuit.ts',
    });
    expect(project.ok).toBe(true);
    if (!project.ok) return;
    const edited = editWorkbenchProjectFile(project.project, 'circuit.ts', 'after');
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;

    expect(
      saveWorkbenchProject(
        {
          getItem: () => null,
          setItem: () => {
            throw new Error('quota');
          },
        },
        edited.project,
      ),
    ).toBe(false);
    expect(edited.project.snapshot.files[0]?.text).toBe('after');
  });

  it('keeps both legacy drafts available when saving the initial migration hits quota', () => {
    const legacy = storage({
      [SOURCE_DRAFT_KEY]: 'legacy circuit',
      [TEST_DRAFT_KEY]: 'legacy tests',
    });
    const local = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
    };

    const loaded = loadWorkbenchProject(local, legacy, examples.source, examples.tests);

    expect(loaded.migrated).toBe(true);
    expect(loaded.saveMessage?.toLowerCase()).toContain('legacy drafts remain unchanged');
    expect(legacy.values.get(SOURCE_DRAFT_KEY)).toBe('legacy circuit');
    expect(legacy.values.get(TEST_DRAFT_KEY)).toBe('legacy tests');
  });

  it('recovers from an oversized legacy source without replacing either legacy draft', () => {
    const oversizedSource = 'x'.repeat(sourceProjectLimits.sourceBytes + 1);
    const legacy = storage({
      [SOURCE_DRAFT_KEY]: oversizedSource,
      [TEST_DRAFT_KEY]: 'legacy tests',
    });
    const local = storage();

    const loaded = loadWorkbenchProject(local, legacy, examples.source, examples.tests);

    expect(loaded.migrated).toBe(false);
    expect(loaded.writable).toBe(false);
    expect(loaded.project.snapshot.files.map(({ text }) => text)).toEqual([
      examples.source,
      examples.tests,
    ]);
    expect(loaded.saveMessage).toContain('exceeds the');
    expect(loaded.saveMessage).toContain(SOURCE_DRAFT_KEY);
    expect(loaded.saveMessage?.toLowerCase()).toContain('copy');
    expect(local.values.has(WORKBENCH_PROJECT_KEY)).toBe(false);
    expect(legacy.values.get(SOURCE_DRAFT_KEY)).toBe(oversizedSource);
    expect(legacy.values.get(TEST_DRAFT_KEY)).toBe('legacy tests');
  });

  it('preserves each file draft when opening other files, including empty text', () => {
    const initial = createWorkbenchProject({
      files: [
        { path: 'src/circuit.ts', text: 'circuit' },
        { path: 'src/helper.ts', text: '' },
        { path: 'tests/run.ts', text: 'test' },
      ],
      circuitEntry: 'src/circuit.ts',
      testEntry: 'tests/run.ts',
    });
    expect(initial.ok).toBe(true);
    if (!initial.ok) return;
    const opened = setWorkbenchActiveFile(initial.project, 'src/helper.ts');
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.project.snapshot.files[1]?.text).toBe('');
    const edited = editWorkbenchProjectFile(opened.project, 'src/helper.ts', 'export const x = 1;');
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.project.snapshot.files.map(({ text }) => text)).toEqual([
      'circuit',
      'export const x = 1;',
      'test',
    ]);
  });

  it('validates paths and keeps circuit, test, and active-file roles distinct', () => {
    const initial = createWorkbenchProject({
      files: [
        { path: 'circuit.ts', text: '' },
        { path: 'test.ts', text: '' },
      ],
      circuitEntry: 'circuit.ts',
      testEntry: 'test.ts',
    });
    expect(initial.ok).toBe(true);
    if (!initial.ok) return;
    const invalid = addWorkbenchProjectFile(initial.project, '../outside.ts');
    expect(invalid.ok).toBe(false);
    const added = addWorkbenchProjectFile(initial.project, 'lib/shared.ts');
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const circuit = setWorkbenchCircuitEntry(added.project, 'lib/shared.ts');
    expect(circuit.ok).toBe(true);
    if (!circuit.ok) return;
    const rejectedTestRole = setWorkbenchTestEntry(circuit.project, 'lib/shared.ts');
    expect(rejectedTestRole.ok).toBe(false);
    const noTests = setWorkbenchTestEntry(circuit.project, undefined);
    expect(noTests.ok).toBe(true);
    if (noTests.ok) expect(noTests.project.snapshot.testEntry).toBeUndefined();
  });

  it('leaves malformed existing saved data untouched', () => {
    const malformed = '{not json';
    const local = storage({ [WORKBENCH_PROJECT_KEY]: malformed });
    const legacy = storage({
      [SOURCE_DRAFT_KEY]: 'recoverable source',
      [TEST_DRAFT_KEY]: 'recoverable tests',
    });
    const loaded = loadWorkbenchProject(local, legacy, examples.source, examples.tests);
    expect(loaded.writable).toBe(false);
    expect(local.values.get(WORKBENCH_PROJECT_KEY)).toBe(malformed);
    expect(loaded.saveMessage).toContain('left untouched');
    expect(loaded.saveMessage).toContain(SOURCE_DRAFT_KEY);
    expect(loaded.saveMessage).toContain(TEST_DRAFT_KEY);
    expect(legacy.values.get(SOURCE_DRAFT_KEY)).toBe('recoverable source');
    expect(legacy.values.get(TEST_DRAFT_KEY)).toBe('recoverable tests');
  });

  it('keeps legacy drafts read-only after project storage takes ownership', () => {
    expect(mainSource).not.toContain('saveSourceDraft(');
    expect(mainSource).not.toContain('saveTestDraft(');
  });
});
