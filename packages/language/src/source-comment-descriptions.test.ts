import { describe, expect, test } from 'vitest';

import { sourceFileId, sourceSpan } from '@comblang/shared';

import {
  sourceCommentDescriptions,
  type SourceCommentSite,
} from './source-comment-descriptions.js';

const path = 'main.factorio.ts';
const fileId = sourceFileId(path);

function site(text: string, expression: string, ownerId = 'entity:1'): SourceCommentSite {
  const start = text.indexOf(expression);
  if (start < 0) throw new Error(`Could not find source expression: ${expression}`);
  return { ownerId, source: sourceSpan(fileId, start, start + expression.length) };
}

function descriptions(
  text: string,
  sites: readonly SourceCommentSite[],
): ReadonlyMap<string, string> {
  return sourceCommentDescriptions({ path, text }, fileId, sites);
}

describe('source comment descriptions', () => {
  test('joins the immediately preceding and trailing comments in source order', () => {
    const text = '// Main producer\nconst output = CC(1); // leaves the network\n';

    expect(descriptions(text, [site(text, 'CC(1)')])).toEqual(
      new Map([['entity:1', 'Main producer\nleaves the network']]),
    );
  });

  test('uses only an adjacent standalone comment and permits a trailing comment after a blank line', () => {
    const text = '// too far\n\nconst output = CC(1); // local note\n';

    expect(descriptions(text, [site(text, 'CC(1)')])).toEqual(
      new Map([['entity:1', 'local note']]),
    );
  });

  test('does not attach comments separated by code or a block comment', () => {
    const codeSeparated = '// not adjacent\nconst value = 1;\nconst output = CC(1);\n';
    const blockSeparated = '/* block */\nconst output = CC(1);\n';

    expect(descriptions(codeSeparated, [site(codeSeparated, 'CC(1)')])).toEqual(new Map());
    expect(descriptions(blockSeparated, [site(blockSeparated, 'CC(1)')])).toEqual(new Map());
  });

  test('uses only the immediately preceding standalone comment and skips function header comments', () => {
    const adjacentComments = '// older note\n// immediate note\nconst output = CC(1);\n';
    const functionHeader = '// describes the helper\nfunction make() { return CC(1); }\n';

    expect(descriptions(adjacentComments, [site(adjacentComments, 'CC(1)')])).toEqual(
      new Map([['entity:1', 'immediate note']]),
    );
    expect(descriptions(functionHeader, [site(functionHeader, 'CC(1)')])).toEqual(new Map());
  });

  test('scans comments as TypeScript trivia instead of matching slashes in strings', () => {
    const text = 'const example = "// not a comment";\nconst output = CC(1); // real note\n';

    expect(descriptions(text, [site(text, 'CC(1)')])).toEqual(new Map([['entity:1', 'real note']]));
  });

  test('keeps a regular expression from swallowing a following description', () => {
    const text = 'const rx = /[/*]/;\n// actual description\nconst output = CC(1);\n';

    expect(descriptions(text, [site(text, 'CC(1)')])).toEqual(
      new Map([['entity:1', 'actual description']]),
    );
  });

  test('ignores comment-like template text while retaining nearby source comments', () => {
    const text =
      'const template = `// template ${1 /* substitution comment */} /* template tail */`;\n' +
      '// actual description\n' +
      'const output = CC(1); // trailing description\n';

    expect(descriptions(text, [site(text, 'CC(1)')])).toEqual(
      new Map([['entity:1', 'actual description\ntrailing description']]),
    );
  });

  test('uses the creation start line for multiline calls and ignores a later placement comment', () => {
    const text =
      '// preceding\nconst output = CC( // creation line\n  { value: 1 },\n)\n  .at(1, 2); // placement line\n';
    const start = text.indexOf('CC(');
    const end = text.indexOf(')', text.indexOf('{ value: 1 }')) + 1;
    const source = sourceSpan(fileId, start, end);

    expect(descriptions(text, [{ ownerId: 'entity:1', source }])).toEqual(
      new Map([['entity:1', 'preceding\ncreation line']]),
    );
  });

  test('does not attach a same-line comment after a chained placement or operator', () => {
    const placement = 'const output = CC(1).at(1, 2); // placement only\n';
    const arithmetic = 'const output = CC(1) + 2; // belongs to the arithmetic expression\n';

    expect(descriptions(placement, [site(placement, 'CC(1)')])).toEqual(new Map());
    expect(descriptions(arithmetic, [site(arithmetic, 'CC(1)')])).toEqual(new Map());
  });

  test('allows the direct Decider then call but refuses later placement calls', () => {
    const decider =
      '// opens the gate\nconst output = when(input > 0).then(input); // emits the input\n';
    const placement = 'const output = when(input > 0).then(input).at(1, 2); // placement only\n';
    const deciderSite = {
      ...site(decider, 'when(input > 0)'),
      allowDeciderThenChain: true,
    };
    const placedSite = {
      ...site(placement, 'when(input > 0)'),
      allowDeciderThenChain: true,
    };

    expect(descriptions(decider, [deciderSite])).toEqual(
      new Map([['entity:1', 'opens the gate\nemits the input']]),
    );
    expect(descriptions(placement, [placedSite])).toEqual(new Map());
  });

  test('allows instances from one unique source site to share its comment', () => {
    const text = '// repeated producer\nconst output = CC(1);\n';
    const sharedSite = site(text, 'CC(1)', 'entity:first');
    const secondInstance = { ...sharedSite, ownerId: 'entity:second' };

    expect(descriptions(text, [sharedSite, secondInstance])).toEqual(
      new Map([
        ['entity:first', 'repeated producer'],
        ['entity:second', 'repeated producer'],
      ]),
    );
  });

  test('refuses distinct producers on the same line or statement', () => {
    const sameLine = 'const first = CC(1); const second = CC(2); // ambiguous\n';
    const mixedDeclaration = 'const first = CC(1),\n  second = CC(2); // ambiguous\n';

    expect(
      descriptions(sameLine, [site(sameLine, 'CC(1)', 'one'), site(sameLine, 'CC(2)', 'two')]),
    ).toEqual(new Map());
    expect(
      descriptions(mixedDeclaration, [
        site(mixedDeclaration, 'CC(1)', 'one'),
        site(mixedDeclaration, 'CC(2)', 'two'),
      ]),
    ).toEqual(new Map());
  });

  test('keeps markup-like text unchanged and rejects foreign source spans', () => {
    const text = '// <b>plain text</b>\nconst output = CC(1);\n';
    const currentSite = site(text, 'CC(1)');
    const foreignSite = {
      ownerId: 'foreign',
      source: sourceSpan(
        sourceFileId('other.ts'),
        currentSite.source.start,
        currentSite.source.end,
      ),
    };

    expect(descriptions(text, [currentSite, foreignSite])).toEqual(
      new Map([['entity:1', '<b>plain text</b>']]),
    );
  });

  test('returns no description for invalid source syntax', () => {
    const text = 'const output = CC(1;\n// adjacent\n';

    expect(descriptions(text, [site(text, 'CC(1')])).toEqual(new Map());
  });
});
