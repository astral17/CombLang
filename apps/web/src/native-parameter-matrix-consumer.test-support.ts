import { readFile } from 'node:fs/promises';
import {
  createTrustedEntityReplayContext,
  entityReplayContextTransport,
  syntheticZeroPortEntityProfile,
} from '@comblang/compiler';
import type { EntityProfile } from '@comblang/compiler/entity';
import { loadPrototypeDatabase } from '@comblang/prototypes';

export const nativeParameterMatrixRows = [
  { recipe: 'engine-unit', variant: 'direct', expression: 'engineDirect', inputSignal: 'signal-A' },
  {
    recipe: 'engine-unit',
    variant: 'composed',
    expression: 'engineComposed',
    inputSignal: 'signal-B',
  },
  { recipe: 'concrete', variant: 'direct', expression: 'concreteDirect', inputSignal: 'signal-C' },
  {
    recipe: 'concrete',
    variant: 'composed',
    expression: 'concreteComposed',
    inputSignal: 'signal-D',
  },
  {
    recipe: 'iron-gear-wheel',
    variant: 'direct',
    expression: 'gearDirect',
    inputSignal: 'signal-E',
  },
  {
    recipe: 'iron-gear-wheel',
    variant: 'composed',
    expression: 'gearComposed',
    inputSignal: 'signal-F',
  },
] as const;

export function nativeParameterMatrixConsumerSource(runKey: string): string {
  const declarations = nativeParameterMatrixRows
    .map(({ inputSignal }, index) => {
      const thenSignal = `signal-${String.fromCharCode(71 + index)}`;
      const elseSignal = `signal-${String.fromCharCode(77 + index)}`;
      return `const inputSignal${index} = Signal('virtual', '${inputSignal}');
const thenSignal${index} = Signal('virtual', '${thenSignal}');
const elseSignal${index} = Signal('virtual', '${elseSignal}');`;
    })
    .join('\n');
  const filters = nativeParameterMatrixRows
    .map(
      ({ expression, inputSignal }) =>
        `{ signal: Signal('virtual', '${inputSignal}'), value: ${expression} }`,
    )
    .join(',\n  ');
  const consumers = nativeParameterMatrixRows
    .map(
      ({ expression }, index) => `output += input[inputSignal${index}] + ${expression};
output += when(input[inputSignal${index}] > ${expression})
  .then(${expression} * thenSignal${index})
  .else(${expression} * elseSignal${index});
selected += Selector({ input, operation: 'select', index: ${expression} });`,
    )
    .join('\n');

  return `globalThis.${runKey} = Number(globalThis.${runKey} ?? 0) + 1;
const engine = Param.signal('Engine recipe', Signal('item', 'engine-unit', 'rare'));
const concrete = Param.signal('Concrete recipe', Signal('item', 'concrete'));
const gear = Param.signal('Gear recipe', Signal('item', 'iron-gear-wheel'));
const scale = Param.number('Scale', 4, { variable: 'x' });
const engineDirect = engine.ingredient(2).amount;
const engineComposed = engineDirect * scale + 3;
const concreteDirect = concrete.ingredient(2).amount;
const concreteComposed = concreteDirect * scale + 3;
const gearDirect = gear.ingredient(2).amount;
const gearComposed = gearDirect * scale + 3;
${declarations}
const input = new Network();
const output = new Network();
const selected = new Network();
input += Constant({ sections: [{ filters: [
  ${filters}
] }] });
${consumers}
output += Constant({ sections: [{ filters: [
  { signal: engine, value: 41001 },
  { signal: engine.withQuality('normal'), value: 41002 },
  { signal: engine.withQuality('legendary'), value: 41003 },
] }] });`;
}

export interface NativeParameterMatrixRow {
  readonly constant: number;
  readonly arithmetic: number;
  readonly deciderThreshold: number;
  readonly deciderThen: number;
  readonly deciderElse: number;
  readonly selector: number;
}

