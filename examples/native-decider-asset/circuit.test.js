test('asset Deciders keep branch rows, lane masks and one-tick behavior', ({
  network,
  tick,
  expectSignal,
}) => {
  tick();
  expectSignal(network('activeOutput'), Signal('virtual', 'signal-fallback')).toBe(3);
  expectSignal(network('fallbackOutput'), Signal('virtual', 'signal-fallback')).toBe(3);

  tick();
  expectSignal(network('activeOutput'), Signal('virtual', 'signal-result')).toBe(2);
  expectSignal(network('activeOutput'), Signal('virtual', 'signal-B')).toBe(7);
  expectSignal(network('fallbackOutput'), Signal('virtual', 'signal-fallback')).toBe(3);
});
