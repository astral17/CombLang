import { constantConfigurationLimits } from '@comblang/factorio';

export type NativeFormulaReferenceAnalysis =
  | { readonly kind: 'understood'; readonly identifiers: readonly string[] }
  | { readonly kind: 'opaque' };

type TokenKind = 'number' | 'identifier' | 'operator' | 'open' | 'close' | 'comma' | 'end';

interface Token {
  readonly kind: TokenKind;
  readonly text: string;
}

const opaqueAnalysis: NativeFormulaReferenceAnalysis = Object.freeze({ kind: 'opaque' });
const opaqueScan = Symbol('opaque native formula scan');
const nativeFunctions = new Set(['abs', 'log2', 'sign', 'min', 'max']);

function isDigit(character: string | undefined): boolean {
  return character !== undefined && character >= '0' && character <= '9';
}

function isHexDigit(character: string | undefined): boolean {
  return isDigit(character) || (character !== undefined && character >= 'a' && character <= 'f');
}

function isIdentifierStart(character: string | undefined): boolean {
  return (
    (character !== undefined && character >= 'a' && character <= 'z') ||
    (character !== undefined && character >= 'A' && character <= 'Z')
  );
}

function isIdentifierContinue(character: string | undefined): boolean {
  return isIdentifierStart(character) || character === '_' || isDigit(character);
}

/** Extracts complete, unambiguous native formula variable tokens without evaluating the formula. */
export function analyzeNativeFormulaReferences(formula: string): NativeFormulaReferenceAnalysis {
  if (formula.length > constantConfigurationLimits.maxBytes) return opaqueAnalysis;

  let offset = 0;
  let tokenCount = 0;
  const identifiers = new Set<string>();

  const fail = (): never => {
    throw opaqueScan;
  };

  const scanNumber = (): Token => {
    const start = offset;
    if (formula[offset] === '0' && formula[offset + 1] === 'x') {
      offset += 2;
      const digitsStart = offset;
      while (isHexDigit(formula[offset])) offset += 1;
      if (offset === digitsStart) fail();
      return { kind: 'number', text: formula.slice(start, offset) };
    }

    if (isDigit(formula[offset])) {
      while (isDigit(formula[offset])) offset += 1;
      if (formula[offset] === '.') {
        offset += 1;
        while (isDigit(formula[offset])) offset += 1;
      }
    } else if (formula[offset] === '.' && isDigit(formula[offset + 1])) {
      offset += 1;
      while (isDigit(formula[offset])) offset += 1;
    } else {
      return fail();
    }

    if (formula[offset] === 'e') {
      let exponentEnd = offset + 1;
      if (formula[exponentEnd] === '-') exponentEnd += 1;
      const exponentDigits = exponentEnd;
      while (isDigit(formula[exponentEnd])) exponentEnd += 1;
      if (exponentEnd > exponentDigits) offset = exponentEnd;
    }
    return { kind: 'number', text: formula.slice(start, offset) };
  };

  const nextToken = (): Token => {
    while (
      formula[offset] === ' ' ||
      formula[offset] === '\n' ||
      formula[offset] === '\r' ||
      formula[offset] === '\t'
    ) {
      offset += 1;
    }
    if (offset >= formula.length) return { kind: 'end', text: '' };

    tokenCount += 1;
    if (tokenCount > constantConfigurationLimits.maxNodes) fail();

    const character = formula[offset]!;
    if (isDigit(character) || character === '.') return scanNumber();
    if (isIdentifierStart(character)) {
      const start = offset;
      offset += 1;
      while (isIdentifierContinue(formula[offset])) offset += 1;
      return { kind: 'identifier', text: formula.slice(start, offset) };
    }
    if (
      character === '+' ||
      character === '-' ||
      character === '*' ||
      character === '/' ||
      character === '^'
    ) {
      offset += 1;
      return { kind: 'operator', text: character };
    }
    if (character === '(') {
      offset += 1;
      return { kind: 'open', text: character };
    }
    if (character === ')') {
      offset += 1;
      return { kind: 'close', text: character };
    }
    if (character === ',') {
      offset += 1;
      return { kind: 'comma', text: character };
    }
    return fail();
  };

  try {
    let current = nextToken();
    const peek = (): Token => current;
    const advance = (): void => {
      current = nextToken();
    };

    const precedence = (operator: string): number => {
      if (operator === '+' || operator === '-') return 1;
      if (operator === '*' || operator === '/') return 2;
      if (operator === '^') return 3;
      return -1;
    };

    const parseExpression = (minimumPrecedence: number, depth: number): void => {
      if (depth > constantConfigurationLimits.maxDepth) fail();

      if (current.kind === 'operator' && (current.text === '+' || current.text === '-')) {
        advance();
        parseExpression(3, depth + 1);
      } else if (current.kind === 'open') {
        advance();
        parseExpression(0, depth + 1);
        if (peek().kind !== 'close') fail();
        advance();
      } else if (current.kind === 'number') {
        advance();
      } else if (current.kind === 'identifier') {
        const identifier = current.text;
        advance();
        if (peek().kind === 'open') {
          if (!nativeFunctions.has(identifier)) fail();
          advance();
          let argumentCount = 0;
          if (peek().kind === 'close') fail();
          while (true) {
            parseExpression(0, depth + 1);
            argumentCount += 1;
            if (argumentCount > 255) fail();
            if (peek().kind === 'close') {
              advance();
              break;
            }
            if (peek().kind !== 'comma') fail();
            advance();
          }
          const validArity =
            identifier === 'min' || identifier === 'max' ? argumentCount >= 2 : argumentCount === 1;
          if (!validArity) fail();
        } else {
          identifiers.add(identifier);
        }
      } else {
        fail();
      }

      while (current.kind === 'operator') {
        const operatorPrecedence = precedence(current.text);
        if (operatorPrecedence < minimumPrecedence) break;
        const rightAssociative = current.text === '^';
        advance();
        parseExpression(rightAssociative ? operatorPrecedence : operatorPrecedence + 1, depth + 1);
      }
    };

    parseExpression(0, 0);
    if (current.kind !== 'end') fail();
    return Object.freeze({
      kind: 'understood',
      identifiers: Object.freeze([...identifiers]),
    });
  } catch (error) {
    if (error === opaqueScan) return opaqueAnalysis;
    throw error;
  }
}
