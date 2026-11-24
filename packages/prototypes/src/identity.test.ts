import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { loadPrototypeAsset, type PrototypeAssetManifestV1 } from './generated-asset.js';
import { prototypeDatabaseIdentity } from './identity.js';
import { prototypeEvidenceIdentity } from './evidence-index.js';
import { loadPrototypeEvidence } from './evidence-loader.js';
import type { PrototypeEvidenceManifestV1 } from './evidence.js';
import type { PrototypeDatabaseV1 } from './schema.js';

const databaseSource = readFileSync(
  new URL('../generated/space-age-2.1.24.json', import.meta.url),
  'utf8',
);
const manifestSource = readFileSync(
  new URL('../generated/space-age-2.1.24.json.manifest.json', import.meta.url),
  'utf8',
);
const shippedManifest = JSON.parse(manifestSource) as PrototypeAssetManifestV1;
const pinnedUnicodeIdentity =
  'comblang-prototypes-v1-sha256:b1ead10845959973782c8523781f125ad231378f9935439967d078804feaf34b';
const pinnedEmptyEvidenceIdentity =
  'comblang-prototype-evidence-v1-sha256:f0ac21f1ebfb90f00f690f2609f1a3a39761c4653528908656b5f6840fd821e0';
const noWebCryptoCases: readonly (readonly [string, Crypto | undefined])[] = [
  ['crypto object without subtle', {} as Crypto],
  ['crypto absent', undefined],
];

afterEach(() => vi.unstubAllGlobals());

function reverseObjectKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reverseObjectKeys);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .reverse()
      .map(([key, child]) => [key, reverseObjectKeys(child)]),
  );
}

describe('portable prototype identities', () => {
  test.each(noWebCryptoCases)(
    'loads the shipped database, manifest and evidence with %s',
    async (_label, cryptoValue) => {
      vi.stubGlobal('crypto', cryptoValue);
      const database = JSON.parse(databaseSource) as PrototypeDatabaseV1;

      expect(await prototypeDatabaseIdentity(database)).toBe(shippedManifest.databaseIdentity);

      const loadedAsset = await loadPrototypeAsset(databaseSource, manifestSource);
      expect(loadedAsset.prototypes.identity).toBe(shippedManifest.databaseIdentity);
      expect(loadedAsset.manifest.outputSha256).toBe(
        'sha256:93734159a2e877a9ed6d07f2f6bfaf3391ad1c2bad2d3b4833325452a09f9689',
      );

      const tamperedManifest = {
        ...shippedManifest,
        outputSha256: `sha256:${'0'.repeat(64)}`,
      };
      await expect(
        loadPrototypeAsset(databaseSource, JSON.stringify(tamperedManifest)),
      ).rejects.toMatchObject({ code: 'PA1003', path: 'outputSha256' });

      const evidenceManifest: PrototypeEvidenceManifestV1 = {
        schemaVersion: 1,
        kind: 'comblang-prototype-evidence',
        databaseIdentity: shippedManifest.databaseIdentity,
        structureEvidence: [],
        sources: [],
        circuitClaims: [],
      };
      expect(await prototypeEvidenceIdentity(evidenceManifest)).toBe(pinnedEmptyEvidenceIdentity);
      const loadedEvidence = await loadPrototypeEvidence(database, evidenceManifest);
      expect(loadedEvidence.databaseIdentity).toBe(shippedManifest.databaseIdentity);
      expect(loadedEvidence.evidenceIdentity).toBe(pinnedEmptyEvidenceIdentity);
    },
  );

  test.each(noWebCryptoCases)(
    'keeps Unicode identity stable across object insertion orders with %s',
    async (_label, cryptoValue) => {
      vi.stubGlobal('crypto', cryptoValue);
      const database = JSON.parse(databaseSource) as PrototypeDatabaseV1;
      const unicodeDatabase: PrototypeDatabaseV1 = {
        ...database,
        environment: {
          ...database.environment,
          mods: database.environment.mods.map((mod, index) =>
            index === 0 ? { ...mod, name: 'base-Ω' } : mod,
          ),
        },
      };
      const reordered = reverseObjectKeys(unicodeDatabase) as PrototypeDatabaseV1;

      expect(await prototypeDatabaseIdentity(unicodeDatabase)).toBe(pinnedUnicodeIdentity);
      expect(await prototypeDatabaseIdentity(reordered)).toBe(pinnedUnicodeIdentity);
    },
  );
});
