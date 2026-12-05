/** Iterative graph traversal so large chains do not consume the call stack. */
export function finishingOrder(adjacency: readonly (readonly number[])[]): readonly number[] {
  const visited = new Uint8Array(adjacency.length);
  const order: number[] = [];
  for (let root = 0; root < adjacency.length; root += 1) {
    if (visited[root]) continue;
    const stack: { node: number; expanded: boolean }[] = [{ node: root, expanded: false }];
    while (stack.length > 0) {
      const entry = stack.pop()!;
      if (entry.expanded) {
        order.push(entry.node);
        continue;
      }
      if (visited[entry.node]) continue;
      visited[entry.node] = 1;
      stack.push({ node: entry.node, expanded: true });
      const neighbors = adjacency[entry.node]!;
      for (let index = neighbors.length - 1; index >= 0; index -= 1) {
        const neighbor = neighbors[index]!;
        if (!visited[neighbor]) stack.push({ node: neighbor, expanded: false });
      }
    }
  }
  return order;
}

export function stronglyConnectedComponents(
  adjacency: readonly (readonly number[])[],
): readonly (readonly number[])[] {
  const reverse = adjacency.map(() => [] as number[]);
  for (let source = 0; source < adjacency.length; source += 1) {
    for (const destination of adjacency[source]!) reverse[destination]!.push(source);
  }
  const assigned = new Uint8Array(adjacency.length);
  const components: number[][] = [];
  for (const root of finishingOrder(adjacency).toReversed()) {
    if (assigned[root]) continue;
    const component: number[] = [];
    const stack = [root];
    assigned[root] = 1;
    while (stack.length > 0) {
      const node = stack.pop()!;
      component.push(node);
      for (const predecessor of reverse[node]!) {
        if (assigned[predecessor]) continue;
        assigned[predecessor] = 1;
        stack.push(predecessor);
      }
    }
    component.sort((left, right) => left - right);
    components.push(component);
  }
  return components;
}
