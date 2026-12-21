# Workspace review (scratch only)

Use `scratch/workspace-review-abe440` in sibling `fleet` and `fleet-web` checkouts. In Fleet Web
(tested with Node 26; demo entry point uses `import.meta.main`):

```sh
node --test test/providers.test.mjs scratch/review.test.mjs
node scratch/review.mjs
```

Open `http://127.0.0.1:3035`. No npm install, credentials, real plugin fetch or Fleet process.
The loopback demo serves the real provider and upgrade forms with the matching
`fleet/tests/workspace_review` fixture. Markdown is unavailable. Only mock data, please.
Restart the script to reset. Do not run this branch against a real Fleet.

- **Add provider** → name it `work` → **Review access**. Choose one target and confirm trust.
  Inspect **Edit as JSON**. Switching targets or editing JSON clears consent. `work` and
  `personal` can both use `dev:default` without sharing a home. Try **No access** or the
  remote setting, which changes what setup requests. Use separate providers for separate logins.
- **Edit files**: existing tools get role workspace checkboxes including resolver namespaces.
  A single check is still role access. Compare `skills`, `machines` and `legacy` (no setup).
  No change to the role editor, IDs, parameters, resolver behavior or agent cleanup.
- **Edit personal**: select again to retain access, change target or explicitly detach. The
  saved record is below the form. **Upgrade model** → **Check**: even identical requirements
  need fresh approval for each existing home. No machine is opened. The demo simulates one
  upgrade; creation, editing and upgrade use real request serialization, not real storage.

## Android follow-up if adopted (no app changes)

`PARITY.md` → Providers and plugins → upgrade, access review, save and removal need updates.
Update the role wording in `providers/Access.kt` and `res/values/providers.xml` to “Use the
role’s workspace”, “Use the role’s workspace via <name>” and “Role workspace via”. Distinguish
Fleet sign-in deletion from the separate cleanup of workspace logins in the delete dialog.
`providers/Access.kt` and Web previously treated only boolean needs specially; both could copy
an unfamiliar requirement into a grant. Fleet must reject that. Old apps cannot safely review
this new form. Keep existing boolean/array cases, diffs, risk flags and no-setup fallback.

Carry the host choices from both previews into `AccessReview.kt` and `PluginForm.kt`.
Keep the role multi-select in `ui/providers/ProviderFormScreen.kt`. For own use one Choices
row opening a single-selection dialog, no default, with backend/account and **No access**.
Require explicit trust again for a new target, JSON edit, consumer change or upgrade. Show
arbitrary commands, retained logins and cost, and explain detachment vs purge on removal.
Match version checks and failure recovery without replaying writes. Test raw JSON, stale
choices, missing choices and upgrades; check TalkBack, focus and large type. No role picker
for a provider home. Don't mark parity complete until implemented and verified.
