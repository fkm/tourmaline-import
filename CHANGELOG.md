# Changelog

## [2.0.0](https://github.com/fkm/tourmaline-import/compare/v1.0.0...v2.0.0) (2026-12-21)

### ⚠ BREAKING CHANGES

* snapshots carry `belongsTo` as a list of archive keys,
`[]` for none, instead of one key or null. REPORT_VERSION is 6 and
LEGACY_REPORT_VERSION 4.

### Features

* let a material belong to several assets ([#3](https://github.com/fkm/tourmaline-import/issues/3)) ([1e7d7da](https://github.com/fkm/tourmaline-import/commit/1e7d7da7dcda371279b60007576a8bd0cda8ab43)), closes [fkm/jasper-pilot#502](https://github.com/fkm/jasper-pilot/issues/502)

## 1.0.0 (2026-12-20)

### Features

* plan, compare and report the sync with the official archives and the legacy import ([7522c9c](https://github.com/fkm/tourmaline-import/commit/7522c9cc913e343608668c9910e36322f78cdb4d))
