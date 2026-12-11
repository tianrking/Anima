/**
 * Computes the next enabled tool set when the daemon's tool list updates.
 * Unseen tool IDs (e.g. newly forged or newly connected upstream tools) are
 * automatically enabled while preserving explicit user disable choices for seen tools.
 */
export function resolveToolEnablement(
  storedEnabled: Set<string>,
  storedKnown: Set<string> | null,
  currentNames: string[],
): { enabled: Set<string>; known: Set<string>; newlyAdded: string[] } {
  if (storedKnown === null) {
    const enabled = new Set(currentNames);
    const known = new Set(currentNames);
    return { enabled, known, newlyAdded: [] };
  }

  const enabled = new Set(storedEnabled);
  const known = new Set(storedKnown);
  const newlyAdded: string[] = [];

  for (const name of currentNames) {
    if (!known.has(name)) {
      known.add(name);
      enabled.add(name);
      newlyAdded.push(name);
    }
  }

  return { enabled, known, newlyAdded };
}