export function extractNativeParameterMatrixRows(document: any): NativeParameterMatrixRow[] {
  const entities = document.blueprint.entities as Array<Record<string, any>>;
  const matrixConstant = entities.find(
    (entity) =>
      entity.name === 'constant-combinator' &&
      entity.control_behavior?.sections?.sections?.[0]?.filters?.some(
        (filter: Record<string, unknown>) => filter.name === 'signal-A',
      ),
  );
  const filters = matrixConstant?.control_behavior?.sections?.sections?.[0]?.filters as
    Array<Record<string, any>> | undefined;
  if (filters === undefined) throw new Error('Missing matrix Constant fields in the blueprint.');
  const arithmetic = entities.filter((entity) => entity.name === 'arithmetic-combinator');
  const deciders = entities.filter((entity) => entity.name === 'decider-combinator');
  const selectors = entities.filter((entity) => entity.name === 'selector-combinator');
  if (arithmetic.length !== 6 || deciders.length !== 6 || selectors.length !== 6) {
    throw new Error(
      'The parameter matrix preview must retain six Arithmetic, Decider and Selector rows.',
    );
  }

  return nativeParameterMatrixRows.map(({ inputSignal }, index) => {
    const filter = filters.find(({ name }) => name === inputSignal);
    const arithmeticEntity = arithmetic.find(
      (entity) =>
        entity.control_behavior?.arithmetic_conditions?.first_signal?.name === inputSignal,
    );
    const deciderEntity = deciders.find(
      (entity) =>
        entity.control_behavior?.decider_conditions?.conditions?.[0]?.first_signal?.name ===
        inputSignal,
    );
    const decider = deciderEntity?.control_behavior?.decider_conditions;
    const selector = selectors[index]?.control_behavior;
    if (
      filter === undefined ||
      arithmeticEntity === undefined ||
      decider === undefined ||
      selector === undefined
    ) {
      throw new Error(`Missing concrete matrix field for ${inputSignal}.`);
    }
    return {
      constant: filter.count,
      arithmetic: arithmeticEntity.control_behavior.arithmetic_conditions.second_constant,
      deciderThreshold: decider.conditions[0]?.constant,
      deciderThen: decider.outputs[0]?.constant,
      deciderElse: decider.else_outputs[0]?.constant,
      selector: selector.index_constant,
    };
  });
}

export function extractEngineQualityMarkers(document: any) {
  const markerConstant = (document.blueprint.entities as Array<Record<string, any>>).find(
    (entity) =>
      entity.name === 'constant-combinator' &&
      entity.control_behavior?.sections?.sections?.[0]?.filters?.some(
        (filter: Record<string, unknown>) => filter.name === 'engine-unit',
      ),
  );
  const filters = markerConstant?.control_behavior?.sections?.sections?.[0]?.filters as
    Array<Record<string, any>> | undefined;
  if (filters === undefined) throw new Error('Missing engine quality marker fields.');
  return filters
    .filter(({ name }) => name === 'engine-unit')
    .map(({ quality, count }) => ({ quality: quality ?? 'normal', count }));
}

export function nativeParameterMatrixTopology(document: any) {
  return {
    entities: document.blueprint.entities.map(
      ({ entity_number, name }: { entity_number: number; name: string }) => ({
        entity_number,
        name,
      }),
    ),
    wires: document.blueprint.wires,
  };
}

export async function pinnedNativeParameterMatrixHost() {
  const providerSource = await readFile(
    new URL('../../../packages/prototypes/generated/space-age-2.1.17.json', import.meta.url),
    'utf8',
  );
  const { prototypes } = await loadPrototypeDatabase(JSON.parse(providerSource));
  const database = { schemaVersion: prototypes.schemaVersion, identity: prototypes.identity };
  const families = [
    'constant-combinator',
    'arithmetic-combinator',
    'decider-combinator',
    'selector-combinator',
  ] as const;
  const profiles: EntityProfile[] = families.map((family, index) => ({
    ...structuredClone(syntheticZeroPortEntityProfile),
    ref: {
      ...syntheticZeroPortEntityProfile.ref,
      database,
      prototypeKey: `entity:${family}` as EntityProfile['ref']['prototypeKey'],
      profileId:
        `profile:web-native-parameter-matrix-${index}` as EntityProfile['ref']['profileId'],
    },
    prototypeType: family,
  }));
  const trustedEntityReplayContext = createTrustedEntityReplayContext({
    database,
    source: 'synthetic',
    evidenceIdentity: 'web-native-parameter-matrix-consumer-test',
    policyIdentity: 'web-native-parameter-matrix-consumer-test',
    profiles,
  });
  return {
    providerSource,
    prototypes,
    trustedEntityReplayContext,
    entityReplayContext: entityReplayContextTransport(trustedEntityReplayContext),
    environment: { prototypes, trustedEntityReplayContext },
  };
}

export async function readNativeParameterMatrixExpectations() {
  const provenance = JSON.parse(
    await readFile(
      new URL(
        '../../../packages/compiler/src/fixtures/native-parameter-matrix-placed.provenance.json',
        import.meta.url,
      ),
      'utf8',
    ),
  ) as {
    readonly quantityObservations: readonly {
      readonly recipe: string;
      readonly variant: string;
      readonly observed: number;
    }[];
  };
  const itemDirect = provenance.quantityObservations.find(
    ({ recipe, variant }) => recipe === 'engine-unit' && variant === 'direct',
  )?.observed;
  const itemComposed = provenance.quantityObservations.find(
    ({ recipe, variant }) => recipe === 'engine-unit' && variant === 'composed',
  )?.observed;
  if (itemDirect === undefined || itemComposed === undefined) {
    throw new Error('The tracked native matrix provenance is missing engine-unit observations.');
  }
  return { itemDirect, itemComposed };
}
