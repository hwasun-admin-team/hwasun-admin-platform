# Backend access proposal: NOT deployed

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
