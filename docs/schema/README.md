# Backend access proposal: NOT deployed

## Read this status first

All four SQL files are **local review proposals**, not executable rollout instructions or deployed features. They are tested in order only in ephemeral fixtures:

1. Workstream access: stable areas and narrow assignment-based task editing.
2. Immutable documents: first draft; deliberately demonstrates empty-shell and duplicate retry limitations.
3. Atomic submission: closes serial document+first-version atomicity and request replay in the local prototype.
4. Guideline/review refinement: adds exact guideline baseline and enforced idempotent review in the combined local prototype.

Statements below about missing atomicity, review idempotency or guideline binding describe the earlier individual draft. The combined fourth draft tests those serial behaviors, but **still cannot be promoted**: no real PostgreSQL concurrency, strict in-flight revocation, HTTP/Supabase integration, reviewed migration, member directory or working client submission UI exists. No files in this folder are applied remotely.


The live application still uses the original collaboration schema. Its `owner` field is display text, not verified identity or access control. All current project developers can edit project tasks. The new UI's area cards and owner filters do not change these rights.

`workstream-access-proposal.sql` is an executable review draft, intentionally outside `supabase/migrations`. It has only been run against an ephemeral local PGlite database with fabricated accounts. No remote project settings, policies, users or data have changed.

## What this bounded draft prepares

- Stable project-bound workstream IDs and parent-child structure, with readable titles and purpose.
- Coordinator-created assignments tied to existing project membership. No auto-registration, membership creation or role promotion.
- Real task assignee UUID separate from the original display-only owner label. No guessing identities from names.
- Coordinator edits any task; a developer edits only their own task in an actively assigned workstream. Reviewer assignment does not create developer rights.
- Explicit replacement of the original permissive `task_edit` policy. Adding another policy would leave the old broad rights effective.
- Existing tasks, phases, feedback and owner labels are retained. Existing tasks start unassigned.
- Current database membership is checked on every action, not cached JWT role metadata. Membership removal cascades assignment removal and clears only task assignee, preserving the task and its workstream.
- No anonymous access, security-definer functions, new access to `auth.users`, or another person's email.

## Do not apply this draft yet

Applying this draft alone would deliberately stop developers editing old unassigned tasks. The current frontend does not yet provide the real area/assignee editor. Therefore this is **not a ready production migration**. The safe rollout needs:

1. Review schema and policies against the actual remote baseline, including any extra permissive policies and automatic API grants.
2. Design and authorize a minimal coordinator member-label directory. The current membership table is self-readable only; do not widen it or fetch all private emails for a picker.
3. Implement a capability-gated client and coordinator area/assignment editor, with explicit verified identities and no guessed backfill.
4. Generate a real migration using the supported Supabase migration workflow. Take a tested backup and retain recovery SQL; no destructive rollback of populated workstreams.
5. Obtain the user's required approval for the concrete schema/access change. Stage in a separate authorized test project first.
6. Validate actual Postgres/PostgREST, two independent account sessions, REST direct requests, CAS races, membership removal, and tree concurrent mutation under the production isolation level. PGlite is not a replacement for those checks.
7. Deploy compatible client, create reviewed assignments, and enable narrowed permissions in a coordinated release. Confirm all intended developers retain their intended work access.

## Test evidence and limits

`tests/workstream-access-proposal.test.ts` exercises the draft on the original populated baseline. Nine local tests cover RLS/grants, nonmember denial, cross-project references, assignment FK, self-assignment denial, metadata spoofing, reviewer non-elevation, old broad task policy replacement, protected binding fields, tree cycles, revision checks, role downgrade, membership deletion and rejection of snapshot-isolation tree edits.

The draft runs in a transaction, is intended to execute once and fails on existing objects. It does not silently skip mismatched schema with `IF NOT EXISTS`. Multi-session concurrency, HTTP API behavior, Supabase default grants and remote advisors are not tested locally. The advisory-lock tree trigger rejects non-READ-COMMITTED transactions because lock waits do not refresh older snapshots. It still requires real multi-session validation; do not call it concurrency-proven.

Task binding clearing during membership deletion is allowed by the trigger; ordinary developer self-clearing still fails the new UPDATE policy's `WITH CHECK`. This allows offboarding without blocking the administrator's membership deletion.

## Deliberately not implemented here

- Append-only administrative audit.
- Shared volunteer applications, real deployment records or automated deploys.
- Uploads, operational education records, photos, finance/payment processing.
- A member directory or client member-management capability.

Those are separate reviewed increments. A successful review of work never means PR approval or permission to deploy.

