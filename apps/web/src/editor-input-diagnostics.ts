import { Transaction } from '@codemirror/state';

export const EDITOR_INPUT_DIAGNOSTIC_CAPACITY = 256;
export const EDITOR_INPUT_DIAGNOSTIC_CHANGE_LIMIT = 32;

export type EditorInputDiagnosticRole = 'source' | 'tests';
export type EditorInputDiagnosticMode = 'codemirror' | 'native';
export type EditorInputDiagnosticEventType =
  | 'pointerdown'
  | 'pointerup'
  | 'pointercancel'
  | 'compositionstart'
  | 'compositionend'
  | 'beforeinput'
  | 'input'
  | 'select'
  | 'selectionchange'
  | 'transaction';

export interface EditorInputDiagnosticSelection {
  readonly anchor: number;
  readonly head: number;
  readonly start: number;
  readonly end: number;
}

export interface EditorInputDiagnosticChange {
  readonly fromA: number;
  readonly toA: number;
  readonly fromB: number;
  readonly toB: number;
  readonly insertedLength: number;
}

export interface EditorInputDiagnosticRecordInput {
  readonly role: EditorInputDiagnosticRole;
  readonly mode: EditorInputDiagnosticMode;
  readonly eventType: EditorInputDiagnosticEventType;
  readonly inputType?: string;
  readonly isComposing: boolean;
  readonly selection: EditorInputDiagnosticSelection;
  readonly documentLength: number;
  readonly documentLengthBefore?: number;
  readonly changes?: readonly EditorInputDiagnosticChange[];
  readonly changeRangeCount?: number;
  readonly userEvent?: string;
  readonly completionPicked?: boolean;
}

export interface EditorInputDiagnosticRecord extends EditorInputDiagnosticRecordInput {
  readonly sequence: number;
  readonly elapsedMs: number;
  readonly deltaMs: number;
  readonly changes: readonly EditorInputDiagnosticChange[];
  readonly changeRangeCount: number;
  readonly changeRangesTruncated: boolean;
  readonly completionPicked: boolean;
}

export interface EditorInputDiagnosticSnapshot {
  readonly recording: boolean;
  readonly droppedRecordCount: number;
  readonly records: readonly EditorInputDiagnosticRecord[];
}

