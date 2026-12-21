import type { Store } from "@handijitcom/data/sqlite";

/**
 * Adds the row of a business key under its keyed id, or brings back the soft-deleted row
 * that already holds that id (a decision taken back, a rule's row a merge removed) with the
 * new values: one id per key, never a second row.
 */
const insertKeyed = (
  store: Store,
  id: string,
  values: Readonly<Record<string, unknown>>
): void => {
  const deleted = store.get(id, { deleted: true });
  if (deleted === undefined) {
    store.insert({ id, ...values });
    return;
  }
  const restored = store.restore(id, deleted.version as number);
  store.update(id, restored.version as number, values);
};

export { insertKeyed };
