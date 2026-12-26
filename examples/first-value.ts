// Encrypts one value, and decrypts it. Run it with ENQRYPT_APP_ID set, or in `.env`.
import { EnQrypt } from "@cipherion/enqrypt";

const enq = new EnQrypt();

const status = await enq.status();
if (!status.ready) {
  throw status.error; // it says what to do
}

const stored = await enq.encrypt("asha@example.com");
console.log(stored.startsWith("EQ:")); // true: this text goes in your database

const email = await enq.decrypt(stored);
console.log(email); // asha@example.com

await enq.close();
