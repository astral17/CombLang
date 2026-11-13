import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import {
  decodeBlueprintExchange,
  encodeBlueprintExchange,
  parseLosslessJson,
  stringifyLosslessJson,
} from '@comblang/blueprint';
import { describe, expect, test } from 'vitest';

interface NativeFilter {
  readonly index: number;
  readonly type: string;
  readonly name: string;
  readonly quality: string;
  readonly comparator: string;
  readonly count: number;
}

interface NativeFixture {
  readonly blueprint: {
    readonly item: string;
    readonly icons: readonly unknown[];
    readonly version: number;
    readonly label?: string;
    readonly parameters?: readonly Record<string, unknown>[];
    readonly wires?: readonly unknown[];
    readonly entities: readonly {
      readonly entity_number: number;
      readonly name: string;
      readonly control_behavior: {
        readonly sections: {
          readonly sections: readonly { readonly filters: readonly NativeFilter[] }[];
        };
      };
    }[];
  };
}

interface Provenance {
  readonly captureDate: string;
  readonly gameVersion: string;
  readonly activeMods: Readonly<Record<string, string>>;
  readonly sourceImportPolicy: string;
  readonly hashes: Readonly<Record<string, string>>;
  readonly templateSnapshots: {
    readonly count: number;
    readonly allDocumentsEqual: boolean;
    readonly documentSha256: string;
  };
  readonly numberRows: readonly Record<string, unknown>[];
  readonly formulaOnlyDependency: {
    readonly original: number;
    readonly physicalCountWithOriginal: boolean;
  };
  readonly placedControls: readonly {
    readonly entity: number;
    readonly filter: number;
    readonly type: string;
    readonly signal: string;
    readonly quality: string;
    readonly sourceOriginal: number;
    readonly placed: number;
  }[];
}

const templateText = readFileSync(
  new URL('./fixtures/native-formula-retention-template.blueprint.json', import.meta.url),
  'utf8',
);
const placedText = readFileSync(
  new URL('./fixtures/native-formula-retention-placed.blueprint.json', import.meta.url),
  'utf8',
);
const template = JSON.parse(templateText) as NativeFixture;
const placed = JSON.parse(placedText) as NativeFixture;
const provenance = JSON.parse(
  readFileSync(
    new URL('./fixtures/native-formula-retention.provenance.json', import.meta.url),
    'utf8',
  ),
) as Provenance;
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

function filters(fixture: NativeFixture, entityNumber: number): readonly NativeFilter[] {
  const entity = fixture.blueprint.entities.find((row) => row.entity_number === entityNumber);
  if (!entity) throw new Error(`Missing native fixture entity ${entityNumber}.`);
  return entity.control_behavior.sections.sections.flatMap((section) => section.filters);
}

describe('captured native formula-retention fixtures', () => {
  test('pins the exact public template and unchanged placed document hashes', () => {
    expect(provenance.captureDate).toBe('2026-11-12');
    expect(provenance.gameVersion).toBe('2.1.24');
    expect(provenance.activeMods).toEqual({
      base: '2.1.24',
      'elevated-rails': '2.1.24',
      recycler: '2.1.24',
      quality: '2.1.24',
      'space-age': '2.1.24',
    });
    expect(provenance.hashes.rawReportSourceSha256).toBe(
      '452d64830217b11bafda50f88e763a2c77b8b8804a133d3e9f11d50b7fcbae4c',
    );
    expect(provenance.hashes.rawTemplateDocumentSha256).toBe(
      'e131a38845ef9ce4a8cf8be26fbbcf18daf2fc2e97cc61d17ce4ae3b994bb912',
    );
    expect(provenance.hashes.publicTemplateFixtureSha256).toBe(
      '3a08a2f04b3fa2f6fb3f3836648cd9e1db52a5983455123e654270573a22b08f',
    );
    expect(provenance.hashes.placedFixtureSha256).toBe(
      '81badb25f56d3434d6abdb51ea65a470a402bae7b8fab18ec24355249de92cbd',
    );
    expect(sha256(templateText)).toBe(provenance.hashes.publicTemplateFixtureSha256);
    expect(sha256(placedText)).toBe(provenance.hashes.placedFixtureSha256);
    expect(provenance.hashes.rawReportSourceSha256).toBe(provenance.hashes.rawReportCopySha256);
    expect(provenance.templateSnapshots).toEqual({
      count: 4,
      stages: [
        'imported template',
        'after first owner confirmation',
        'after reopening and owner confirmation',
        'held blueprint after placement',
      ],
      allDocumentsEqual: true,
      documentSha256: provenance.hashes.rawTemplateDocumentSha256,
      publicSanitization: 'Removed only blueprint.label; every other field and value is unchanged.',
    });
    expect(template.blueprint).not.toHaveProperty('label');
    expect(placed.blueprint).not.toHaveProperty('label');
    expect(template.blueprint).not.toHaveProperty('wires');
    expect(placed.blueprint).not.toHaveProperty('wires');
    expect(template.blueprint.entities).toHaveLength(1);
    expect(placed.blueprint.entities).toHaveLength(1);
    expect(provenance.sourceImportPolicy).toContain(
      'does not synthesize Param declarations from those rows',
    );
  });

  test('retains the five Number rows and formula-only y without a hardware original', () => {
    expect(template.blueprint.parameters).toEqual(provenance.numberRows);
    expect(provenance.numberRows).toEqual([
      { type: 'number', number: '17', name: 'Input x', variable: 'x' },
      {
        type: 'number',
        number: '700001',
        name: 'Intermediate y',
        variable: 'y',
        formula: '2*x+3',
        dependent: true,
      },
      { type: 'number', number: '700003', name: 'Final z', formula: 'y*2', dependent: true },
      { type: 'number', number: '700007', name: 'Formula seven', formula: '7', dependent: true },
      { type: 'number', number: '37', formula: '((x * 2) + 3)', dependent: true },
    ]);
    expect(filters(template, 1).map(({ count }) => count)).toEqual([
      17, 700007, 37, 17, 700003, 913579,
    ]);
    expect(filters(template, 1).some(({ count }) => count === 700001)).toBe(false);
    expect(provenance.formulaOnlyDependency.original).toBe(700001);
    expect(provenance.formulaOnlyDependency.physicalCountWithOriginal).toBe(false);
  });

  test('pins each normal virtual role and the native placement values', () => {
    expect(provenance.placedControls).toHaveLength(6);
    for (const role of provenance.placedControls) {
      const row = filters(placed, role.entity).find(({ index }) => index === role.filter);
      expect(row).toMatchObject({
        type: role.type,
        name: role.signal,
        quality: role.quality,
        comparator: '=',
        count: role.placed,
      });
    }
    expect(
      provenance.placedControls.map(({ signal, sourceOriginal, placed: count }) => [
        signal,
        sourceOriginal,
        count,
      ]),
    ).toEqual([
      ['signal-A', 17, 4],
      ['signal-B', 700007, 7],
      ['signal-C', 37, 11],
      ['signal-D', 17, 4],
      ['signal-E', 700003, 22],
      ['signal-F', 913579, 913579],
    ]);
    expect(placed.blueprint.entities[0]?.entity_number).toBe(1);
  });

  test('round-trips both native documents through the existing lossless exchange codec', async () => {
    for (const text of [templateText, placedText]) {
      const document = parseLosslessJson(text);
      const decoded = await decodeBlueprintExchange(await encodeBlueprintExchange(document));
      expect(stringifyLosslessJson(decoded)).toBe(stringifyLosslessJson(document));
    }
  });
});
