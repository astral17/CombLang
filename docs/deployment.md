# GitHub Pages publication

The repository prepares a static publication of the browser workbench. The
workflow uploads only `apps/web/dist`; it does not publish source files, CLI
builds, or test artifacts. A hosted deployment has not yet been verified.

## One-time repository setup

In the repository, open **Settings → Pages → Build and deployment** and set
**Source** to **GitHub Actions**. The workflow does not change repository
settings.

## Publish

Pushing to `master` runs the existing CI checks, build, and CLI smoke check once,
then deploys that build. Pull requests run CI without publishing. To publish
manually, open **Actions**, select **CI**, and choose **Run workflow**. The
deployment job uses the `github-pages` environment; its deployment URL appears
in that job after a successful publish.

GitHub Pages serves the site publicly. Sharing the URL with only a few people
does not make the site private. CombLang has no server-side draft storage or
sync: keep source backups outside the browser, since drafts are local to a
browser tab. The schematic's wire drawing does not verify native Factorio wire
reach or prove that a blueprint loads and behaves correctly in the game.

Offline use is available only after the first Service Worker install finishes
caching the complete application shell. An updated worker waits for existing
tabs to close; CombLang does not forcibly reload them, so an open tab can keep
running its previous build until it is closed.

## After the first deployment

Use one grouped check in a fresh browser profile:

- Load the page and compiler Worker; compile a circuit and run its tests.
- Import and export a blueprint, then check copy/clipboard behavior.
- Edit a draft, reload the page, and confirm the draft remains available.
- After a later deployment, load the update, then check the app's offline behavior.

These checks establish browser behavior for the tested profile and deployment;
they do not establish native Factorio acceptance.
