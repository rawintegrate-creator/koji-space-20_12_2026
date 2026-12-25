# KOJI Repository Audit — Initial Risk Register

Date: 2026-12-25  
Branch: `redesign/backoffice-clean-system`  
Scope: first-pass review of repository structure and selected core files. This is not a complete line-by-line security or dependency audit.

## Verified repository observations

- Frontend stack includes React 19, TypeScript, Vite, Tailwind CSS 4 and Lucide.
- Server stack includes Express and Firebase/Firestore integration.
- Back Office is concentrated in a very large `src/components/backoffice/BackOffice.tsx` file, with domain components alongside it.
- Existing domain surfaces include POS, orders, KDS, QR ordering, inventory, recipes, purchasing, suppliers, HR, attendance, payroll workflows, finance, reporting, CMS/site configuration, Knowledge Base and order chat.
- Public landing experience is separate from Back Office components. Existing site configuration is a foundation for a tenant-aware Website & Commerce Studio.
- ERP records include branch identifiers in several models. This does not prove tenant isolation.
- Server persistence includes JSON-backed stores and staff account/token-revocation files.
- Staff auth currently contains a fixed bootstrap-owner email allowlist. This is legacy KOJI SPACE-specific behavior and must be replaced with provisioned platform/tenant identity before general SaaS onboarding.
- Firestore rules contain detailed schema validation, but tenant-level authorization must be audited collection by collection.
- Existing order chat has useful order-linked behavior and should be migrated into a unified inbox without losing history.

## Priority risk register

| Priority | Area | Finding / risk | Required action |
|---|---|---|---|
| P0 | Tenant isolation | No verified end-to-end tenant context across every API, collection, file, job and realtime path | Build entity ownership matrix; implement server-side tenant context; add negative cross-tenant tests |
| P0 | Staff identity | Bootstrap owner allowlist is hard-coded to a specific first tenant | Replace with platform operator and tenant membership provisioning; preserve a controlled migration for existing owner |
| P0 | Session secret | Ephemeral fallback makes sessions unstable across restarts/instances | Production now fails closed without a configured 32+ character `STAFF_SESSION_SECRET`; provision via secret manager |
| P0 | Persistence | JSON-backed mutable business data is unsafe as shared multi-instance transactional SaaS storage | Inventory stores; plan relational migration per domain with reconciliation and rollback |
| P1 | Firestore rules | Existing validation does not by itself demonstrate tenant isolation | Review every collection rule and query; enforce tenant ownership and membership checks |
| P1 | Branch authorization | Branch IDs exist in some entities, but ownership validation is unproven | Validate branch belongs to active tenant on every read/write |
| P1 | Back Office structure | Large root component creates change and regression risk | Extract domain navigation, route boundaries and feature modules incrementally |
| P1 | Public CMS/commerce | Existing site configuration is not yet proven tenant-aware or publish-workflow complete | Define tenant-scoped content model, preview, publish and public read API |
| P1 | Chat | Existing order chat is order-centric | Preserve it; introduce unified inbox conversation model and channel adapters |
| P2 | Quality | Package scripts expose typecheck/lint and build; test coverage baseline not established | Establish baseline and add unit, integration, isolation and end-to-end suites |
| P2 | Observability | SaaS-wide tenant usage, audit, health and restore controls not verified | Add structured logs, metrics, audit, backups and restore drills |

## Immediate engineering sequence

1. Complete route/API/collection and read-write call graph inventory.
2. Establish CI baseline: install, typecheck, build, and existing tests.
3. Define canonical platform actor, tenant, membership, branch and request context.
4. Implement and test authorization helpers before migrating business routes.
5. Migrate one low-risk domain end-to-end as a reference slice.
6. Apply the same tenant-scoped repository pattern domain by domain.
7. Build Super Admin tenant lifecycle only after identity and tenant boundaries are reliable.
8. Expand public CMS and commerce with tenant-domain resolution and draft/publish isolation.

## Current patch in this branch

- Added KOJI platform blueprint and ADR-001.
- Production staff session signing now requires an externally configured `STAFF_SESSION_SECRET` of at least 32 characters. Development retains an ephemeral local fallback.
- Existing legacy bootstrap-owner identities remain temporarily intact; removing them without an identity migration could lock out the current flagship tenant.
- No claim is made that tenant isolation, Super Admin, billing, or full SaaS conversion is complete.


## Expanded route and persistence inventory (2026-12-25)

This section records the next-pass inspection of the current branch. It is an inventory, not a claim that every handler has received a line-by-line security review.

