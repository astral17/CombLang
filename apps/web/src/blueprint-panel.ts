import { encodeBlueprintExchange } from '@comblang/blueprint';
import { parseLosslessJson } from '@comblang/blueprint/document';
import type {
  BlueprintExportAdvisory,
  FactorioBlueprintJson,
} from '@comblang/compiler/blueprint-json';
import type { Diagnostic } from '@comblang/shared';
import type { BlueprintExportOptions, BlueprintExportResult } from './blueprint-export.js';
import type { CompilerWorkerMessageRequest } from './worker-protocol.js';

/** Encodes the panel's current native JSON document as a Factorio exchange string. */
export async function encodeBlueprintPanelExchangeString(json: string): Promise<string> {
  return encodeBlueprintExchange(parseLosslessJson(json));
}

export function blueprintExportRequest(
  parameters: boolean,
  includeSourceComments = false,
  includeCircuitWireReachAdvisories = false,
): {
  readonly blueprintExport?: BlueprintExportOptions;
} {
  return parameters || includeSourceComments || includeCircuitWireReachAdvisories
    ? {
        blueprintExport: {
          ...(parameters ? { parameters: true } : {}),
          ...(includeSourceComments ? { includeSourceComments: true } : {}),
          ...(includeCircuitWireReachAdvisories ? { includeCircuitWireReachAdvisories: true } : {}),
        },
      }
    : {};
}

interface BlueprintPanelInput {
  readonly parameters: boolean;
  readonly includeSourceComments?: boolean;
  readonly pending?: boolean;
  readonly error?: string;
  readonly concrete?: FactorioBlueprintJson;
  readonly exported?: BlueprintExportResult | undefined;
  readonly blueprintAdvisories?: readonly BlueprintExportAdvisory[];
}

export interface BlueprintPanelView {
  readonly state: 'pending' | 'invalid' | 'valid';
  readonly status: string;
  readonly text: string;
  readonly copyPayload?: string;
  readonly advisories?: readonly string[];
}

interface BlueprintExportRequestOwner {
  readonly revision: number;
  readonly sourceRevision: number;
  readonly profileRevision: number;
  readonly parameters: boolean;
}

/** A Worker failure settles only the current opt-in export it actually discards. */
export function blueprintExportWorkerFailureIsCurrent(
  pending: BlueprintExportRequestOwner | undefined,
  active: CompilerWorkerMessageRequest | undefined,
  queued: CompilerWorkerMessageRequest | undefined,
  current: {
    readonly sourceRevision: number;
    readonly profileRevision: number;
    readonly parameters: boolean;
    readonly includeSourceComments: boolean;
  },
): boolean {
  if (
    pending === undefined ||
    !current.includeSourceComments ||
    pending.sourceRevision !== current.sourceRevision ||
    pending.profileRevision !== current.profileRevision ||
    pending.parameters !== current.parameters
  ) {
    return false;
  }
  return [active, queued].some(
    (request) =>
      request?.kind === 'export-blueprint' &&
      request.revision === pending.revision &&
      request.sourceRevision === pending.sourceRevision,
  );
}

/** Select display data only; export diagnostics never change compilation or simulation. */
export function selectBlueprintPanel(
  input: BlueprintPanelInput,
  formatDiagnostic: (diagnostic: Diagnostic) => string = (diagnostic) =>
    `${diagnostic.code} ${diagnostic.severity}: ${diagnostic.message}`,
): BlueprintPanelView {
  if (input.pending) return { state: 'pending', status: 'Waiting for compiler…', text: '{}' };
  if (input.error !== undefined) {
    return {
      state: 'invalid',
      status: 'No blueprint JSON',
      text: JSON.stringify({ error: input.error }, null, 2),
    };
  }
  const exportRequested = input.parameters || input.includeSourceComments === true;
  if (exportRequested && input.exported === undefined) {
    const status = input.parameters
      ? 'Parameter export unavailable'
      : 'Blueprint export unavailable';
    return {
      state: 'invalid',
      status,
      text: `${status}: the compiler returned no blueprint export result.`,
    };
  }
  if (exportRequested && input.exported?.ok === false) {
    const text = input.exported.diagnostics
      .flatMap((diagnostic) => [
        formatDiagnostic(diagnostic),
        ...(diagnostic.related ?? []).map((related) =>
          formatDiagnostic({
            code: diagnostic.code,
            severity: 'note',
            message: related.message,
            span: related.span,
          }),
        ),
      ])
      .join('\n');
    return {
      state: 'invalid',
      status: 'Blueprint export failed',
      text: text || 'Blueprint export failed without diagnostics.',
    };
  }
  const document = exportRequested && input.exported?.ok ? input.exported.document : input.concrete;
  if (document === undefined) return { state: 'invalid', status: 'No blueprint JSON', text: '{}' };
  const text = JSON.stringify(document, null, 2);
  const advisories = [
    ...(input.exported?.ok === true ? (input.exported.advisories ?? []) : []),
    ...(input.blueprintAdvisories ?? []),
  ].map(formatDiagnostic);
  const uniqueAdvisories = [...new Set(advisories)];
  return {
    state: 'valid',
    status: `${document.blueprint.entities.length} entities · ${document.blueprint.wires.length} wires${uniqueAdvisories.length === 0 ? '' : ` · ${uniqueAdvisories.length} export note${uniqueAdvisories.length === 1 ? '' : 's'}`}`,
    text,
    copyPayload: text,
    ...(uniqueAdvisories.length === 0 ? {} : { advisories: uniqueAdvisories }),
  };
}

interface BlueprintCopySnapshot {
  readonly revision: number;
  readonly parameters: boolean;
  readonly includeSourceComments?: boolean;
  readonly json: string | undefined;
  readonly exchange?: string | undefined;
}

/** An asynchronous clipboard result belongs only to the document that initiated it. */
export function blueprintCopyIsCurrent(
  captured: BlueprintCopySnapshot,
  current: BlueprintCopySnapshot,
): boolean {
  return (
    current.json !== undefined &&
    captured.revision === current.revision &&
    captured.parameters === current.parameters &&
    captured.includeSourceComments === current.includeSourceComments &&
    captured.json === current.json &&
    captured.exchange === current.exchange
  );
}
