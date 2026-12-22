// Stacks a host does not name: pull requests whose base is another open one's branch.

/** The chain `current` stands in, the layer nearest the base first; null when it stands alone. */
export function chainOf(current, openPullRequests) {
  const others = openPullRequests.filter(({ number }) => number !== current.number);
  const layers = [current];
  const isNew = (candidate) => candidate && !layers.some(({ number }) => number === candidate.number);
  for (let below = others.find(({ headBranch }) => headBranch === layers[0].baseBranch); isNew(below); below = others.find(({ headBranch }) => headBranch === layers[0].baseBranch)) layers.unshift(below);
  // Two pull requests on the same branch make a fork, not a stack: stop there.
  const onTopOf = (layer) => { const found = others.filter(({ baseBranch }) => baseBranch === layer.headBranch); return found.length === 1 ? found[0] : null; };
  for (let above = onTopOf(layers.at(-1)); isNew(above); above = onTopOf(layers.at(-1))) layers.push(above);
  return layers.length > 1 ? layers : null;
}
