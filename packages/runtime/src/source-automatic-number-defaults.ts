import { constantConfigurationLimits } from '@comblang/factorio';

const INT32_MIN = -2_147_483_648;
const INT32_MAX = 2_147_483_647;

function reservationInt32(value: number, index: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new TypeError(`reservedValues[${index}] must be a finite safe integer.`);
  }
  if (value < INT32_MIN || value > INT32_MAX) {
    throw new RangeError(`reservedValues[${index}] must be a signed int32 value.`);
  }
  return value === 0 ? 0 : value;
}

/** Selects deterministic unreserved signed-int32 defaults without scanning the domain. */
export function selectAutomaticNumberDefaults(
  reservedValues: readonly number[],
  count: number,
): readonly number[] {
  if (!Array.isArray(reservedValues)) {
    throw new TypeError('reservedValues must be an array of signed int32 values.');
  }
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new RangeError('count must be a nonnegative safe integer.');
  }

  const reserved = new Set<number>();
  reservedValues.forEach((value, index) => reserved.add(reservationInt32(value, index)));
  if (count > constantConfigurationLimits.maxNodes) {
    throw new RangeError(
      `requested defaults exceed the output budget of ${constantConfigurationLimits.maxNodes}.`,
    );
  }
  if (count === 0) return Object.freeze([]);

  const positiveReservations = [...reserved].filter((value) => value > 0).sort((a, b) => a - b);
  const negativeSteps = [...reserved]
    .filter((value) => value < 0)
    .map((value) => -value)
    .sort((a, b) => a - b);
  const selected: number[] = [];

  let positiveIndex = 0;
  let positiveCandidate = 1;
  while (selected.length < count && positiveCandidate <= INT32_MAX) {
    while (
      positiveIndex < positiveReservations.length &&
      positiveReservations[positiveIndex]! < positiveCandidate
    ) {
      positiveIndex += 1;
    }
    if (positiveReservations[positiveIndex] === positiveCandidate) {
      positiveIndex += 1;
      positiveCandidate += 1;
      continue;
    }
    selected.push(positiveCandidate);
    positiveCandidate += 1;
  }

  let negativeIndex = 0;
  let negativeStep = 1;
  while (selected.length < count && negativeStep <= -INT32_MIN) {
    while (negativeIndex < negativeSteps.length && negativeSteps[negativeIndex]! < negativeStep) {
      negativeIndex += 1;
    }
    if (negativeSteps[negativeIndex] === negativeStep) {
      negativeIndex += 1;
      negativeStep += 1;
      continue;
    }
    selected.push(-negativeStep);
    negativeStep += 1;
  }

  if (selected.length !== count) {
    throw new RangeError(
      'not enough unused signed int32 values remain for the requested defaults.',
    );
  }
  return Object.freeze(selected);
}
