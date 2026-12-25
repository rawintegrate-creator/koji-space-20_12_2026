# ADR-001: Multi-tenant foundation for KOJI

- Status: Proposed
- Date: 2026-12-25
- Owner: RAW DIGITAL TECH

## Context

KOJI is intended to serve multiple independent F&B and hospitality businesses. KOJI SPACE is the first flagship tenant, while RAW DIGITAL TECH operates the platform. The current repository contains a substantial tenant-like business workspace, branch identifiers in some ERP records, Firebase/Firestore integration, and JSON-backed server stores. This does not by itself establish complete tenant isolation.

## Decision

Adopt a modular monolith with explicit platform and tenant boundaries. Introduce canonical tenant context before broad feature expansion.

### Identity boundaries

- Platform operators belong to RAW DIGITAL TECH and receive platform-scoped roles.
- Business users gain access through tenant memberships.
- Branch restrictions are grants within a tenant and cannot expand tenant access.
- A user may belong to more than one tenant, with an explicitly selected and server-verified active tenant.

### Request context

A trusted middleware/service resolves:
- authenticated actor
- active tenant
- allowed branch scope
- platform-vs-tenant actor type
- correlation/request ID

The active tenant must be verified against membership or platform authority. Never authorize based only on a request body, query parameter, local storage value or UI state.

### Persistence

- All tenant-owned writes require tenant context.
- Reads and mutations are scoped in repositories/services.
- Unique keys and foreign keys include tenant ownership where appropriate.
- Branch-owned entities require branch ownership validation against the same tenant.
- Background jobs and realtime subscriptions carry explicit tenant context.
- Database row-level security is an additional control, not a substitute for application authorization.

### Migration strategy

1. Inventory all current entities and read/write paths.
2. Classify each entity as platform-global, tenant-owned, or branch-owned.
3. Add tenant identifiers and constraints through backward-compatible migrations.
4. Backfill KOJI SPACE records only after ownership mapping is verified.
5. Add cross-tenant negative tests before enabling tenant onboarding.
6. Migrate JSON-backed persistence to transactional storage by domain, with reconciliation and rollback.
7. Remove legacy paths only after production parity and restore validation.

## Consequences

Positive:
- Clear ownership and authorization boundaries.
- Supports multi-branch tenants and commercial SaaS growth.
- Enables independent tenant configuration and entitlements.

Costs:
- Requires comprehensive data migration and security testing.
- Existing branchId fields must be audited; they cannot be assumed to imply tenant safety.
- Current local JSON stores and hard-coded bootstrap identity logic require redesign before production multi-instance SaaS.

## Required tests

- Tenant A cannot read/update/delete Tenant B records.
- Branch A cannot access Branch B records unless explicitly granted.
- Tenant users cannot call platform administration APIs.
- Public domain resolves only to the matching published tenant content.
- Files, exports, realtime events, jobs, caches and AI retrieval are tenant-scoped.
- Support access is time-limited, reason-coded and audited.
