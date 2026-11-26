const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const result = Signal('virtual', 'signal-result');
const fallback = Signal('virtual', 'signal-fallback');

const redInput: Network<R> = new Network<R>();
redInput += CC(5 * A);

const greenInput: Network<G> = new Network<G>();
greenInput += CC(7 * B);

const noRedInput: Network<R> = new Network<R>();

const activeOutput = new Network();
const fallbackOutput = new Network();
activeOutput += Decider.fromAsset('starter-decider', redInput, greenInput);
fallbackOutput += Decider.fromAsset('starter-decider', noRedInput, greenInput);
