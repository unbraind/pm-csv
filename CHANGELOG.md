# Changelog

## Unreleased

### Other

- Run a test file on each core of a GitHub runner, so the full suite takes less time ([pm-csv-parallel-tests](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-parallel-tests.toon))

## 2027.1.2 - 2027-01-02

### Added

- Say that an import without a key copies the items of an own export ([pm-csv-hint-own-export](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/features/pm-csv-hint-own-export.toon))

### Fixed

- Require pm 2026.11.23, because with older versions a command started through the SDK can wait forever ([pm-csv-minimum-pm](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-minimum-pm.toon))
- An edited export comes back with --key id as copies of all items ([pm-csv-own-items-by-id](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-own-items-by-id.toon))
- An export of a large tracker fails at a read limit of 16 MiB ([pm-csv-large-export](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-large-export.toon))

### Dependencies

- Bump minimatch from 11.0.10 to 11.0.33 ([#403](https://github.com/unbraind/pm-csv/pull/403))

## 2027.1.1 - 2027-01-01

### Fixed

- Make the npm README executable end to end ([pm-csv-geba](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-geba.toon))
- Imports and applied plans record pm-csv although the project has a default author ([pm-csv-project-author](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-project-author.toon))

### Dependencies

- Bump jscpd ([#401](https://github.com/unbraind/pm-csv/pull/401))

## 2026.12.31 - 2026-12-31

### Fixed

- A strict import of a pipe waits for ever ([pm-csv-strict-pipe](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-strict-pipe.toon))
- A CSV that is not UTF-8 loses its letters without a word ([pm-csv-lost-letters](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-lost-letters.toon))

### Removed

- Test or remove the code that no test ran ([pm-csv-hidden-coverage-gaps](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-hidden-coverage-gaps.toon))

## 2026.12.30 - 2026-12-30

### Fixed

- csv import turns statuses of the project's own into open ([pm-csv-own-statuses](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-own-statuses.toon))
- The tests expect that pm refuses to close a canceled item ([pm-csv-close-canceled-item](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-close-canceled-item.toon))
- CSV import starts a process for every row ([pm-csv-native-import](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-native-import.toon))
- Import and export work with the first pm on the PATH instead of the running one ([pm-csv-running-pm](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-running-pm.toon))

## 2026.12.29 - 2026-12-29

### Added

- Export and import why and when an item was closed ([pm-csv-closing](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/features/pm-csv-closing.toon))

### Fixed

- An exported hierarchy cannot be imported into another tracker ([pm-csv-export-hierarchy](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-export-hierarchy.toon))

### Other

- Keep published dependency updates in the generated changelog ([pm-csv-zy74](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-zy74.toon)) (recorded late, declared release v2026.11.24)
- Use the unbrained commit identity ([pm-csv-identity-unbrained](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-identity-unbrained.toon)) (recorded late, declared release v2026.11.20)
- Verify the pm-github 2026.11.15 caller pins and review concerns ([pm-csv-pmgh-pin-1115](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-pmgh-pin-1115.toon)) (recorded late, declared release v2026.11.16)

### Dependencies

- Bump the pm-toolchain group with 2 updates ([#387](https://github.com/unbraind/pm-csv/pull/387))

## 2026.12.28 - 2026-12-28

### Fixed

- The description of an item is lost in a CSV export and import ([pm-csv-description-column](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-description-column.toon))

## 2026.12.27 - 2026-12-27

### Fixed

- Dependabot branches merge on their own only while they are version bumps ([pm-csv-auto-merge-guard](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-auto-merge-guard.toon))

## 2026.12.26 - 2026-12-26

### Fixed

- Repeated keyed imports fail on finished items and store canceled rows as closed ([pm-csv-0rvm](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-0rvm.toon))
- A failed atomic import leaves rows that were imported as closed in place ([pm-csv-rollback-closed-rows](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-rollback-closed-rows.toon))
- Interrupted atomic imports are not found or cannot resume with pm CLI 2026.12.24 and newer ([pm-csv-journal-reader](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-journal-reader.toon))

### Dependencies

- Bump the pm-toolchain group with 2 updates ([#377](https://github.com/unbraind/pm-csv/pull/377))

## 2026.12.25 - 2026-12-25

### Dependencies

- Bump the pm-toolchain group with 2 updates ([#374](https://github.com/unbraind/pm-csv/pull/374))

## 2026.12.24 - 2026-12-24

### Fixed

- Authenticate CI release lookups and continue merged releases from their tag ([pm-csv-ci-token-continuation](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-ci-token-continuation.toon))

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#372](https://github.com/unbraind/pm-csv/pull/372))

## 2026.12.23 - 2026-12-23

### Other

- Reuse the shared entry guard instead of the copied one that jscpd 5.4.4 counts ([pm-csv-1vhs](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-1vhs.toon))

### Dependencies

- Bump the pm-toolchain group with 2 updates ([#369](https://github.com/unbraind/pm-csv/pull/369))
- Bump the dependencies group across 1 directory with 2 updates ([#367](https://github.com/unbraind/pm-csv/pull/367))

## 2026.12.22 - 2026-12-22

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#366](https://github.com/unbraind/pm-csv/pull/366))

## 2026.12.21 - 2026-12-21

### Closed

- Closed: Daily Release workflow is failing ([pm-csv-github-2b408bfa2d7f-359](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-github-2b408bfa2d7f-359.toon))

## 2026.12.20 - 2026-12-20

### Dependencies

- Bump the pm-github-workflows group with 2 updates ([#361](https://github.com/unbraind/pm-csv/pull/361))
- Bump unbraind/pm-ops/.github/workflows/daily-release.yml ([#362](https://github.com/unbraind/pm-csv/pull/362))
- Bump the codeql-action group with 2 updates ([#360](https://github.com/unbraind/pm-csv/pull/360))

## 2026.12.19 - 2026-12-19

### Dependencies

- Bump @babel/eslint-parser ([#356](https://github.com/unbraind/pm-csv/pull/356))

## 2026.12.18 - 2026-12-18

### Closed

- Closed: Preserve published changelog sections through the PM CSV toolchain bump ([pm-csv-github-2b408bfa2d7f-349](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-github-2b408bfa2d7f-349.toon))

## 2026.12.16 - 2026-12-16

### Closed

- Closed: Daily Release workflow is failing ([pm-csv-github-2b408bfa2d7f-345](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-github-2b408bfa2d7f-345.toon))

### Dependencies

- Bump the pm-toolchain group across 1 directory with 3 updates ([#347](https://github.com/unbraind/pm-csv/pull/347))

## 2026.12.15 - 2026-12-15

### Dependencies

- Bump eslint ([#348](https://github.com/unbraind/pm-csv/pull/348))

## 2026.12.14 - 2026-12-14

### Closed

- Closed: Daily Release workflow is failing ([pm-csv-github-2b408bfa2d7f-336](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-github-2b408bfa2d7f-336.toon))

### Dependencies

- Bump the pm-toolchain group across 1 directory with 3 updates ([#343](https://github.com/unbraind/pm-csv/pull/343))
- Bump the dependencies group with 2 updates ([#344](https://github.com/unbraind/pm-csv/pull/344))

## 2026.12.13 - 2026-12-13

No changes.

## 2026.12.12 - 2026-12-12

### Other

- Keep changelog:check in the form release preparation writes ([pm-csv-p9m3](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-p9m3.toon))

### Closed

- Closed: Daily Release workflow is failing ([pm-csv-github-2b408bfa2d7f-330](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-github-2b408bfa2d7f-330.toon))

### Dependencies

- Bump unbraind/pm-ops/.github/workflows/daily-release.yml ([#335](https://github.com/unbraind/pm-csv/pull/335))
- Bump the pm-github-workflows group with 2 updates ([#334](https://github.com/unbraind/pm-csv/pull/334))
- Bump the codeql-action group with 2 updates ([#333](https://github.com/unbraind/pm-csv/pull/333))

## 2026.12.11 - 2026-12-11

### Closed

- Closed: Daily Release workflow is failing ([pm-csv-github-2b408bfa2d7f-325](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-github-2b408bfa2d7f-325.toon))

### Dependencies

- Bump @unbrained/pm-cli ([#328](https://github.com/unbraind/pm-csv/pull/328))

## 2026.12.10 - 2026-12-10

### Other

- Use pm-ops' shared changelog date verifier export ([pm-csv-shared-changelog-date](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-shared-changelog-date.toon))

### Dependencies

- Bump the pm-toolchain group across 1 directory with 2 updates ([#324](https://github.com/unbraind/pm-csv/pull/324))

## 2026.12.8 - 2026-12-08

### Dependencies

- Bump the dependencies group with 2 updates ([#319](https://github.com/unbraind/pm-csv/pull/319))
- Bump the codeql-action group across 1 directory with 2 updates ([#286](https://github.com/unbraind/pm-csv/pull/286))

## 2026.12.7 - 2026-12-07

### Closed

- Closed: Daily Release workflow is failing ([pm-csv-github-2b408bfa2d7f-303](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-github-2b408bfa2d7f-303.toon))

## 2026.12.6 - 2026-12-06

### Dependencies

- Bump minimatch from 11.0.9 to 11.0.10 ([#314](https://github.com/unbraind/pm-csv/pull/314))
- Bump unbraind/pm-ops/.github/workflows/daily-release.yml ([#313](https://github.com/unbraind/pm-csv/pull/313))
- Bump the pm-github-workflows group with 2 updates ([#312](https://github.com/unbraind/pm-csv/pull/312))

## 2026.12.5 - 2026-12-05

### Dependencies

- Bump the pm-toolchain group with 2 updates ([#310](https://github.com/unbraind/pm-csv/pull/310))

## 2026.12.4 - 2026-12-04

### Dependencies

- Bump @unbrained/pm-cli ([#308](https://github.com/unbraind/pm-csv/pull/308))

## 2026.12.3 - 2026-12-03

### Dependencies

- Bump @unbrained/pm-cli from 2026.11.28 to 2026.11.29 in the pm-toolchain group ([#305](https://github.com/unbraind/pm-csv/pull/305))

## 2026.12.1 - 2026-12-02

### Dependencies

- Bump cross-spawn from 7.0.6 to 7.1.2 ([#302](https://github.com/unbraind/pm-csv/pull/302))
- Bump the pm-toolchain group with 3 updates ([#300](https://github.com/unbraind/pm-csv/pull/300))
- Bump the pm-toolchain group across 1 directory with 3 updates ([#298](https://github.com/unbraind/pm-csv/pull/298))
- Bump the dependencies group with 2 updates ([#299](https://github.com/unbraind/pm-csv/pull/299))

## 2026.11.29 - 2026-11-29

### Dependencies

- Bump unbraind/pm-ops/.github/workflows/daily-release.yml from 2026.11.22 to 2026.11.24 ([#296](https://github.com/unbraind/pm-csv/pull/296))

## 2026.11.28 - 2026-11-28

### Dependencies

- Bump @unbrained/pm-cli from 2026.11.23 to 2026.11.24 in the pm-toolchain group ([#294](https://github.com/unbraind/pm-csv/pull/294))

## 2026.11.27 - 2026-11-27

No changes.

## 2026.11.26 - 2026-11-26

### Closed

- Closed: Daily Release workflow is failing ([pm-csv-github-2b408bfa2d7f-226](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-github-2b408bfa2d7f-226.toon))

### Dependencies

- Bump unbraind/pm-ops/.github/workflows/daily-release.yml ([#287](https://github.com/unbraind/pm-csv/pull/287))

## 2026.11.24 - 2026-11-24

No changes.

## 2026.11.22 - 2026-11-22

### Dependencies

- Bump unbraind/pm-ops/.github/workflows/daily-release.yml ([#279](https://github.com/unbraind/pm-csv/pull/279))

## 2026.11.21 - 2026-11-21

No changes.

## 2026.11.20 - 2026-11-20

No changes.

## 2026.11.16 - 2026-11-18

### Other

- Pilot Fleet CI v2 quick PR and exhaustive local tiers ([pm-csv-ci-v2](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-ci-v2.toon))
- Adopt the released reusable Daily Release caller ([pm-csv-release-caller-rollout](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-release-caller-rollout.toon))

### Dependencies

- Bump the dependencies group across 1 directory with 2 updates ([#270](https://github.com/unbraind/pm-csv/pull/270))
- Bump @unbrained/pm-cli ([#271](https://github.com/unbraind/pm-csv/pull/271))
- Bump the pm-toolchain group with 2 updates ([#265](https://github.com/unbraind/pm-csv/pull/265))

## 2026.11.15 - 2026-11-15

### Dependencies

- Bump unbraind/pm-github/.github/workflows/pm-github-sync.yml ([#256](https://github.com/unbraind/pm-csv/pull/256))
- Bump unbraind/pm-github/.github/workflows/pm-github-closeout.yml ([#255](https://github.com/unbraind/pm-csv/pull/255))
- Bump the pm-toolchain group with 2 updates ([#250](https://github.com/unbraind/pm-csv/pull/250))

## 2026.11.13 - 2026-11-13

### Dependencies

- Bump @unbrained/pm-cli ([#247](https://github.com/unbraind/pm-csv/pull/247))
- Bump jscpd ([#244](https://github.com/unbraind/pm-csv/pull/244))
- Bump @unbrained/pm-cli ([#243](https://github.com/unbraind/pm-csv/pull/243))

## 2026.11.11 - 2026-11-11

### Fixed

- Admission omits installed extension type/field registries from validation and revision lookup ([pm-csv-lewj](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-lewj.toon))
- Adopt native SDK persistence fencing for CSV edits and compensation ([pm-csv-sdk-write-fence](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-sdk-write-fence.toon))

### Dependencies

- Bump the pm-toolchain group with 2 updates ([#240](https://github.com/unbraind/pm-csv/pull/240))
- Bump the pm-toolchain group across 1 directory with 3 updates ([#237](https://github.com/unbraind/pm-csv/pull/237))
- Bump the codeql-action group across 1 directory with 2 updates ([#233](https://github.com/unbraind/pm-csv/pull/233))
- Bump unbraind/pm-github/.github/workflows/pm-github-sync.yml ([#235](https://github.com/unbraind/pm-csv/pull/235))
- Bump unbraind/pm-github/.github/workflows/pm-github-closeout.yml ([#234](https://github.com/unbraind/pm-csv/pull/234))
- Bump the pm-toolchain group with 2 updates ([#232](https://github.com/unbraind/pm-csv/pull/232))
- Bump @unbrained/pm-cli ([#230](https://github.com/unbraind/pm-csv/pull/230))
- Bump the pm-toolchain group across 1 directory with 3 updates ([#229](https://github.com/unbraind/pm-csv/pull/229))

## 2026.11.4 - 2026-11-04

### Fixed

- Disambiguate duplicate GitHub \#197 import ownership without losing either PM record ([pm-csv-v5fb](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-v5fb.toon))

### Closed

- Closed: Daily Release workflow is failing ([pm-csv-github-2b408bfa2d7f-208](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-github-2b408bfa2d7f-208.toon))

### Dependencies

- Bump the pm-toolchain group across 1 directory with 3 updates ([#215](https://github.com/unbraind/pm-csv/pull/215))
- Bump the dependencies group with 2 updates ([#223](https://github.com/unbraind/pm-csv/pull/223))

## 2026.11.1 - 2026-11-01

### Dependencies

- Bump unbraind/pm-github/.github/workflows/pm-github-sync.yml ([#219](https://github.com/unbraind/pm-csv/pull/219))
- Bump unbraind/pm-github/.github/workflows/pm-github-closeout.yml ([#220](https://github.com/unbraind/pm-csv/pull/220))

## 2026.10.31 - 2026-10-31

No changes.

## 2026.10.30 - 2026-10-30

### Added

- Admit large CSV imports within declared memory and mutation budgets ([pm-csv-bounded-admission](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/features/pm-csv-bounded-admission.toon))
- Resolve cross-table external references before CSV import ([pm-csv-join-plans](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/features/pm-csv-join-plans.toon))

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#212](https://github.com/unbraind/pm-csv/pull/212))

## 2026.10.28 - 2026-10-28

### Fixed

- Prove packed CSV custom fields survive export and re-import ([pm-csv-packed-custom-fields](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-packed-custom-fields.toon))

### Other

- Use the pm SDK for runtime CSV export fields ([pm-csv-sdk-adoption-1025](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-sdk-adoption-1025.toon))

### Closed

- Closed: Daily Release workflow is failing ([pm-csv-github-2b408bfa2d7f-204](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-github-2b408bfa2d7f-204.toon))

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#209](https://github.com/unbraind/pm-csv/pull/209))
- Bump the pm-toolchain group with 3 updates ([#205](https://github.com/unbraind/pm-csv/pull/205))

## 2026.10.26 - 2026-10-26

### Other

- Point the npm homepage at the package catalog and link the author ([pm-csv-2ms0](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-2ms0.toon))

### Closed

- Closed: Point the npm homepage at the package's website and link the author ([pm-csv-github-2b408bfa2d7f-197](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-github-2b408bfa2d7f-197.toon))
- Closed: Daily Release workflow is failing ([pm-csv-github-2b408bfa2d7f-195](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-github-2b408bfa2d7f-195.toon))

## 2026.10.25 - 2026-10-25

### Added

- Refuse changed tables before reusing saved CSV mappings ([pm-csv-schema-negotiation](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/features/pm-csv-schema-negotiation.toon))

### Other

- Reconcile stale in-progress tracker records (2026-10-23) ([pm-csv-reconcile-1023](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-reconcile-1023.toon))

### Dependencies

- Bump unbraind/pm-github/.github/workflows/pm-github-closeout.yml ([#190](https://github.com/unbraind/pm-csv/pull/190))
- Bump unbraind/pm-github/.github/workflows/pm-github-sync.yml ([#191](https://github.com/unbraind/pm-csv/pull/191))
- Bump the codeql-action group with 2 updates ([#189](https://github.com/unbraind/pm-csv/pull/189))

## 2026.10.24 - 2026-10-24

### Added

- Apply edited spreadsheet exports without overwriting concurrent tracker changes ([pm-csv-bwrv](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/features/pm-csv-bwrv.toon))
- Import CSV values with portable cell lineage and corrected-row retry bundles ([pm-csv-row-lineage](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/features/pm-csv-row-lineage.toon))

### Fixed

- Preserve CSV refusal and full-row evidence on pm-cli 2026.10.20 ([pm-csv-compat-177](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-compat-177.toon))

### Other

- Correct delivery evidence in tracker reconciliation PR 178 ([pm-csv-review-178](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-review-178.toon))

### Dependencies

- Bump jscpd ([#187](https://github.com/unbraind/pm-csv/pull/187))
- Bump the pm-toolchain group across 1 directory with 3 updates ([#177](https://github.com/unbraind/pm-csv/pull/177))

## 2026.10.23 - 2026-10-23

### Changed

- Enable the gated GitHub issue sync ([pm-csv-j60x](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-j60x.toon))
- Adopt pm-github 2026.10.16: default-branch-safe gated sync and daily gated closeout PRs ([pm-csv-5o9h](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-5o9h.toon))

### Fixed

- Development README names TypeScript 5 while the manifest pins TypeScript 7 ([pm-csv-bqyu](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-bqyu.toon))
- The changelog gate stamps an untagged version with the current date, so its verdict flips every midnight with no commit ([pm-csv-bv81](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-bv81.toon))
- Keep toolchain acceptance aligned with built-in merge drivers and shipped history ([pm-csv-9y0w](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-9y0w.toon))
- Make legacy CSV importer accept file input and native flags ([pm-csv-76cu](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-76cu.toon))
- The release job authenticated with a stored npm token that expired, so publishing stopped while every other gate stayed green ([pm-csv-65ev](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-65ev.toon))
- A release run bumped and committed a new version every night while publishing was impossible, because the only externally-failable step runs last ([pm-csv-545f](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-545f.toon))

### Other

- Certify pm-csv with pm CLI and SDK 2026.9.28 ([pm-csv-3044](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-3044.toon))

### Closed

- Closed: Daily Release workflow is failing ([pm-csv-github-2b408bfa2d7f-173](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-github-2b408bfa2d7f-173.toon))
- Closed: Harden the release merge wait against mergeStateStatus deadlock ([pm-csv-7izf](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-7izf.toon))

## 2026.10.22 - 2026-10-22

### Dependencies

- Bump the pm-toolchain group across 1 directory with 3 updates ([#170](https://github.com/unbraind/pm-csv/pull/170))
- Bump eslint ([#171](https://github.com/unbraind/pm-csv/pull/171))

## 2026.10.18 - 2026-10-18

### Dependencies

- Bump the codeql-action group with 2 updates ([#168](https://github.com/unbraind/pm-csv/pull/168))

## 2026.10.17 - 2026-10-17

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#166](https://github.com/unbraind/pm-csv/pull/166))

## 2026.10.16 - 2026-10-16

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#162](https://github.com/unbraind/pm-csv/pull/162))

## 2026.10.15 - 2026-10-15

### Dependencies

- Bump @unbrained/pm-cli ([#160](https://github.com/unbraind/pm-csv/pull/160))

## 2026.10.14 - 2026-10-14

### Dependencies

- Bump the dependencies group across 1 directory with 4 updates ([#157](https://github.com/unbraind/pm-csv/pull/157))
- Bump @unbrained/pm-cli ([#156](https://github.com/unbraind/pm-csv/pull/156))

## 2026.10.12 - 2026-10-12

### Added

- Capture prior field values in the transaction record so a failed update can be truly compensated ([pm-csv-71zg](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/features/pm-csv-71zg.toon))

### Other

- Certify self-syncing toolchain upgrades and validated CSV closure ([pm-csv-hzn7](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-hzn7.toon))

### Dependencies

- Bump the pm-toolchain group across 1 directory with 3 updates ([#152](https://github.com/unbraind/pm-csv/pull/152))

## 2026.10.5 - 2026-10-05

### Other

- Auto-merge green Dependabot updates and group the pm toolchain into one daily PR ([pm-csv-dida](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-dida.toon))

### Dependencies

- Bump the codeql-action group across 1 directory with 2 updates ([#140](https://github.com/unbraind/pm-csv/pull/140))

## 2026.10.4 - 2026-10-04

No changes.

## 2026.9.26 - 2026-09-26

### Fixed

- A publish that npm accepts late is reported as failed and the GitHub Release is skipped on bun mirror lag ([pm-csv-c2a8](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-c2a8.toon))

### Other

- Certify pm CLI 2026.9.23 and adopt the guarded pm-ops merge-driver launcher ([pm-csv-nqi5](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-nqi5.toon))

### Closed

- Closed: Daily Release workflow is failing ([pm-csv-github-2b408bfa2d7f-134](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-github-2b408bfa2d7f-134.toon))

## 2026.9.23 - 2026-09-23

### Dependencies

- Bump jscpd from 5.2.0 to 5.3.0 ([#129](https://github.com/unbraind/pm-csv/pull/129))
- Bump yaml from 2.9.0 to 2.9.1 ([#130](https://github.com/unbraind/pm-csv/pull/130))
- Bump @babel/eslint-parser from 8.0.1 to 8.0.6 ([#131](https://github.com/unbraind/pm-csv/pull/131))
- Bump @types/node from 26.5.1 to 26.6.1 ([#132](https://github.com/unbraind/pm-csv/pull/132))

## 2026.9.18 - 2026-09-18

### Other

- Certify pm CLI 2026.9.17 ([pm-csv-nkab](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-nkab.toon))

## 2026.9.13 - 2026-09-13

### Other

- Certify pm CLI 2026.9.12 and the pm-ops 2026.9.11 auditor ([pm-csv-umrv](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-umrv.toon))

### Dependencies

- Bump jscpd from 5.1.1 to 5.2.0 ([#119](https://github.com/unbraind/pm-csv/pull/119))
- Bump eslint from 10.9.1 to 10.10.0 ([#121](https://github.com/unbraind/pm-csv/pull/121))
- Bump pm-changelog from 2026.9.6 to 2026.9.9 ([#120](https://github.com/unbraind/pm-csv/pull/120))
- Bump @types/node from 26.4.1 to 26.5.1 ([#122](https://github.com/unbraind/pm-csv/pull/122))
- Bump the codeql-action group with 2 updates ([#123](https://github.com/unbraind/pm-csv/pull/123))

## 2026.9.11 - 2026-09-11

### Other

- Certify pm CLI 2026.9.10 and pick up the canonical auditor fixes the lockfile was holding back ([pm-csv-86p1](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-86p1.toon))

## 2026.9.9 - 2026-09-09

No changes.

## 2026.9.8 - 2026-09-08

### Security

- Correct a wrong shebang claim in the attestation launcher, and bring the canonical auditor up to date ([pm-csv-rioq](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-rioq.toon))

### Other

- Harden the attestation consumer suite to match the rest of the converged fleet ([pm-csv-nm3w](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-nm3w.toon))

### Dependencies

- Bump @types/node from 26.4.0 to 26.4.1 ([#104](https://github.com/unbraind/pm-csv/pull/104))

## 2026.9.7 - 2026-09-07

### Fixed

- Test wrapper lets delegated writers outlive buffer-overrun teardown ([pm-csv-yriu](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-yriu.toon))

## 2026.9.6 - 2026-09-06

### Fixed

- Temp-tree cleanup races a spawnSync-killed child and fails with ENOTEMPTY on loaded runners ([pm-csv-yriu](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-yriu.toon))

### Other

- Pin pm-cli 2026.9.5, pm-changelog 2026.9.2, and pm-ops 2026.9.5 ([pm-csv-xq6d](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-xq6d.toon))

### Dependencies

- Bump jscpd from 5.0.16 to 5.1.1 ([#106](https://github.com/unbraind/pm-csv/pull/106))

## 2026.9.4 - 2026-09-04

### Added

- Add direct-execution test for the publish-attestation gate launcher ([pm-csv-osr2](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-osr2.toon))

### Other

- Consume the canonical publish-attestation gate instead of carrying a copy of it ([pm-csv-orot](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-orot.toon))

## 2026.9.1 - 2026-09-01

### Closed

- Closed: Daily Release workflow is failing ([pm-csv-github-2b408bfa2d7f-86](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-github-2b408bfa2d7f-86.toon))
- Closed: Pin pm-changelog 2026.8.30 before the next release ([pm-csv-vc26](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-vc26.toon))

### Dependencies

- Bump @unbrained/pm-cli from 2026.8.26 to 2026.8.27 ([#98](https://github.com/unbraind/pm-csv/pull/98))

## 2026.8.31 - 2026-08-31

### Fixed

- Keep CodeQL action updates synchronized in one pull request ([pm-csv-tbxy](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-tbxy.toon))
- Rebase the changelog date verifier onto the current release workflow ([pm-csv-bnra](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-bnra.toon))

### Dependencies

- Bump @types/node from 26.3.0 to 26.4.0 ([#97](https://github.com/unbraind/pm-csv/pull/97))
- Bump @unbrained/pm-cli from 2026.8.24 to 2026.8.26 ([#90](https://github.com/unbraind/pm-csv/pull/90))
- Bump @types/node from 26.2.0 to 26.3.0 ([#91](https://github.com/unbraind/pm-csv/pull/91))
- Bump eslint from 10.8.1 to 10.9.1 ([#92](https://github.com/unbraind/pm-csv/pull/92))

## 2026.8.29 - 2026-08-29

### Fixed

- The publish-attestation gate misses a publish routed through an unquoted shell variable ([pm-csv-ab5t](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-ab5t.toon))
- A failed provenance publish silently falls back to an unattested one ([pm-csv-nb1m](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-nb1m.toon))

### Closed

- Closed: Fix joinContinuations whitespace, add action.yml to EXECUTABLE_PATHS, and skip value-flag args in isPublishCommand ([pm-csv-v9cs](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-v9cs.toon))

## 2026.8.28 - 2026-08-28

### Added

- Enforce exact all-source 100/100/100 coverage ([pm-csv-oqmm](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/features/pm-csv-oqmm.toon))

### Fixed

- Changelog scripts consume bounded tracker output and erase release history ([pm-csv-zmcb](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-zmcb.toon))
- Adopt the canonical certified complete-list reader ([pm-csv-t4cc](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-t4cc.toon))
- Resume reader comment falsely permits empty map on list-all failure ([pm-csv-u254](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-u254.toon))
- Post-apply close conflict retains applied transaction markers ([pm-csv-zv31](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-zv31.toon))
- loadAppliedByTransaction comment describes unsafe pre-fix marker ordering ([pm-csv-21ik](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-21ik.toon))
- Failed atomic create compensation erases orphan reconciliation markers ([pm-csv-qebc](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-qebc.toon))
- Atomic aggregate failure receipt overstates rollback certainty ([pm-csv-5si5](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-5si5.toon))
- Dry-run upserts misreport existing keys as creates ([pm-csv-njaq](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-njaq.toon))
- Latest published manifest fails pm 2026.8.20 strict health ([pm-csv-0aal](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-0aal.toon))

### Other

- Enable GitHub CodeQL code scanning ([pm-csv-pam9](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-pam9.toon))
- Alert on daily release failure and require merge drivers in CI ([pm-csv-76gz](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-76gz.toon))

### Closed

- Closed: The identity gate deadlocks the one remediation its own failure message prescribes ([pm-csv-om24](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-om24.toon))
- Closed: Full git history retains personal identity and redacted host-path blobs ([pm-csv-uaq1](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-uaq1.toon))

### Dependencies

- Bump pm-ops from 2026.8.10 to 2026.8.17 ([#77](https://github.com/unbraind/pm-csv/pull/77))
- Bump pm-changelog from 2026.8.12 to 2026.8.17 ([#76](https://github.com/unbraind/pm-csv/pull/76))

## 2026.8.16 - 2026-08-16

### Fixed

- A truncated list-all answer is consumed as if it were complete ([pm-csv-mua3](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-mua3.toon))

### Dependencies

- Bump pm-changelog from 2026.8.6 to 2026.8.12 ([#70](https://github.com/unbraind/pm-csv/pull/70))
- Bump @types/node from 26.1.2 to 26.2.0 ([#69](https://github.com/unbraind/pm-csv/pull/69))

## 2026.8.10 - 2026-08-10

### Fixed

- The release merge-wait read branch protection which the workflow token can never read ([pm-csv-7ifl](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-7ifl.toon))

### Other

- Adopt the canonical docstring gate against a pm-ops release that skips installed extension artifacts ([pm-csv-hi55](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-hi55.toon))

### Closed

- Closed: Converge changelog generation and verification on replace mode ([pm-csv-mal7](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-mal7.toon))

## 2026.8.9 - 2026-08-09

### Fixed

- pm shell-outs silently degrade to wrong answers when stdout exceeds the spawnSync buffer ([pm-csv-02hc](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-02hc.toon))

### Other

- Reconcile main to 2026.8.9 so git matches the npm version already published ([pm-csv-usmi](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-usmi.toon))

### Closed

- Closed: Release workflow publishes npm before advancing git main, so a protected-branch push rejection permanently desyncs npm from git ([pm-csv-exz4](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-exz4.toon))
- Closed: The overrun guard asserted a recovery outcome it never checked and reported update failures with no item id ([pm-csv-158c](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-158c.toon))

## 2026.8.7 - 2026-08-07

### Other

- Gate CI on strict tracked pm project health ([pm-csv-c8j4](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-c8j4.toon))

## 2026.8.4 - 2026-08-04

### Fixed

- Route closed-status CSV imports through pm close with provenance reason ([pm-csv-mmi3](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-mmi3.toon))

### Other

- Resolve pm-changelog to the release that derives release dates in UTC ([pm-csv-dzlr](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-dzlr.toon))

## 2026.8.3 - 2026-08-03

### Dependencies

- Bump pm-changelog from 2026.7.25 to 2026.7.29 ([#54](https://github.com/unbraind/pm-csv/pull/54))
- Bump @types/node from 26.1.1 to 26.1.2 ([#55](https://github.com/unbraind/pm-csv/pull/55))

## 2026.7.29 - 2026-07-29

### Added

- Enforce a real coverage gate by running tests against TypeScript sources ([pm-csv-0pmb](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/features/pm-csv-0pmb.toon))

### Other

- Adopt pm-cli 2026.7.29 ([pm-csv-vdnh](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-vdnh.toon))

## 2026.7.28 - 2026-07-28

### Other

- Adopt pm-cli 2026.7.28 ([pm-csv-oenu](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-oenu.toon))

## 2026.7.27 - 2026-07-27

### Removed

- Adopt pm-cli 2026.7.26 typed authoring contracts and remove the any-cast defineExtension shim ([pm-csv-28sk](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-28sk.toon))

### Closed

- Closed: csv validate fails to register on pm-cli 2026.7.27 because it redeclares the host-owned --json global ([pm-csv-0orl](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-0orl.toon))

## 2026.7.26 - 2026-07-26

### Other

- Enable governance duplicate-detection advisory mode and adopt pm-cli 2026.7.25 ([pm-csv-kjqq](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-kjqq.toon))

### Closed

- Closed: Documented install command fails: pm install github.com/unbraind/pm-csv cannot resolve an entry file ([pm-csv-agf5](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-agf5.toon))

### Dependencies

- Bump pm-changelog from 2026.7.24 to 2026.7.25 ([#44](https://github.com/unbraind/pm-csv/pull/44))

## 2026.7.25 - 2026-07-25

### Other

- Adopt --respect-item-release in changelog scripts and close the shipped-but-stale export terminator tracker ([pm-csv-qnax](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-qnax.toon))
- Redact local host paths (/home/<user\>) from tracker item history ([pm-csv-tl5j](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-tl5j.toon))

### Closed

- Closed: pm item reads are capped at Node's 1 MiB spawnSync default, so a mature tracker fails with no diagnosis ([pm-csv-m13h](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-m13h.toon))

## 2026.7.23 - 2026-07-23

### Other

- Adopt pm field-aware merge driver for multi-agent branch-merge safety ([pm-csv-3lxi](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-3lxi.toon))

### Closed

- Closed: Recommend pm merge reconcile (2026.7.22) over raw history-repair in Multi-agent merge safety docs ([pm-csv-9c2s](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-9c2s.toon))

## 2026.7.22 - 2026-07-22

No changes.

## 2026.7.19-1 - 2026-07-19

### Added

- atomic CSV import via commitWorkspaceTransaction (pm-cli 2026.7.19) ([pm-csv-4bvs](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-4bvs.toon))

### Fixed

- atomic import: per-row resume/compensation tag + in-batch dup-key guard + SDK resolve hardening (2026.7.19-1) ([pm-csv-j3pi](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-j3pi.toon))

### Dependencies

- Bump actions/setup-node from 6 to 7 ([#32](https://github.com/unbraind/pm-csv/pull/32))
- Bump pm-changelog from 2026.7.11 to 2026.7.18 ([#33](https://github.com/unbraind/pm-csv/pull/33))
- Bump @unbrained/pm-cli from 2026.7.11 to 2026.7.18 ([#34](https://github.com/unbraind/pm-csv/pull/34))

## 2026.7.19 - 2026-07-19

### Other

- Harden release bun-verify so registry-mirror lag cannot block the GitHub release ([pm-csv-m7i9](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-m7i9.toon))

### Closed

- Closed: Fix --no-header: host rejects bare --no- flag as negation of missing --header ([pm-csv-ik4l](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-ik4l.toon))

## 2026.7.13 - 2026-07-13

### Dependencies

- Bump pm-changelog from 2026.7.10 to 2026.7.11 ([#31](https://github.com/unbraind/pm-csv/pull/31))
- Bump @unbrained/pm-cli from 2026.7.10 to 2026.7.11 ([#30](https://github.com/unbraind/pm-csv/pull/30))

## 2026.7.11 - 2026-07-11

### Added

- Full pm ecosystem production pass for pm-csv ([pm-csv-w1re](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/features/pm-csv-w1re.toon))

### Other

- Adopt current pm SDK and TypeScript 7 toolchain ([pm-csv-axm5](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-axm5.toon))

## 2026.7.10 - 2026-07-10

No changes.

## 2026.7.7 - 2026-07-07

No changes.

## 2026.7.6 - 2026-07-06

### Fixed

- Fix release CI ordering (publish-before-tag) ([pm-csv-v4b5](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-v4b5.toon))

### Other

- Align Node engine with pm CLI runtime ([pm-csv-2thu](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-2thu.toon))
- Regenerate CHANGELOG after pm close item ([pm-csv-137e](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-137e.toon))

## 2026.6.14 - 2026-06-14

No changes.

## 2026.6.13 - 2026-06-13

No changes.

## 2026.6.10-1 - 2026-06-10

No changes.

## 2026.6.10 - 2026-06-09

No changes.

## 2026.6.9 - 2026-06-09

### Added

- Deep RFC-4180 import/export + idempotent upsert (SDK 2026.5.31) ([pm-csv-xim5](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/features/pm-csv-xim5.toon))

## 2026.6.8 - 2026-06-08

### Other

- Full-cycle hardening wave: pm-csv ([pm-csv-9jj1](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-9jj1.toon))

## 2026.6.7 - 2026-06-07

### Added

- Add strict CSV import gate for production data ([pm-csv-z9ad](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/features/pm-csv-z9ad.toon))

### Fixed

- Export --excel/--crlf wrote a lone LF as the final line terminator ([pm-csv-69ln](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-69ln.toon))

### Other

- Harden release readiness checks ([pm-csv-wn9s](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-wn9s.toon))
- Align package dependencies to pm CLI/SDK 2026.6.6 ([pm-csv-eio7](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/chores/pm-csv-eio7.toon))

## 2026.6.5 - 2026-06-05

No changes.

## 2026.6.4 - 2026-06-04

### Other

- Import row-filtering (--status/--type/--priority) and custom-field export discovery (--all-fields) ([pm-csv-dk6h](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-dk6h.toon))

## 2026.6.2-1 - 2026-06-02

### Added

- New command: pm csv validate <file\> ([pm-csv-rq5q](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-rq5q.toon))
- Deepen SDK surface: relational columns, validate, encoding, excel, csv_source schema field ([pm-csv-aoox](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/features/pm-csv-aoox.toon))

### Fixed

- Heavy edge-case tests + functional round-trip + manifest capabilities fix ([pm-csv-f0nz](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-f0nz.toon))
- Fix --key dedup duplication (pm tag case-folding) ([pm-csv-bvz5](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-bvz5.toon))

### Other

- Robust import: BOM, --map col=field, type coercion, malformed-row handling ([pm-csv-hp73](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-hp73.toon))
- Idempotent upsert: --key <col\> dedups via csv-key provenance tag ([pm-csv-u0xp](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-u0xp.toon))
- Export: TSV delimiter, --no-header, --crlf line endings ([pm-csv-bocj](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-bocj.toon))
- Investigate renderers capability (pm list --format csv) ([pm-csv-3d3b](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-3d3b.toon))
- validate exit-code policy ([pm-csv-yhp9](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/decisions/pm-csv-yhp9.toon))
- csv_source persisted as tag, not scalar field ([pm-csv-vp1u](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/decisions/pm-csv-vp1u.toon))
- Which extra pm fields to round-trip ([pm-csv-ry94](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/decisions/pm-csv-ry94.toon))
- Unit tests + functional test with real data ([pm-csv-z5f5](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-z5f5.toon))
- Register csv_source schema field (schema capability) ([pm-csv-w1k3](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-w1k3.toon))
- Export --excel (CRLF + UTF-8 BOM) ([pm-csv-vxz6](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-vxz6.toon))
- Import --encoding (utf-8/utf16le/latin1) ([pm-csv-z3lo](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-z3lo.toon))
- Round-trip parent/assignee/sprint/release/blocked_by columns ([pm-csv-6kyh](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-6kyh.toon))

## 2026.6.2 - 2026-06-02

### Added

- Add native csv-export exporter + --columns selection (importer/exporter pair, full SDK importers capability) ([pm-csv-7qh3](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/features/pm-csv-7qh3.toon))

## 2026.6.1 - 2026-06-01

### Fixed

- Command handlers threw plain Error (no exitCode) → runtime double-invocation ([pm-csv-017m](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-017m.toon))

## 2026.5.31 - 2026-05-31

No changes.

## 2026.5.30 - 2026-05-30

No changes.

## 2026.5.29 - 2026-05-29

### Added

- Hands-on functional test pass 2026-05-29 (real data) ([pm-csv-z5f8](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/features/pm-csv-z5f8.toon))

### Fixed

- csv import --dry-run silently ignored (still writes) ([pm-csv-zw3a](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-zw3a.toon))

### Other

- Production-readiness audit 2026-05-28 ([pm-csv-7jbc](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-7jbc.toon))

### Closed

- Closed: csv export drops body (no --include-body) and uses nonexistent due_date/milestone create flags ([pm-csv-l4vy](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-l4vy.toon))
- Closed: csv import/export return error object instead of throwing (exit 0 on failure) ([pm-csv-e9v4](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/issues/pm-csv-e9v4.toon))

## 2026.5.28 - 2026-05-28

### Added

- Add publish retry + provenance fallback to release workflow ([pm-csv-e9k2](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-e9k2.toon))

## 2026.5.27 - 2026-05-27

### Added

- Add bun-install verification to release workflow ([pm-csv-0wj8](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-0wj8.toon))

## 2026.5.26 - 2026-05-26

### Fixed

- ci: fix release workflow step ordering ([pm-csv-qnmk](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-qnmk.toon))

### Other

- Release readiness hardening for pm-csv ([pm-csv-1pty](https://github.com/unbraind/pm-csv/blob/main/.agents/pm/tasks/pm-csv-1pty.toon))
