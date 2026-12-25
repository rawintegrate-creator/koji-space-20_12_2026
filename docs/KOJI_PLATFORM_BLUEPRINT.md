# KOJI Platform Blueprint

> Product and engineering blueprint for the KOJI F&B & Hospitality SaaS platform.
> Owner and publisher: RAW DIGITAL TECH. First flagship tenant: KOJI SPACE.

## 1. Product identity and ownership

- **RAW DIGITAL TECH** owns, develops, operates, and commercializes the software.
- **KOJI** is the multi-tenant SaaS product: **F&B & Hospitality Software**.
- **KOJI SPACE** is the first flagship customer/business tenant running on KOJI. It is a reference implementation, validation environment, and demo tenant—not the software owner.

```text
RAW DIGITAL TECH
└── KOJI — F&B & Hospitality Software
    ├── KOJI SPACE — First Flagship Tenant
    ├── Tenant / Client 002
    └── Tenant / Client 003 ...
```

KOJI is not a POS-only product. It connects customer-facing digital channels to day-to-day operations and management.

## 2. Product promise

One platform to attract customers, publish a brand website, sell products, receive orders, serve customers, and operate a multi-branch F&B or hospitality business.

### Product pillars

1. **Website & Experience** — tenant website, landing pages, CMS, SEO, campaign pages, menus/catalog, brand assets, domain settings.
2. **Commerce & Ordering** — product/menu catalog, cart, checkout, online orders, pickup, dine-in, delivery, QR ordering, order status and customer accounts.
3. **Front of House** — POS, payments, tables, service requests, cashier shifts, receipts and customer-facing workflows.
4. **Kitchen & Fulfilment** — KDS, preparation queues, modifiers, fulfilment status, kitchen-to-service handoff.
5. **Operations ERP** — inventory, recipes/BOM, purchasing, suppliers, receiving, transfers, stock counts, waste, costing and branch operations.
6. **People & Finance** — staff, roles, schedules, attendance, payroll workflows, cashbook, expenses and financial reporting.
7. **Customer & Growth** — CRM, loyalty, customer timeline, campaigns, feedback and retention.
8. **Unified Inbox** — website chat, order conversations and connected messaging channels, with assignment, SLA, internal notes and escalation.
9. **AI & Automation** — tenant knowledge, customer assistant, operator copilot, workflow automation, human approval and usage controls.
10. **Insights** — branch comparisons, sales, product performance, stock health, labour and operational reporting.

## 3. Two application planes

### A. RAW DIGITAL TECH Control Plane — KOJI Super Admin

This is the platform operator console, separate from tenant operations.

- Platform overview: active tenants, branches, usage, incidents and service health.
- Tenant lifecycle: create, suspend, reactivate, archive, plan and configuration.
- Plans and entitlements: modules, limits, usage meters and feature flags.
- Billing operations: subscriptions, invoices, payment status and dunning integration.
- Platform support: tenant support cases and audited, time-limited support access.
- AI platform: provider configuration, model availability, budgets, safety and usage.
- Integration registry: payment, messaging, delivery, analytics and other provider credentials.
- Security: operator roles, MFA policy, audit log, access review and incident history.
- Release operations: feature rollout, maintenance notices and platform status.

Super Admin must never rely on client-side tenant selection for authorization. Every platform action is authorized server-side and audited.

### B. Tenant Business Workspace

Every customer gets an isolated workspace with:
- Business profile and brand settings.
- Multiple branches/outlets and branch-level permissions.
- Dashboard and branch selector.
- Website & Commerce Studio.
- POS, orders, KDS and QR ordering.
- Products/menu, modifiers, recipes and pricing.
- Inventory, procurement, suppliers and warehouse.
- CRM, loyalty, marketing and customer support.
- Unified inbox and AI assistant.
- HR, attendance, shifts and payroll workflows.
- Finance, cashbook and reporting.
- Integrations, users, roles, audit and tenant settings.

## 4. Back Office must manage the public experience

Back Office is the tenant's control center, not merely an internal POS screen. Authorized tenant staff should be able to manage:

- Public website pages, navigation, landing pages, banners, hero content and SEO.
- Storefront/menu/catalog, product photos, descriptions, prices, variants and availability.
- Online shopping/order settings, channels, fulfilment methods and service hours.
- Promotions, vouchers, campaigns, featured products and announcements.
- Customer accounts, order history, loyalty and customer support.
- Chat inbox, assignment, canned replies, AI handoff and escalation rules.
- Content publishing workflow, preview, draft/published status and revision history.

Public website and commerce APIs must read tenant-published content safely. Draft content must not leak publicly.

## 5. Multi-tenant and multi-branch data model

Core ownership chain:

`platform → tenant → branch → operational records`

Required concepts:
- `platform_user`: RAW DIGITAL TECH operator identity.
- `tenant`: customer account/business boundary.
- `tenant_membership`: user membership and tenant-level role.
- `branch`: outlet/location owned by a tenant.
- `branch_membership` or scoped role grants: optional branch-specific access.
- `subscription`, `plan`, `entitlement`, `usage_event`.
- `tenant_domain`, `tenant_theme`, `tenant_settings`.
- `audit_event`: actor, tenant, branch, action, target and timestamp.

Every tenant-owned record must carry a tenant ownership key, directly or through a rigorously enforced parent relation. Branch-specific records also carry `branch_id`. Global catalog/reference records must be explicitly distinguished from tenant-owned data.

### Isolation requirements

1. Resolve tenant context from a verified session and trusted host/domain mapping—not a client-supplied tenant ID alone.
2. Enforce tenant and branch scope in server-side service/repository boundaries.
3. Apply database constraints and row-level security where supported.
4. Scope realtime subscriptions, file access, exports, background jobs, cache keys and AI retrieval by tenant.
5. Add negative tests proving Tenant A cannot read, mutate, export, subscribe to, or infer Tenant B data.
6. Record privileged support access and require reason, expiry and audit trail.
7. Never treat hiding a menu item as authorization.

