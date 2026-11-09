# Metadata Maintenance Tools

These Node.js scripts help maintain project work records under `.meta/`. They use only Node.js
built-ins and are installed with the Intent Kit core bundle.

## Open Work Report

Print a report without writing files:

```sh
node .meta/scripts/meta-maintenance/open-work-report.mjs
```

Write or refresh `.meta/OPEN.md`:

```sh
node .meta/scripts/meta-maintenance/open-work-report.mjs --write
```

## Archive a Completed Plan or Epic

Preview archiving one selected completed plan or epic:

```sh
node .meta/scripts/meta-maintenance/archive-meta-record.mjs --file .meta/plans/plan-YYYY-MM-DD-1-example.md
```

After reviewing the destination and link updates, apply that move explicitly:

```sh
node .meta/scripts/meta-maintenance/archive-meta-record.mjs --file .meta/plans/plan-YYYY-MM-DD-1-example.md --apply
```

Only records under `.meta/plans/` or `.meta/epics/` with a terminal `Status:` may be archived.
The destination is that record's `_archive/YYYY-MM/` folder, using the date in its filename.
Local Markdown links to the moved record are rewritten. Other records are not selected or moved.

Both tools accept `--root <project-path>` when invoked outside the project root. The archive tool
is a dry run unless `--apply` is passed.

## Tests

From the Intent Kit repository, run `npm test`. Tests use synthetic records in temporary folders.
