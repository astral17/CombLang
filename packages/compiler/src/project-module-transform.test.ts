import { describe, expect, test } from 'vitest';

import { linkSourceProject } from '@comblang/language';
import { offsetToPosition } from '@comblang/shared';

import { transformProjectTestModule } from './project-module-transform.js';

describe('project test module source maps', () => {
  test('maps emitted JavaScript positions through erased types and blank lines', () => {
    const source = `type Message = string;

const message: Message = 'mapped';

test('mapped source', () => {
  throw new Error(message);
});`;
    const linked = linkSourceProject({
      circuitEntry: 'main.ts',
      testEntry: 'tests/circuit.test.ts',
      files: [
        { path: 'main.ts', text: 'const output = new Network();' },
        { path: 'tests/circuit.test.ts', text: source },
      ],
    });
    const module = linked?.test?.modules.find(({ file }) => file.path === 'tests/circuit.test.ts');
    if (module === undefined) throw new Error('Expected the linked project test module.');

    const program = transformProjectTestModule(module.file, module);
    const generatedOffset = program.code.indexOf('throw new Error(message)');
    expect(generatedOffset).toBeGreaterThanOrEqual(0);
    const generatedPrefix = program.code.slice(0, generatedOffset);
    const generatedLine = generatedPrefix.split('\n').length;
    const generatedColumn = generatedPrefix.length - generatedPrefix.lastIndexOf('\n');
    const span = program.mapGeneratedPosition(generatedLine, generatedColumn);

    expect(span).toBeDefined();
    expect(span?.fileId).toBe(module.file.id);
    expect(offsetToPosition(source, span!.start).line + 1).toBe(6);
    expect(source.slice(span!.start, span!.end)).toContain('throw new Error(message)');
  });
});
