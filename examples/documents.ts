// Encrypts the fields of a record, but not its ID and its times.
import { EnQrypt } from "@cipherion/enqrypt";

const enq = new EnQrypt();

const user = {
  id: 7,
  name: "Asha",
  born: new Date("1990-01-31"),
  address: { city: "Pune", zip: "411001" },
  created_at: "2026-01-01",
};
const rules = { exclude_fields: ["id"], exclude_patterns: ["*_at"] };

const { encrypted } = await enq.deepEncrypt<typeof user>(user, rules);
console.log(encrypted.id, encrypted.created_at); // 7 2026-01-01
console.log(encrypted.name.startsWith("EQ:")); // true

const { data } = await enq.deepDecrypt<typeof user>(encrypted, rules); // the same rules
console.log(data.name, data.address.city, data.born.getFullYear()); // Asha Pune 1990

await enq.close();
