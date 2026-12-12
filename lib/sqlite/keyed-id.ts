import { uuidV7From } from "@handijitcom/data";
import { sha256Hex } from "@handijitcom/data/sqlite";

/**
 * The id of a synced row that is one per business key on every computer: a rule's settings
 * (`reminder_rule`, one per rule) and a decision (`reminder_decision`, one per rule and
 * reminder key). Two computers that set the same rule or decide on the same reminder before
 * they sync write the same id, so the sync merges them as one record (data's merge)
 * instead of renaming the second one's key (`<key>-<node>`) and losing its match.
 *
 * A UUIDv7 in the form of data's deterministic ids, made with `@handijitcom/data`'s
 * `uuidV7From`: the 74 bits after the version and variant from
 * `SHA-256("hj-reminder-v1" | table | key as JSON)`, the time field zero (the id names a key,
 * not a moment).
 */
const keyedId = (table: string, key: readonly string[]): string => {
  const hex = sha256Hex(`hj-reminder-v1|${table}|${JSON.stringify(key)}`);
  const bytes = new Uint8Array(10);
  for (let index = 0; index < 10; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return uuidV7From(0, bytes);
};

export { keyedId };
