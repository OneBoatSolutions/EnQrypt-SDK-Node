# How it works

## The parts

```
  your server                                              Cipherion
 ┌────────────────────────────────────────────────┐
 │  your app                                      │
 │  ┌──────────────────────┐    ┌──────────────┐  │      ┌───────────────┐
 │  │ your code ─ the SDK ─┼────┤ the engine   ├──┼──────┤ may this      │
 │  └──────────────────────┘    └──────────────┘  │      │ instance work?│
 │         │              socket or pipe          │      └───────────────┘
 │         ▼                                      │
 │  your database: only encrypted text            │
 └────────────────────────────────────────────────┘
```

- **The SDK** is a thin library in your program. It holds no keys, does no cryptography, opens no network connection and has no dependencies.
- **The engine** is a separate program on the same server, under its own account. It encrypts and decrypts.
- **Cipherion** decides whether your instance may work, and gives the engine what it needs to use your app's keys. **Your values are not sent to Cipherion.**

## What happens in a call

1. The SDK checks your value and notes its type. If it can't be kept exactly, you get an error, and nothing is sent.
2. If there is no connection yet, the SDK looks for the engines on this server, checks that EnQrypt made them, and asks each one which app it is for.
3. It sends the value to your app's engine. Calls made while the engine is busy wait, and then go out together as one request.
4. For each request, the engine asks Cipherion. This is why freezing an instance on the dashboard works at once, and why **nothing can be encrypted or decrypted while Cipherion can't be reached.**
5. The engine answers. Each call gets its own part of the answer, or its own error.

**If a call takes too long,** its connection is closed and never used again. So a late answer can't be given to another call.

## The stored text

```
EQ:1:00000000-0000-0000-0000-000000000000:…
│  │ └ your app's ID
│  └ the version of the keys
└ EnQrypt
```

The rest is only for the engine. Your code may rely on two things: the text starts with `EQ:` and a number, and the app ID comes next. Don't take the rest apart.

Each value is encrypted by itself, and differently each time. If one character changes, the engine refuses the value.

## What is protected

| If someone…                                | Is the data safe?                                                             |
| ------------------------------------------ | ----------------------------------------------------------------------------- |
| Steals the database, a backup or an export | Yes. They have only encrypted text                                            |
| Reads your code or your settings           | Yes. The app ID isn't secret, and the SDK has no keys                         |
| Changes an encrypted value                 | They can't make up a value. It is refused                                     |
| Puts another program in the engine's place | The SDK notices, and sends nothing                                            |
| Takes over your app, or its account        | **No.** Your app can decrypt, so they can too. Freeze the instance to stop it |
| Is an administrator of the server          | **No**                                                                        |

Encryption doesn't hide everything:

- **How long a value is** can be seen from the length of the stored text.
- **Which fields are empty** can be seen, because `null` stays `null`.
- **A value can be moved.** Someone who can write to your database can copy an encrypted value from one row to another of the same app, and it still decrypts. If that matters, encrypt the record's ID together with the value, in one text, and compare it after decrypting.
- **A decrypted value is in your program's memory,** like any other value, until Node clears it.

## How the SDK knows the engine

If the engine is stopped, another program could wait in its place and be sent your data. So the SDK checks first, and refuses if it isn't certain:

- **On Linux,** the folders must belong to root, and the socket to the engine's own account. Nobody else may be able to write there.
- **On Windows,** the pipe must have been made by the engine's own service account. Node can't ask for that, so a small native part does. It checks the same connection that is then used.

## What the SDK never does

- It never logs.
- It never puts a value in an error.
- It never opens a network connection.
- It never changes `process.env`, or runs a script when it is installed.
- It never gives you a rounded number or a replaced character without an error.
