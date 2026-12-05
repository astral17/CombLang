export const sampleTests = `const SIGNAL_A = Signal("virtual", "signal-A");

test("gate opens above the threshold", ({ network, drive, tick, expectSignal, session }) => {
  session.trace(network("input"), network("output"));
  drive(network("input"), [[SIGNAL_A, 7]]);
  tick(5);
  expectSignal(network("output"), SIGNAL_A).toBe(41);
});

test("gate stays closed below the threshold", ({ network, drive, tick, expectSignal, session }) => {
  session.trace(network("input"), network("output"));
  drive(network("input"), [[SIGNAL_A, 2]]);
  tick(5);
  expectSignal(network("output"), SIGNAL_A).toBe(0);
});
`;