References: [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html), [PostgreSQL locking](https://www.postgresql.org/docs/current/explicit-locking.html).

## Separate immutable-document draft

`submission-revisions-proposal.sql` builds on the access proposal and is also **local only**. It prepares coordinator-written guidelines, assigned-developer submission documents, append-only revisions and reviews tied to an exact version. Author and creation time are server defaults excluded from client INSERT grants. No UPDATE/DELETE is granted, including to app coordinators. The original membership check still applies on every new revision.

A proposed next revision is checked against the visible head; a composite unique primary key provides the atomic boundary when two writes race for the same next revision. A conflict is not automatically retried as a new revision. The client must re-read, preserve the user's draft and explicitly resolve the conflict. Concurrent multi-session behavior still needs real PostgreSQL testing.

Nine local tests cover assigned authors, coordinator-only guidelines, immutable rows, author spoofing, accepted-review permission, v1 review preservation after v2, stale/gapped versions, nonexistent review versions and revoked assignment, cross-project/nonmember denial, and explicit demonstrations of empty-shell/duplicate-retry blockers. A second developer assigned to the same area cannot append another developer’s document. Accepted means coordinator review of that exact submitted revision only. Commit strings and test descriptions are participant claims, not verified CI/deployment evidence. There is no automatic publish, PR approval, attachment upload, URL fetching or operational finance action.

No transactional document-creation RPC or idempotency receipt exists yet: the future client must not claim atomic document+first-version submission or duplicate-safe network retry until those are implemented and tested. An empty document shell may exist if its later first revision insert fails. This is another reason not to expose the draft as a finished submission workflow.

Before any promotion, an atomic authenticated operation must create document + initial revision together and record request ID plus canonical payload hash. Same ID/same payload must return the original receipt; same ID/different payload must reject. Revoke direct document-creation grants so clients cannot bypass that operation. Review inserts need equivalent idempotency semantics. Add an exact guideline-document revision foreign key to each submission revision, or clearly specify that a submission has no agreed guideline baseline. Currently guidelines can also receive an accepted review; this is not a deployment authorization. These are confirmed limitations, not implemented capabilities.

## Atomic write refinement (also LOCAL ONLY)

`atomic-submission-proposal.sql` is a third, separate review draft. It builds on the earlier drafts and revokes authenticated direct document/revision INSERT grants, including column-level grants. One intended RPC runs as a dedicated nonlogin, non-BYPASSRLS role with explicit minimal grants and policies; it uses fixed empty search path, fully qualified objects and no dynamic SQL. PUBLIC/anon execution is revoked.

The actor comes from `auth.uid()`. Current membership and assignment are checked before **and after** waiting on the logical-request lock. A server-computed SHA256 of typed JSON payload is scoped by project, actor, operation and request UUID. Exact replay returns the original document/revision receipt; changed payload with the same key conflicts. Document, first revision and receipt are written in the same function transaction. Local tests verify failed first revision leaves no shell or receipt and that direct table bypass is rejected.

This does **not** make the draft rollout-ready. Strict revocation ordering while transactions overlap needs a reviewed membership/assignment row-lock design and real multi-session PostgreSQL tests. Rechecking after an advisory wait alone does not prove that guarantee. No PostgreSQL server/psql/docker was available in this environment; PGlite tests are serial simulations. Review events still need an equivalent enforced idempotent path, submissions still lack exact guideline revision binding, and a member directory/client workflow is not implemented. Remote policy/advisor/PostgREST checks remain outstanding. The refinement is not used by the website.

## Exact guideline and review refinement (fourth LOCAL draft)

`guideline-review-proposal.sql` builds on the first three drafts in an isolated test database only. It adds a same-project, exact guideline revision FK and same-workstream/kind validation for **new** submission revisions. Existing old draft rows are not guessed/backfilled. Earlier guideline versions remain the baseline for earlier submissions even after later versions exist.

The new `portal_write_document_v2` RPC includes guideline IDs in its server payload hash and uses a new operation namespace. The old RPC's authenticated execution is revoked, so it cannot bypass the new baseline requirement. Old receipts remain historical rather than silently reinterpreted.

`portal_review_document` creates one exact-version review and receipt atomically; same key/same payload replays the result, changed payload conflicts. Direct client review INSERT is revoked including column grants. Only submissions can be reviewed by this RPC. Developers can comment, reviewers can comment/request changes, and only coordinators can mark accepted. Acceptance does not mean deployment or a GitHub PR approval. Current role is checked again after any advisory wait before replay. No new membership/assignment UPDATE privileges were granted to the isolated role.

Eight local PGlite tests cover missing guide rollback, old-RPC bypass denial, exact v1/v2 baselines, other-area/nonexistent/wrong-kind guide rejection, review retry/conflict, coordinator-only acceptance, direct-write denial, nonmember/revoked replay, rollback after invalid review and privilege limits.

These refinements close the earlier serial empty-shell, guideline-link and review-retry examples **in the isolated combined prototype only**. They do not imply deployed capability. Strict concurrent revocation ordering, multi-session concurrent retry/CAS, PostgREST/Supabase integration/advisors, production baseline/default-grant review, compatibility migration/backfill, member directory and client UX remain blockers. Ordinary statement-snapshot authorization may allow already-in-flight operations to complete; immediate revocation of an in-flight operation is not guaranteed. Do not apply any of these SQL files to a live project.

### Review meaning in the DEV prototype

A review is an event about one submitted revision, not the whole document's latest version. Version1 may be accepted after version2 exists; that does not accept version2. The prototype permits a coordinator to accept their own submission because no independent-approver requirement has been established for DEV review. It must not be reused as the real education center's expense approval policy. Separation of duties and final operational approval rules require a separate product/security decision. There is no automatic release approval, production deployment or monetary payment.

## Local PostgreSQL availability check (2026-11-03 09:32 UTC)

`command -v` found no postgres, pg_ctl, initdb, psql, docker or podman. Standard installed-server locations /usr/lib/postgresql, /usr/local/pgsql and /opt/postgresql were absent. No software was installed and no hosted database was used as a substitute. Therefore the multi-session PostgreSQL concurrency/revocation cases are **NOT RUN**. PGlite checks remain serial local evidence only.
