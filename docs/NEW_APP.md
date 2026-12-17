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
7. Leave `/design` and its files (`src/content/design.js`, `src/views/design/`, `public/css`, `public/js`) as they
   are. They are the shared reference; a change to them belongs in the framework ([DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)).
8. Add features as [ARCHITECTURE.md](ARCHITECTURE.md) describes. Keep `SHELL_VERSION` as it is: it records which
   framework version the app is built on.

## Brand files

The logos, icons, circuit art and link-preview picture in `public/img/` are copies of the Axiom website's
(`Stefs-Time/axiom-website`, `public/img/`). Don't edit them in an app. When the website's artwork changes, the
framework takes the new files first: copy them into `public/img/`, update the checksums in
`test/brand-assets.test.js` in the same pull request (the test fails until you do), and release a new framework
version. Apps then take that version as below.

## Staying up to date

* Framework changes are listed in this repository's `CHANGELOG.md`, with a version in `SHELL_VERSION`.
* To take an update into an app: add this repository as a remote named `framework`, merge the tag you want into a
  branch, resolve conflicts (usually only in `src/content/` and routes you replaced), run `npm run verify`, and open
  a pull request. Update the app's `SHELL_VERSION` to match.
* `/version` reports each app's framework version, so Axiom can see which apps are behind.
* Security fixes are released as a patch version and applied to every app that is behind.