## 6. Target architecture

Start with a **modular monolith** with strict domain boundaries. Do not split into microservices until scaling or operational evidence requires it.

Suggested domains:
- platform-control
- identity-access
- tenancy
- billing-entitlements
- business-profile
- branch-management
- website-cms
- catalog-commerce
- ordering
- pos-payments
- kitchen-fulfilment
- inventory-recipes
- procurement-suppliers
- crm-loyalty
- customer-support-inbox
- ai-automation
- workforce
- finance
- analytics-reporting
- audit-observability
- integrations

Recommended target capabilities:
- Transactional relational database with tenant-aware constraints and row-level security.
- Object storage for product, menu, brand and evidence images.
- Queue/outbox for reliable background work and integrations.
- Realtime transport with tenant-scoped authorization.
- Centralized logs, metrics, traces, backups and restore drills.
- Provider adapters for payments, messaging, AI and delivery.
- API contracts and schema validation at every external boundary.

**Migration rule:** do not replace Firebase/Firestore or JSON persistence in one risky cutover. Inventory every collection, access path, data owner and write flow; introduce migration/dual-read or export/import plans; validate reconciliation; then switch domain by domain. JSON files must not remain the production source of truth for multi-instance transactional SaaS.

## 7. Inventory and product media standard

Product/menu records should support:
- Tenant and optional branch availability.
- SKU, barcode, category, variants, modifiers and unit.
- Primary image and gallery with object-storage metadata.
- Cost, selling price, tax and channel-specific availability.
- Stock tracking policy and reorder threshold.
- Recipe/BOM links and ingredient consumption.
- Active, draft, archived and out-of-stock states.

Inventory must distinguish on-hand, reserved, available, damaged, expired and in-transit quantities. Support movement ledger, stock count, receiving, transfer, waste, lot/batch and expiry where applicable. Visual recognition may suggest data, but a human must confirm consequential stock adjustments.

## 8. Unified customer service and AI

The existing order chat should be evolved into a unified inbox, not discarded:
- Conversations linked to customer, order, tenant and optionally branch.
- Channels and channel identity.
- Assignment, team, priority, status, SLA and escalation.
- Internal notes, attachments, canned replies and searchable history.
- AI suggestions and automated responses with tenant knowledge boundaries.
- Human approval for refunds, cancellations, discounts and other consequential actions.
- AI usage metering, budget limits, opt-out and audit.

## 9. Keep, consolidate, deprecate

Preserve and improve existing capabilities that support the product promise: POS, orders, KDS, QR ordering, loyalty, recipes, inventory, procurement, HR, finance, reports, CMS/site configuration, Knowledge Base and order chat.

Consolidate duplicate dashboards/KPIs, scattered settings and overlapping automation screens. Move order chat into the unified inbox while preserving conversation history and order linkage.

A feature is removable only after:
1. Usage and route inventory.
2. Dependency and API reference analysis.
3. Data ownership and migration plan.
4. Replacement path and user impact assessment.
5. Tests and rollback plan.

Use `deprecated → migrated → verified → removed`. Do not delete production data as part of UI cleanup.

## 10. Delivery sequence

### Phase 0 — Repository and risk audit
- Map routes, navigation, components, services, APIs, collections and security rules.
- Trace tenant/branch identifiers through every read and write path.
- Identify hard-coded owner identities, session-secret behavior and JSON persistence.
- Establish baseline lint, build and test results.
- Produce feature disposition register: keep, improve, consolidate, deprecate.

### Phase 1 — SaaS foundation
- Define canonical tenant and branch context.
- Define platform operator vs tenant membership identity and role model.
- Add server-side authorization helpers and tenant-scoped repository contracts.
- Add audit events and tenant isolation tests.
- Design relational schema and staged data migration.

### Phase 2 — Super Admin and tenant lifecycle
- Tenant provisioning, plan entitlements, usage, support access and platform audit.
- Tenant onboarding and branch provisioning.

### Phase 3 — Tenant operations
- Harden POS/order/stock/procurement/finance/HR flows with tenant + branch scope.
- Reconcile inventory and sales transactions.

### Phase 4 — Website & Commerce Studio
- CMS page builder/publishing, catalog/media, storefront, checkout, online order and domain settings.
- Back Office preview and publish workflow.

### Phase 5 — CRM, Inbox and AI
- Customer timeline, unified inbox, channel adapters, tenant knowledge and controlled AI workflows.

### Phase 6 — Scale and commercial readiness
- Billing integrations, metering, backups/restore, observability, security review, load tests, onboarding and documentation.

## 11. Definition of done

- Two or more test tenants can operate without cross-tenant data leakage.
- Each tenant can manage multiple branches with branch-level permissions.
- Super Admin and tenant roles are distinct and audited.
- Website content and commerce are tenant-specific and publish safely.
- Public checkout, POS, inventory and order fulfilment reconcile correctly.
- Product media is stored and served securely.
- Inbox conversations are scoped and linked to customers/orders.
- AI retrieval and usage are tenant-isolated and controllable.
- Backup restore, audit, migration and rollback procedures are tested.
- Lint, typecheck, build and automated tests pass in CI.

## 12. Repository execution rules

- Work on `redesign/backoffice-clean-system`; keep `main` protected.
- Make small, reviewable commits by domain.
- Do not claim multi-tenancy is complete until negative isolation tests pass.
- Do not delete features before the feature disposition and migration review.
- Do not expose secrets or copy production credentials into documentation.
- KOJI SPACE is the first tenant fixture/reference implementation, not the SaaS owner.