### Server route surfaces observed

The Express entry point is `server.ts`. It registers the following route modules:

- `server/staffAuth.ts` — staff status, owner claim, registration, login/logout, session introspection, password change, staff directory/requests, approval/rejection, activation, role changes and password reset.
- `server/opsStore.ts` — order and POS operations (registered by `registerOpsStoreRoutes`).
- `server/memberStore.ts` — member/customer operations.
- `server/backofficeStore.ts` — warehouse items, recipes, inventory logs, attendance, QR tables/entries, service requests, job-desk templates/submissions, outlet issues, store config and shift register.
- `server/erpStore.ts` — employees, shifts, payroll, stock checks/audits, central warehouse, transfers, suppliers, purchase orders, cashbook, automation, reports and warning-letter workflows.
- `server/chatStore.ts` — order-linked customer/staff chat.
- `server/knowledgeStore.ts` — Knowledge Base.
- `server/notificationsStore.ts` — notifications.
- Additional direct routes in `server.ts` include uploads, product image processing, Wi-Fi QR, attendance photo, QRIS settings, site config, group orders and map reverse lookup.

### Verified architectural risks

1. **No canonical tenant request context is visible in the inspected route registration pattern.** Existing staff caller resolution returns email, role and staff account; it does not yet establish a trusted tenant membership + branch authorization context.
2. **Branch defaults are unsafe as a SaaS boundary.** ERP shift, stock-check and transfer handlers include client/body-derived branch IDs and legacy defaults. Every such ID must be resolved against a branch owned by the authenticated tenant on the server.
3. **JSON persistence is shared mutable state.** ERP, Back Office, chat and related stores use JSON read/write helpers. This is not a safe multi-instance transactional persistence layer for concurrent tenant workloads.
4. **Legacy owner identity is product-specific.** Staff auth and Firestore rules both contain bootstrap owner email identities. Migration must provision platform operators and tenant memberships before retiring those identities.
5. **Firestore schema validation is not tenant authorization.** The rules file has extensive field validation and a default-deny fallback, but collection-level access must separately prove tenant membership, branch access and immutable ownership.
6. **Uploads and realtime need tenant boundaries too.** Static `/uploads`, live events, chat, notifications, exports, scheduled automation and backups must not become cross-tenant side channels.
7. **CI/test baseline is absent from the current tree.** The repository currently has build and TypeScript lint scripts, but no checked-in workflow directory or test suite was found in the branch tree inspected for this pass.

### Required tenant ownership matrix

Before changing a business endpoint, record for each entity:
- owning `tenantId` (immutable after creation except controlled migration);
- optional `branchId`, validated as belonging to that tenant;
- permitted tenant roles and branch grants;
- server route and service/repository that read or mutate it;
- Firestore collection or current JSON file;
- realtime topic, upload/export path and background job consumers;
- migration source, idempotency key, reconciliation and rollback plan.

### Mandatory request authorization contract

- Resolve the actor from a verified server session.
- Resolve platform-operator status separately from tenant membership.
- Resolve the tenant from a trusted tenant domain / selected membership that the actor is authorized to access; never trust a raw client `tenantId` as authorization.
- Resolve every requested branch by querying it under that tenant.
- Apply tenant scope in the repository/service layer, not only in the UI.
- Include tenant and branch context in audit events and realtime authorization.
- Reject missing/ambiguous tenant context for tenant-owned writes.
- Add negative tests proving Tenant A cannot read, mutate, enumerate, export or subscribe to Tenant B data.

### Safe implementation order

1. CI baseline and a test harness.
2. Platform actor, tenant, membership and branch data model + migration plan.
3. Central server-side tenant/branch authorization primitives and negative tests.
4. One vertical reference slice (recommended: branch-scoped catalog or orders) with route, persistence, realtime and tests all tenant-aware.
5. Migrate the next domain only after the reference slice passes isolation tests.
6. Super Admin tenant lifecycle, entitlements and billing after identity boundaries exist.
7. Tenant-aware CMS/storefront, domains and publishing.
8. Inbox/channel adapters, AI context isolation, metering and commercial readiness.

### Explicit non-goals for this pass

- Do not remove existing POS, order, KDS, QR, loyalty, inventory, recipes, procurement, HR, finance, CMS, Knowledge Base or chat features.
- Do not perform a blind JSON-to-database migration.
- Do not make client-side hiding a substitute for server authorization.
- Do not claim SaaS readiness until isolation tests, backup/restore drills and production deployment checks pass.
