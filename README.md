# tourmaline-import

The package of the Tourmaline Archive Connector: the code that keeps
Tourmaline's catalog current with the official MakeHuman 2 archives, and that
adds what only the legacy server has. It plans, compares and reports; reading
and writing the database is left to the application that uses it. A library,
not a program: [docs/interface.md](docs/interface.md) says what the application
supplies. The connector is this package and the scripts in
[tourmaline-backend](https://github.com/fkm/tourmaline-backend) that run it.

## Install

The package is published to GitHub Packages:

```sh
echo "@fkm:registry=https://npm.pkg.github.com" >> .npmrc
npm install @fkm/tourmaline-import
```

It is raw ESM with no build step. Import a module by its path, for example
`@fkm/tourmaline-import/plan/index.js` or `@fkm/tourmaline-import/compare.js`.

## Documentation

* [docs/import.md](docs/import.md): the sync and the legacy import
* [docs/interface.md](docs/interface.md): the contract with the database side
* [docs/source-data.md](docs/source-data.md): the official archives and the
  legacy `assets.json`
* [docs/gaps.md](docs/gaps.md) and [docs/decisions.md](docs/decisions.md): the
  assets still open, and those our decisions affected. Generated, never edited

## License

Copyright Florian Mäder - Permission granted under the [MIT license](LICENSE).
