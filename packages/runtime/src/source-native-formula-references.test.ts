import { describe, expect, test } from 'vitest';
import { constantConfigurationLimits } from '@comblang/factorio';
import { analyzeNativeFormulaReferences } from './source-native-formula-references.js';

function identifiers(formula: string): readonly string[] {
  const analysis = analyzeNativeFormulaReferences(formula);
  if (analysis.kind !== 'understood') {
    throw new Error(`Expected understood formula: ${formula}`);
  }
  return analysis.identifiers;
}

describe('native formula reference analysis', () => {
  test('returns unique complete identifier tokens with exact case and boundaries', () => {
    expect(identifiers('x + xx + X + x + input_2')).toEqual(['x', 'xx', 'X', 'input_2']);
  });

  test('recognizes documented hexadecimal, decimal and scientific numeric forms', () => {
    expect(identifiers('0x2a5f + 4.2e-5 + .6 + 100. + speed')).toEqual(['speed']);
  });

  test('walks nested calls, variadic functions, unary operators and exponentiation', () => {
    expect(identifiers('-x^2 + y^-3 + abs(z) + log2(8) + sign(w) + max(t, min(u, v), q)')).toEqual([
      'x',
      'y',
      'z',
      'w',
      't',
      'u',
      'v',
      'q',
    ]);
  });

  test('treats builtin names as variables unless used as supported function calls', () => {
    expect(identifiers('abs + log2 + sign + min + max')).toEqual([
      'abs',
      'log2',
      'sign',
      'min',
      'max',
    ]);
  });

  test('accepts the documented variadic arity bounds', () => {
    expect(identifiers('min(x, y)')).toEqual(['x', 'y']);
    expect(identifiers(`max(${Array.from({ length: 255 }, () => 'x').join(',')})`)).toEqual(['x']);
  });

  test.each([
    'x + unknown(y)',
    'x + (y',
    'x +',
    'x y',
    'x % y',
    'x ? y : z',
    '"x"',
    '1e+2',
    'abs()',
    'abs(x, y)',
    'min(x)',
    'max(x,)',
    `max(${Array.from({ length: 256 }, () => 'x').join(',')})`,
  ])('returns opaque with no partial dependencies for unsupported syntax: %s', (formula) => {
    expect(analyzeNativeFormulaReferences(formula)).toEqual({ kind: 'opaque' });
  });

  test('falls back to opaque at existing byte, node and depth limits', () => {
    expect(
      analyzeNativeFormulaReferences('x'.repeat(constantConfigurationLimits.maxBytes + 1)),
    ).toEqual({ kind: 'opaque' });
    expect(
      analyzeNativeFormulaReferences(Array.from({ length: 2050 }, () => 'x').join('+')),
    ).toEqual({ kind: 'opaque' });
    expect(analyzeNativeFormulaReferences('('.repeat(40) + 'x' + ')'.repeat(40))).toEqual({
      kind: 'opaque',
    });
    expect(analyzeNativeFormulaReferences('-'.repeat(40) + 'x')).toEqual({ kind: 'opaque' });
  });
});
