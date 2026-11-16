export interface SimulationNetworkOption {
  readonly id: string;
  readonly label: string;
}

export interface SimulationNetworkSelectPort {
  get value(): string;
  set value(value: string);
  options(): readonly SimulationNetworkOption[];
  replace(options: readonly SimulationNetworkOption[]): void;
}

export interface SimulationNetworkSelectConfiguration {
  readonly emptyOption?: SimulationNetworkOption;
  readonly defaultToFirst?: boolean;
}

/** Keeps one selected Network available while the bounded options page changes. */
export class SimulationNetworkSelectController {
  readonly #select: SimulationNetworkSelectPort;
  readonly #configuration: SimulationNetworkSelectConfiguration;
  #page: readonly SimulationNetworkOption[] = [];

  constructor(
    select: SimulationNetworkSelectPort,
    configuration: SimulationNetworkSelectConfiguration = {},
  ) {
    this.#select = select;
    this.#configuration = configuration;
  }

  updatePage(page: readonly SimulationNetworkOption[]): void {
    const selected = this.#selectedOption();
    this.#page = page;
    this.#render(selected);
  }

  selectTarget(target: SimulationNetworkOption): void {
    this.#render(target);
  }

  clear(): void {
    this.#page = [];
    const emptyOption = this.#configuration.emptyOption;
    this.#select.replace(emptyOption === undefined ? [] : [emptyOption]);
    this.#select.value = emptyOption?.id ?? '';
  }

  #selectedOption(): SimulationNetworkOption | undefined {
    const selectedId = this.#select.value;
    if (selectedId.length === 0) return undefined;
    return (
      this.#select.options().find((option) => option.id === selectedId) ?? {
        id: selectedId,
        label: selectedId,
      }
    );
  }

  #render(requestedTarget?: SimulationNetworkOption): void {
    const pageTarget =
      requestedTarget === undefined
        ? undefined
        : this.#page.find((option) => option.id === requestedTarget.id);
    const selected =
      requestedTarget === undefined
        ? this.#configuration.defaultToFirst
          ? this.#page[0]
          : undefined
        : (pageTarget ?? requestedTarget);
    const pinned =
      selected !== undefined && this.#page.some((option) => option.id === selected.id)
        ? undefined
        : selected;
    const options = [
      ...(this.#configuration.emptyOption === undefined ? [] : [this.#configuration.emptyOption]),
      ...this.#page,
      ...(pinned === undefined ? [] : [pinned]),
    ];
    this.#select.replace(options);
    this.#select.value = selected?.id ?? this.#configuration.emptyOption?.id ?? '';
  }
}
