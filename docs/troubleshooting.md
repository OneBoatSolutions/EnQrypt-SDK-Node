# Troubleshooting

Start with the status. It says what is wrong in most cases:

```
node --input-type=module -e "import { EnQrypt } from '@cipherion/enqrypt'; const s = await new EnQrypt().status(); console.log(s.ready ? 'ready' : s.error.message)"
```

Run it in your app's folder, **as your app's account.** On the server, `enqrypt status` shows the engine's side.

## It can't connect

| Message                                                             | Why, and what to do                                                                                                                                                               |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `no running engine on this server for app …`                        | The engine isn't running, the app ID is another app's, or in Docker the volume isn't mounted at `/run/enqrypt`. Check `enqrypt status`, and compare the app ID with the dashboard |
| `… Some engines don't accept the account that this program runs as` | Run your program as the account that was named when the instance was set up                                                                                                       |
| `… Some engines didn't answer`                                      | An engine is starting or stuck. Wait a little, then restart it                                                                                                                    |
| `the instance … belongs to another app than …`                      | `ENQRYPT_APP_ID` and `ENQRYPT_INSTANCE_ID` don't belong together                                                                                                                  |
| `… can't be trusted … Nothing was sent`                             | Something other than EnQrypt made the socket or pipe, or its folder's permissions were changed. Find out which before you go on. In doubt, treat it as an attack                  |
| `no answer from the engine within … ms`                             | Too many calls are waiting, or Cipherion is slow. Send [many values together](guides/many-values.md)                                                                              |

## It connects, but isn't ready

| Message starts with         | What to do                                                                                                                               |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `not ready: …`              | The rest says what: approve or unfreeze the instance, or check its settings. See the [reasons](reference.md#reasons)                     |
| `unavailable: …`            | Cipherion can't be reached from this server, or there are too many requests. Check the server's internet connection, and try again later |
| `10000 calls are waiting …` | Use `encryptMany` and `decryptMany`, or start fewer calls at once                                                                        |

## A value can't be decrypted

| Message                                         | Why, and what to do                                                                                                                 |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `it was changed, or it isn't this app's`        | Most often **the column is too short** and cut the text off. Compare the length of the stored text with a new one of the same value |
| `another app encrypted it`                      | Use a client with that app's ID. Did you mix up test and production?                                                                |
| `it isn't a stored text, which starts with EQ:` | The value was never encrypted, or your code decrypts it twice                                                                       |
| `these fields can't be decrypted: …`            | The fields aren't encrypted, or the rules differ from the ones used to encrypt. Exclude the same fields                             |
| `the stored number has more digits than …`      | Use a client with `exactNumbers: true`                                                                                              |

If you get text that starts with `EQ:` **after** decrypting, the value was encrypted twice. Decrypt it once more, and find the place that encrypts it again.

## A value or document can't be encrypted

| Message                                                                      | What to do                                                            |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `objects and arrays can't be encrypted as one value`                         | Use `deepEncrypt`                                                     |
| `a value of type undefined can't be encrypted`                               | A field is missing. Use `null`, or leave it out                       |
| `NaN and infinite numbers can't be encrypted`                                | A calculation went wrong before this call                             |
| `this kind of object can't be encrypted`                                     | Turn a `Map`, `Set` or other special object into a plain object first |
| `the engine refused the document: it has … values`                           | Split the document, or exclude more fields                            |
| `the engine refused the document: a path in exclude_fields can't be read, …` | Check your paths first, such as a missing `]`                         |

## Settings and installing

| Message                                                                            | What to do                                                                                                                                                |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `the app ID is missing`                                                            | Set `ENQRYPT_APP_ID`. `.env` is read from the folder where the program **starts**, which may not be your project's folder                                 |
| `remove the option …`                                                              | An old option of `@cipherion/client`. EnQrypt doesn't need it                                                                                             |
| `there is no option …`                                                             | It is misspelt. The message lists the right ones                                                                                                          |
| `the part of @cipherion/enqrypt that checks the engine on Windows can't be loaded` | Use 64-bit Node on x64. If you bundle your app, [leave this package out](guides/production.md#bundlers). If a security program blocked the file, allow it |
| `this SDK speaks version … of EnQrypt's protocol`                                  | Update the older one of the two                                                                                                                           |
| `… one is too old to say whose it is`                                              | Update EnQrypt on this server                                                                                                                             |

## It works, but slowly

- **A loop that waits for each call** is the usual reason. See [Many values](guides/many-values.md).
- **A new client for each request** connects every time. Make one and keep it.

## Ask for help

Send the error's JSON (`JSON.stringify(error)`), the versions of the SDK and of Node, and your operating system. An error never holds a value, but **don't send real data, decrypted or encrypted.** Report security problems as [SECURITY.md](../SECURITY.md) says.
