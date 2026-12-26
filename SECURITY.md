# Security policy

EnQrypt protects customers' data and keys, so we treat security reports as our top priority.

## Supported versions

| Version           | Supported |
| ----------------- | --------- |
| None released yet | —         |

## Reporting a vulnerability

**Don't open a public issue, discussion or pull request.**

Report it privately in one of these ways:

1. **Preferred:** GitHub private vulnerability reporting, under **Security → Report a vulnerability** on this repository.
2. **Email:** `official@cipherion.in` with the subject `EnQrypt security report`.

Please include:

- the version or commit of the SDK, and of the EnQrypt engine if it matters
- what an attacker can do, and under which assumptions
- steps to reproduce, or a proof of concept
- any ideas for a fix

Don't send real customer data, production keys or credentials. Test values are enough.

## What happens next

| Step                              | Target                                       |
| --------------------------------- | -------------------------------------------- |
| We acknowledge your report        | Within 3 business days                       |
| We share our first assessment     | Within 10 business days                      |
| We fix it and publish an advisory | Depends on severity; we'll keep you informed |

We'll credit you in the advisory unless you prefer not to be named.

## Scope

**In scope:** the code in this repository. Problems in the EnQrypt engine, the agent, the command line or Cipherion's services can be reported the same way; we'll route them to the right team.

**Out of scope:**

- findings that need root or an administrator on the customer's server, or a compromised app
- denial of service through traffic volume
- social engineering of Cipherion staff

## Safe harbour

We won't take legal action against research done in good faith that:

- follows this policy
- avoids harm to customers and their data
- gives us reasonable time to fix the problem before disclosure
