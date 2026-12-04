# Trajectory Governance Sales Demonstration Runbook

**Audience:** technical evaluators, prospective design partners, security reviewers  
**Runtime:** Node.js 22, Wrangler 4.112.0, local Cloudflare D1  
**Data classification:** synthetic demonstration records only  
**Execution boundary:** pre-provider authorization and permit claim; no external provider is called

## Demonstration objective

Show a complete, reproducible governance path through the Worker API and a real local D1 database:

1. Submit a delegation provenance record with authority status pending.
2. Record an independent authority attestation using a separate API credential.
3. Activate the delegation through an administrator-authorized lifecycle event.
4. Request authorization using an API key cryptographically hashed in D1 and bound to the delegate subject.
5. Receive REQUIRE_CONFIRMATION for an action requiring principal approval.
6. Record server-timestamped confirmation using a separate API key bound to the DPR principal.
7. Re-evaluate the exact action and policy version; receive ALLOW and a short-lived opaque permit.
8. Submit two concurrent claims for the same permit. Exactly one must succeed; the other must be rejected.
9. Read the persisted DPR back from the Worker API.
10. Submit a second non-confirmation action twice; the duplicate action digest must return `409 ACTION_PERMIT_ALREADY_ISSUED`.

The D1 integration test asserts one 201 claim and one 409 conflict for the concurrent claim. It also asserts that provider execution remains NOT_PERFORMED.

## Run locally

From the repository root:

```bash
cd service
npm ci
npm run db:migrate:local
npm run demo:trajectory
npm run demo:trajectory:api
```

- `demo:trajectory` runs the deterministic semantic evaluator against the committed synthetic dataset.
- `demo:trajectory:api` seeds ephemeral CI-style API keys in local D1, starts the Worker locally, and exercises the authenticated API workflow including concurrent permit claim.
- The API demonstration uses only the local D1 database. It does not deploy the Worker or write to a production account.

## Expected API outcomes

| Stage | Expected result |
|---|---|
| DPR intake | 201; authority validation pending |
| Independent authority attestation | 201 |
| Lifecycle activation | 201; lifecycle head version advances |
| Initial authorization | 201; REQUIRE_CONFIRMATION |
| Principal confirmation | 201; append-only confirmation evidence |
| Re-authorization | 201; ALLOW and one-time opaque permit |
| Concurrent permit claim | Exactly one 201 CLAIMED and one 409 conflict |
| DPR read-back | 200; stored DPR returned |
| Duplicate action authorization | 409; no second active or claimed permit issued |
| Provider invocation | NOT_PERFORMED |

## Identity and scope separation

The runbook creates five distinct local API credentials:
- DPR submitter: `trajectory:dprs:write` and `trajectory:dprs:read`
- Authority validator: `trajectory:authority:validate`
- Lifecycle administrator: `trajectory:lifecycle:write` and `trajectory:lifecycle:admin`
- Delegate: `trajectory:authorize` and `trajectory:permits:claim`, bound to the DPR delegate ID
- Principal: `trajectory:confirm`, bound to the DPR principal ID and type

The submitter cannot validate its own DPR. Organization-level credentials cannot impersonate the delegate. Principal confirmation cannot be supplied as a caller-controlled confirmation object; it must be recorded through the principal-bound endpoint.

## What the demonstration proves

When the local D1 integration command passes, it provides evidence that:
- the current Worker route dispatch works;
- API-key hashing, scope checks, and subject binding work against D1;
- the migration schema supports the complete synthetic path;
- authority, lifecycle, confirmation, and decision records persist;
- a permit is issued only after ALLOW;
- current lifecycle-version bindings are checked before claim;
- a permit cannot be claimed twice under concurrent requests;
- a canonical action digest cannot receive a second active or claimed permit.

## What it does not prove

It does not prove:
- real-world authority evidence is cryptographically verified;
- a centrally managed policy registry is authoritative;
- lifecycle principal signatures or a correction/supersession workflow exist;
- the caller actually performs the exact action after claim;
- any external provider accepted or executed the action;
- provider outcomes are independently verified or reconciled;
- production D1, production Worker deployment, key rotation, monitoring, or customer data isolation have been independently audited;
- certification, regulatory compliance, or independent conformance.

Do not describe this as a production execution gateway or certified compliance product. It is a candidate governance API with a working local D1 pre-provider claim flow.

## Production launch prerequisites

Production deployment is a separate, authorized operation. The deploy workflow resolves the D1 database by its configured name and fails closed if it cannot resolve exactly one database. Before dispatching production deployment, the owner must configure and verify:
- Cloudflare account and API credentials in GitHub Actions secrets;
- the intended D1 database and migration target;
- Worker issuer and signing secrets;
- production allowed origins and service variables;
- deployment environment protection/approval;
- post-deployment health, key-discovery, and end-to-end smoke tests.

No production deployment is claimed by this runbook.
