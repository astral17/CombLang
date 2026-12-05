export interface LiveValuesOffsets {
  readonly networkOffset: number;
  readonly signalOffset: number;
}

export class LiveValuesPaging {
  #scope: string | undefined;
  offsets: LiveValuesOffsets = { networkOffset: 0, signalOffset: 0 };

  selectScope(generation: number, network: string): void {
    const scope = JSON.stringify([generation, network]);
    if (scope === this.#scope) return;
    this.#scope = scope;
    this.reset();
  }

  reset(): void {
    this.offsets = { networkOffset: 0, signalOffset: 0 };
  }
}

export function revealHistoryRow(
  scroll: { scrollTop: number },
  row: { readonly top: number; readonly bottom: number },
  viewport: { readonly top: number; readonly bottom: number },
): void {
  if (row.top >= viewport.top && row.bottom <= viewport.bottom) return;
  const top = row.top - viewport.top;
  const bottom = row.bottom - viewport.bottom;
  if (top < 0 && bottom > 0) return;
  scroll.scrollTop += top < 0 ? top : bottom;
}
