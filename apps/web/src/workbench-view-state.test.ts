import { describe, expect, test } from 'vitest';

import {
  activateWorkbenchDocument,
  activateWorkbenchMobilePanel,
  activateWorkbenchOutput,
  initialWorkbenchViewState,
  isEditableDocumentSnapshotCurrent,
  isWorkbenchTestRunSnapshotCurrent,
  selectWorkbenchTest,
  testCaseDisplayStatus,
} from './workbench-view-state.js';

describe('workbench view state', () => {
  test('keeps document navigation and live/test inspection contexts distinct', () => {
    const testContext = selectWorkbenchTest(initialWorkbenchViewState, 12, 1);
    expect(testContext).toMatchObject({
      activeDocument: 'tests',
      activeOutput: 'tests',
      mobilePanel: 'values',
      inspectionContext: { kind: 'test', runRevision: 12, resultIndex: 1 },
    });

    const source = activateWorkbenchDocument(testContext, 'source');
    expect(source).toMatchObject({
      activeDocument: 'source',
      inspectionContext: { kind: 'workspace' },
    });
    expect(activateWorkbenchOutput(source, 'blueprint-import')).toMatchObject({
      activeOutput: 'blueprint-import',
      mobilePanel: 'output',
    });
    expect(activateWorkbenchMobilePanel(source, 'files').mobilePanel).toBe('files');
  });

  test('rejects same-length edits and mismatched editor snapshots', () => {
    const sourceSnapshot = { document: 'source' as const, revision: 4, text: 'let x = 1;' };
    const testSnapshot = { document: 'tests' as const, revision: 9, text: 'test("a", () => {});' };
    expect(isEditableDocumentSnapshotCurrent(sourceSnapshot, sourceSnapshot)).toBe(true);
    expect(
      isEditableDocumentSnapshotCurrent(sourceSnapshot, {
        ...sourceSnapshot,
        text: 'let y = 1;',
      }),
    ).toBe(false);
    expect(
      isEditableDocumentSnapshotCurrent(testSnapshot, {
        ...testSnapshot,
        text: 'test("b", () => {});',
      }),
    ).toBe(false);
    expect(
      isEditableDocumentSnapshotCurrent(sourceSnapshot, {
        ...sourceSnapshot,
        document: 'tests',
      }),
    ).toBe(false);
  });

  test('accepts a run only while both source and test snapshots still match', () => {
    const snapshot = {
      runRevision: 6,
      source: { document: 'source' as const, revision: 3, text: 'const output = new Network();' },
      tests: { document: 'tests' as const, revision: 8, text: 'test("case", () => {});' },
    };
    expect(isWorkbenchTestRunSnapshotCurrent(snapshot, snapshot)).toBe(true);
    expect(
      isWorkbenchTestRunSnapshotCurrent(snapshot, {
        ...snapshot,
        tests: { ...snapshot.tests, text: 'test("edit", () => {});' },
      }),
    ).toBe(false);
    expect(
      isWorkbenchTestRunSnapshotCurrent(snapshot, {
        ...snapshot,
        source: { ...snapshot.source, revision: 4 },
      }),
    ).toBe(false);
  });

  test('maps only actual test outcomes to result labels', () => {
    expect(testCaseDisplayStatus(undefined)).toBe('pending');
    expect(testCaseDisplayStatus('passed')).toBe('passed');
    expect(testCaseDisplayStatus('failed')).toBe('failed');
    expect(testCaseDisplayStatus('unexpected-status')).toBe('unknown');
  });
});
