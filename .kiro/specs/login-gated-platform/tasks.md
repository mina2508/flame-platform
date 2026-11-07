# Login-Gated FLAME — Tasks

Build order respects data deps (DB → API → client). Each task maps to design.md §5.

- [ ] 1. D1 migration `alters-login-gated.sql`: NewsPost.countryId/schoolId/isPublic,
      Activity.countryId, User.personId (+ index). Apply to remote D1.
- [ ] 2. API global auth gate: `app.use('/api/*', gate)` requiring JWT except
      allowlist (auth/login, forgot, reset, change-password; GET /form-fields;
      POST /applications; GET /uploads/:key). Remove per-route publicity.
- [ ] 3. API content scoping: `canSeeContent(user, item)` helper in scope.js;
      apply to /api/news + /api/activities list + details (news/activity);
      posting endpoints enforce poster roles + role-based country/school defaults.
- [ ] 4. API user↔person: POST /api/users accepts personId OR inline person
      (role→position map); email uniqueness across User+Person; people lists
      return hasAccount + activated.
- [ ] 5. Client AuthGate: gate every route except /login, /admin/reset, Apply;
      login landing; remember intended URL → redirect after login.
- [ ] 6. Client enhanced Login: branding, show/hide pw, remember me, forgot link,
      EN/FR, friendly errors, mobile + "Apply to FLAME" entry (opens ApplyModal).
- [ ] 7. Client unified nav (AppShell sidebar/drawer) + role-aware Home launcher
      (embed Dashboard + quick-link cards).
- [ ] 8. Client ContentEditor: optional Country/School selects with role defaults;
      highlighted "public" description; hide editor for non-poster roles.
- [ ] 9. Client UsersAdmin link-to-person flow (select existing / create new popup)
      + Database person lists account-status badges.
- [ ] 10. Build, deploy worker, push client; seed dummy data; verify live.
- [ ] 11. Update docs/deck.
