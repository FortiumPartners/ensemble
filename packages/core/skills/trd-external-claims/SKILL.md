---
name: trd-external-claims
description: Verify every TRD statement about an outside API, library behaviour or another repository's contract with a read-only probe, or mark it UNVERIFIED in place and list it in the lock readiness report. Use when refining a TRD, so a design is not built on a filter or field the upstream service does not have.
---

# trd-external-claims

A TRD states things about systems this repository does not own: an API supports a filter, a
library retries on timeout, another repository's endpoint returns a field. Each such
statement is a claim, and a wrong one is not found until the build fails against the real
thing. Before a TRD locks, every claim is either probed or marked.

## The switch

**Default OFF.** Runs only when `ENSEMBLE_TRD_EXTERNAL_CLAIMS=on`. When off, probe nothing,
mark nothing, and report:

```
External claims: NOT RUN ("switch off")
```

**A NOT RUN is never scored as a pass.** It does not count toward Design Readiness and it
does not let a TRD reach lock-ready. Same shape with its own reason where the check cannot
run: `NOT RUN ("no external claims found")` when the scan found none, which is a different
statement from having verified them.

## What counts as a claim

A sentence asserting behaviour of something outside this repository:

- An outside HTTP API's parameters, filters, response fields, status codes or limits.
- A library or framework's behaviour, defaults or version support.
- Another repository's contract: an endpoint shape, a database column, an event payload.
- A managed service's quota, pricing tier or regional availability.

Not a claim: a statement about code in this repository, a requirement about what we will
build, or a design decision. "We will retry three times" is a decision. "The SDK retries
three times by default" is a claim.

## Probing, in order of preference

Read-only, and never provisioning anything. Stop at the first that settles the claim.

1. **The package or source already on disk.** `node_modules`, the vendored copy, the lock
   file for the version actually resolved. A claim about a library's default is answered by
   reading that library.
2. **The other repository's default branch.** For a cross-repository contract, read the file
   that defines it. Name the ref you read, because a contract on a feature branch is not a
   contract.
3. **A vendored fixture or recorded response**, where the repository keeps one.
4. **The real API, read-only.** A GET against public documentation or a documented schema
   endpoint. Never a write, never a call that consumes quota the project pays for, and never
   one needing a credential this check would have to obtain.

**Reproduction may not provision.** No database, container, migration or shared stack. If
settling a claim would need that, the claim is UNVERIFIED and the unverifiability is the
finding, not a reason to go build the stack.

## The three outcomes

Every claim ends in exactly one, written in place next to the claim:

- **Verified.** The claim stands, and the probe is named inline:
  `(verified: botocore 1.34.0 source, retries=3 default)`. A verification with no probe
  named is an impression.
- **Corrected.** The probe contradicted the claim. Rewrite the claim to what the probe
  showed, and name the probe the same way. Do not delete the claim silently: the design
  built on it may need revisiting, and a reader has to see that it moved.
- **UNVERIFIED.** Marked in place as `[UNVERIFIED: <claim> -- <why it could not be probed>]`,
  and listed in the lock readiness report. The reason is specific: no credential, no public
  schema, needs a running instance. "Could not verify" is not a reason.

**UNVERIFIED does not block the lock on its own, and it is never silent.** A TRD may lock
carrying marked claims, because some genuinely cannot be probed from here. What it may not
do is lock carrying claims nobody looked at, which is why the readiness report lists every
marked one and the count of probed ones beside it.

## What the report says

```
External claims: 11 found, 8 verified, 1 corrected, 2 UNVERIFIED
  UNVERIFIED: Stripe tax API supports per-line exemption -- no public schema, needs account
  UNVERIFIED: talent /candidates returns `placement_id` -- repo private to this machine
```

A found-count beside the verified-count, so a scan that found nothing cannot read like a
document with nothing to check. Where the found-count is zero, that is the
`NOT RUN ("no external claims found")` case above and it reports as such.