function safeOffset(value: number): number {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function safeToken(value: string | undefined): string | undefined {
  if (value === undefined || value.length === 0) return undefined;
  return /^[A-Za-z][A-Za-z0-9._-]{0,63}$/.test(value) ? value : 'other';
}

function safeSelection(selection: EditorInputDiagnosticSelection): EditorInputDiagnosticSelection {
  const anchor = safeOffset(selection.anchor);
  const head = safeOffset(selection.head);
  return { anchor, head, start: Math.min(anchor, head), end: Math.max(anchor, head) };
}

function safeChange(change: EditorInputDiagnosticChange): EditorInputDiagnosticChange {
  return {
    fromA: safeOffset(change.fromA),
    toA: safeOffset(change.toA),
    fromB: safeOffset(change.fromB),
    toB: safeOffset(change.toB),
    insertedLength: safeOffset(change.insertedLength),
  };
}

/** Local in-memory recorder. Only the explicitly listed, text-free fields are retained. */
export class EditorInputDiagnosticRecorder {
  private readonly buffer: (EditorInputDiagnosticRecord | undefined)[] = Array.from(
    { length: EDITOR_INPUT_DIAGNOSTIC_CAPACITY },
    () => undefined,
  );
  private nextIndex = 0;
  private count = 0;
  private nextSequence = 1;
  private lastRecordedAt: number | undefined;
  private captureStartedAt: number | undefined;
  private elapsedBeforeCapture = 0;
  private lastElapsedMs = 0;
  private recording = false;
  private droppedRecordCount = 0;

  constructor(private readonly now: () => number = () => performance.now()) {}

  get isRecording(): boolean {
    return this.recording;
  }

  start(): void {
    if (this.recording) return;
    this.recording = true;
    this.captureStartedAt = this.now();
    this.lastRecordedAt = undefined;
  }

  stop(): void {
    if (!this.recording) return;
    const stoppedAt = this.now();
    this.elapsedBeforeCapture += Math.max(0, stoppedAt - (this.captureStartedAt ?? stoppedAt));
    this.elapsedBeforeCapture = Math.max(this.elapsedBeforeCapture, this.lastElapsedMs);
    this.captureStartedAt = undefined;
    this.recording = false;
    this.lastRecordedAt = undefined;
  }

  clear(): void {
    this.buffer.fill(undefined);
    this.nextIndex = 0;
    this.count = 0;
    this.droppedRecordCount = 0;
    this.lastRecordedAt = undefined;
  }

  record(input: EditorInputDiagnosticRecordInput): boolean {
    if (!this.recording) return false;

    const currentTime = this.now();
    const monotonicTime =
      this.lastRecordedAt === undefined ? currentTime : Math.max(currentTime, this.lastRecordedAt);
    const deltaMs =
      this.lastRecordedAt === undefined ? 0 : Math.round(monotonicTime - this.lastRecordedAt);
    this.lastRecordedAt = monotonicTime;
    const elapsedMs = Math.max(
      this.lastElapsedMs,
      this.elapsedBeforeCapture + Math.max(0, currentTime - (this.captureStartedAt ?? currentTime)),
    );
    this.lastElapsedMs = elapsedMs;

    const changes = (input.changes ?? [])
      .slice(0, EDITOR_INPUT_DIAGNOSTIC_CHANGE_LIMIT)
      .map(safeChange);
    const changeRangeCount = Math.max(
      changes.length,
      safeOffset(input.changeRangeCount ?? input.changes?.length ?? 0),
    );
    const inputType = safeToken(input.inputType);
    const userEvent = safeToken(input.userEvent);
    const record: EditorInputDiagnosticRecord = {
      sequence: this.nextSequence,
      elapsedMs: Math.round(elapsedMs),
      deltaMs,
      role: input.role,
      mode: input.mode,
      eventType: input.eventType,
      ...(inputType === undefined ? {} : { inputType }),
      isComposing: input.isComposing === true,
      selection: safeSelection(input.selection),
      documentLength: safeOffset(input.documentLength),
      ...(input.documentLengthBefore === undefined
        ? {}
        : { documentLengthBefore: safeOffset(input.documentLengthBefore) }),
      changes,
      changeRangeCount,
      changeRangesTruncated: changeRangeCount > changes.length,
      ...(userEvent === undefined ? {} : { userEvent }),
      completionPicked: input.completionPicked === true,
    };
    this.nextSequence += 1;

    if (this.count < EDITOR_INPUT_DIAGNOSTIC_CAPACITY) {
      const index = (this.nextIndex + this.count) % EDITOR_INPUT_DIAGNOSTIC_CAPACITY;
      this.buffer[index] = record;
      this.count += 1;
    } else {
      this.buffer[this.nextIndex] = record;
      this.nextIndex = (this.nextIndex + 1) % EDITOR_INPUT_DIAGNOSTIC_CAPACITY;
      this.droppedRecordCount += 1;
    }
    return true;
  }

  read(): EditorInputDiagnosticSnapshot {
    const records: EditorInputDiagnosticRecord[] = [];
    for (let index = 0; index < this.count; index += 1) {
      const record = this.buffer[(this.nextIndex + index) % EDITOR_INPUT_DIAGNOSTIC_CAPACITY];
      if (record !== undefined)
        records.push({
          ...record,
          selection: { ...record.selection },
          changes: record.changes.map((change) => ({ ...change })),
        });
    }
    return {
      recording: this.recording,
      droppedRecordCount: this.droppedRecordCount,
      records,
    };
  }
}

export interface EditorInputDiagnosticSample {
  readonly selection: EditorInputDiagnosticSelection;
  readonly documentLength: number;
}

export interface EditorInputDiagnosticEventSource {
  readonly role: EditorInputDiagnosticRole;
  readonly mode: EditorInputDiagnosticMode;
  sample(): EditorInputDiagnosticSample;
}

export interface EditorInputDiagnosticObserver {
  isComposing(): boolean;
  destroy(): void;
}

const PASSIVE_INPUT_EVENTS: readonly EditorInputDiagnosticEventType[] = [
  'pointerdown',
  'pointerup',
  'pointercancel',
  'compositionstart',
  'compositionend',
  'beforeinput',
  'input',
  'select',
  'selectionchange',
];

/** Adds passive, target-local listeners; stop prevents sampling and cleanup removes every hook. */
export function observeEditorInputEvents(
  target: EventTarget,
  recorder: EditorInputDiagnosticRecorder,
  source: EditorInputDiagnosticEventSource,
): EditorInputDiagnosticObserver {
  let isComposing = false;
  const listeners = new Map<EditorInputDiagnosticEventType, EventListener>();
  for (const eventType of PASSIVE_INPUT_EVENTS) {
    const listener: EventListener = (event) => {
      if (eventType === 'compositionstart') isComposing = true;
      const composingAtEvent =
        eventType === 'compositionend'
          ? false
          : eventType === 'compositionstart'
            ? true
            : (event as InputEvent).isComposing === true || isComposing;
      if (recorder.isRecording) {
        const sample = source.sample();
        const inputType =
          eventType === 'beforeinput' || eventType === 'input'
            ? (event as InputEvent).inputType
            : undefined;
        recorder.record({
          role: source.role,
          mode: source.mode,
          eventType,
          ...(inputType === undefined ? {} : { inputType }),
          isComposing: composingAtEvent,
          selection: sample.selection,
          documentLength: sample.documentLength,
        });
      }
      if (eventType === 'compositionend') isComposing = false;
    };
    listeners.set(eventType, listener);
    target.addEventListener(eventType, listener, { passive: true });
  }
  return {
    isComposing: () => isComposing,
    destroy() {
      for (const [eventType, listener] of listeners)
        target.removeEventListener(eventType, listener);
      listeners.clear();
    },
  };
}

/** Records a CodeMirror transaction using only ranges, lengths, and public annotations. */
export function recordCodeMirrorTransaction(
  recorder: EditorInputDiagnosticRecorder,
  role: EditorInputDiagnosticRole,
  transaction: Transaction,
  isComposing: boolean,
): void {
  if (!recorder.isRecording) return;
  if (!transaction.docChanged && transaction.startState.selection.eq(transaction.newSelection))
    return;

  const changes: EditorInputDiagnosticChange[] = [];
  let changeRangeCount = 0;
  transaction.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
    changeRangeCount += 1;
    if (changes.length < EDITOR_INPUT_DIAGNOSTIC_CHANGE_LIMIT)
      changes.push({ fromA, toA, fromB, toB, insertedLength: inserted.length });
  });
  const userEvent = transaction.annotation(Transaction.userEvent);
  const main = transaction.newSelection.main;
  recorder.record({
    role,
    mode: 'codemirror',
    eventType: 'transaction',
    isComposing,
    selection: {
      anchor: main.anchor,
      head: main.head,
      start: Math.min(main.anchor, main.head),
      end: Math.max(main.anchor, main.head),
    },
    documentLength: transaction.newDoc.length,
    documentLengthBefore: transaction.startState.doc.length,
    changes,
    changeRangeCount,
    ...(userEvent === undefined ? {} : { userEvent }),
    completionPicked: userEvent === 'input.complete',
  });
}

export interface EditorInputDiagnosticEditorInfo {
  readonly role: EditorInputDiagnosticRole;
  readonly mode: EditorInputDiagnosticMode;
  readonly compatibilityPolicy: string;
}

export function serializeEditorInputDiagnosticTrace(
  userAgent: string,
  editors: readonly EditorInputDiagnosticEditorInfo[],
  snapshot: EditorInputDiagnosticSnapshot,
): string {
  return JSON.stringify(
    {
      format: 'comblang-editor-input-diagnostics',
      userAgent: userAgent.slice(0, 512),
      editors,
      recording: snapshot.recording,
      droppedRecordCount: snapshot.droppedRecordCount,
      records: snapshot.records,
    },
    null,
    2,
  );
}
