# Making a new Axiom app

Every Axiom product (gate access, workshop management, salon and spa…) starts as a copy of this framework.

## Start

1. Create the new repository from this one (GitHub: **Use this template**, or clone and push to a new repository).
2. In `package.json`, set `name`, `version` (`0.1.0`) and `description`.
3. In `src/content/app.js`, set the app's name, short name, description and `homePath`.
4. Register the app in the Axiom back office (Admin → Licensing) and set its app code in
   `src/content/licensing.js`. Put the development key in your own `.env`, never in the repository. The rules are
   in [LICENSING.md](LICENSING.md); the spec, test vectors and reference clients are already in `licensing/`.
5. Replace `src/content/pitch.js` with what this app does for its customers.
6. Replace the home route in `src/routes/public.js` with the app's own home page. Keep the brand page at `/brand`
   if you like: move the route, don't delete the content file.
7. Update the privacy notice for what this app collects.
8. Leave `/design` and its files (`src/content/design.js`, `src/views/design/`, `public/css`, `public/js`) as they
   are. They are the shared reference; a change to them belongs in the framework ([DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)).
9. Add features as [ARCHITECTURE.md](ARCHITECTURE.md) describes. Keep `SHELL_VERSION` as it is: it records which
   framework version the app is built on.

## Brand files

The logos, icons, circuit art and link-preview picture in `public/img/` are copies of the Axiom website's
(`Stefs-Time/axiom-website`, `public/img/`). Don't edit them in an app. When the website's artwork changes, the
framework takes the new files first: copy them into `public/img/`, update the checksums in
`test/brand-assets.test.js` in the same pull request (the test fails until you do), and release a new framework
version. Apps then take that version as below.

## Licensing files

`licensing/` and the pinned public keys in `src/content/licensing.js` work the same way: they come from the Axiom
website repository through the framework. Don't edit them in an app; only the app code in
`src/content/licensing.js` is the app's own. See [licensing/README.md](../licensing/README.md).

## Staying up to date

* Framework changes are listed in this repository's `CHANGELOG.md`, with a version in `SHELL_VERSION`.
* To take an update into an app: add this repository as a remote named `framework`, merge the tag you want into a
  branch, resolve conflicts (usually only in `src/content/` and routes you replaced), run `npm run verify`, and open
  a pull request. Update the app's `SHELL_VERSION` to match.
* `/version` reports each app's framework version, so Axiom can see which apps are behind.
* Security fixes are released as a patch version and applied to every app that is behind.
