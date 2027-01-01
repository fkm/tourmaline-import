# Changelog

## [2.0.2](https://github.com/fkm/tourmaline-import/compare/v2.0.1...v2.0.2) (2027-01-01)

### Bug Fixes

* keep diffuse maps and pictures apart from other textures ([#12](https://github.com/fkm/tourmaline-import/issues/12)) ([81d99a4](https://github.com/fkm/tourmaline-import/commit/81d99a4e88a0d774625c07716c4f6e8ebefd2209))

## [2.0.1](https://github.com/fkm/tourmaline-import/compare/v2.0.0...v2.0.1) (2026-12-22)

### Bug Fixes

* keep the legacy import inside the download ([#8](https://github.com/fkm/tourmaline-import/issues/8)) ([9cd80d2](https://github.com/fkm/tourmaline-import/commit/9cd80d2583cbfd69a81b5577442a479027e78109)), closes [fkm/jasper-pilot#538](https://github.com/fkm/jasper-pilot/issues/538) [fkm/jasper-pilot#546](https://github.com/fkm/jasper-pilot/issues/546)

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
