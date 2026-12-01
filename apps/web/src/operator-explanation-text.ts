import type { SourceProjectOperatorExplanation } from '@comblang/language';

export function operatorExplanationText(explanation: SourceProjectOperatorExplanation): string {
  switch (explanation.domain) {
    case 'compile-time':
      return `Compile-time numeric operation: both operands are numeric, so “${explanation.operator}” does not create circuit arithmetic.`;
    case 'typed-constant':
      return `Typed signal count: “${explanation.operator}” combines a specific Signal value with a numeric multiplier.`;
    case 'circuit-arithmetic':
      return `Circuit arithmetic: a Network operand makes “${explanation.operator}” build signal arithmetic in the circuit.`;
    case 'runtime-dependent':
      return 'The operator domain depends on runtime values or project entry context; static analysis cannot prove circuit arithmetic here.';
    case 'test-runtime':
      return 'Test code uses ordinary JavaScript runtime arithmetic here.';
    case 'unsupported':
      return 'Static analysis cannot explain this operator.';
  }
}
