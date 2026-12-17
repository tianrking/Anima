/** Preserve processed signatures when a virtualized reply receives a new DOM node. */
export function getReplySeenMap<T extends object, S>(
  byNode: WeakMap<T, Map<string, S>>,
  byKey: Map<string, Map<string, S>>,
  source: T,
  key?: string,
): Map<string, S> {
  const prior = key ? byKey.get(key) : byNode.get(source);
  if (prior) return prior;
  const next = new Map<string, S>();
  if (key) byKey.set(key, next);
  else byNode.set(source, next);
  return next;
}
