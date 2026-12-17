# Making a new Axiom app

Every Axiom product (gate access, workshop management, salon and spa…) starts as a copy of this framework.

## Start

1. Create the new repository from this one (GitHub: **Use this template**, or clone and push to a new repository).
2. In `package.json`, set `name`, `version` (`0.1.0`) and `description`.
3. In `src/content/app.js`, set the app's name, short name, description and `homePath`.
4. Replace `src/content/pitch.js` with what this app does for its customers.
5. Replace the home route in `src/routes/public.js` with the app's own home page. Keep the brand page at `/brand`
   if you like: move the route, don't delete the content file.
6. Update the privacy notice for what this app collects.
7. Add features as [ARCHITECTURE.md](ARCHITECTURE.md) describes. Keep `SHELL_VERSION` as it is: it records which
   framework version the app is built on.

## Staying up to date

* Framework changes are listed in this repository's `CHANGELOG.md`, with a version in `SHELL_VERSION`.
* To take an update into an app: add this repository as a remote named `framework`, merge the tag you want into a
  branch, resolve conflicts (usually only in `src/content/` and routes you replaced), run `npm run verify`, and open
  a pull request. Update the app's `SHELL_VERSION` to match.
* `/version` reports each app's framework version, so Axiom can see which apps are behind.
* Security fixes are released as a patch version and applied to every app that is behind.
