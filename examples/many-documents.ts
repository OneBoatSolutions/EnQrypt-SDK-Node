// Encrypts many records. What fails is listed, and doesn't stop the others.
import { EnQrypt } from "@cipherion/enqrypt";

const enq = new EnQrypt();

const users = Array.from({ length: 250 }, (_, id) => ({ id, name: `User ${id.toString()}` }));

const { successful, failed, summary } = await enq.migrateEncrypt(users, {
  batchSize: 100,
  delayBetweenBatches: 100,
  exclusionOptions: { exclude_fields: ["id"] },
  onProgress: ({ processed, total }) => {
    if (processed % 100 === 0) {
      console.log(`${processed.toString()} of ${total.toString()}`);
    }
  },
});
for (const { item, error } of failed) {
  console.error(item.id, error.code);
}
console.log(summary.successful, successful.length); // 250 250

await enq.close();
