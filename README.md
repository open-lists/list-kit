# list-kit

[![Test](https://github.com/open-lists/list-kit/actions/workflows/test.yml/badge.svg)](https://github.com/open-lists/list-kit/actions/workflows/test.yml)
![Node.js 22+](https://img.shields.io/badge/node-%3E%3D22-brightgreen)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Scripts and GitHub Actions workflows shared by the `awesome-*` lists of the
[open-lists](https://github.com/open-lists) organization: they check entry files, publish them to
the [NKS Hub catalog](https://katalog.nks-hub.cz) and generate each list's README.

## How a list works

1. A contributor opens a pull request that adds or edits `entries/<slug>.json`, one file per
   project, and optionally a long description `descriptions/<slug>.md`, the project's icon
   `icons/<slug>.png` and images in `images/<slug>/`.
2. The `Check` workflow validates the changed files and reports problems as annotations with the fix.
3. A maintainer merges the pull request.
4. The `Publish` workflow sends every entry of the list to the catalog. The catalog creates, updates
   or hides its records and answers with the address of each entry's page.
5. The workflow writes those addresses to `catalog.lock.json`, regenerates `README.md` and commits
   both as `github-actions[bot]`.

The request always carries the whole list with a SHA-256 fingerprint per entry, so a repeated or
missed run does no harm: the catalog compares fingerprints and changes only what differs. An entry
that the catalog rejected is left out of the README until a later run succeeds.

An entry with a long description carries its text as `body`, and the text is part of the fingerprint.
When the file is deleted, the catalog keeps the last text. An entry with an icon also carries the
SHA-256 of the file, and an entry with images a list of
`{ file, sha256, alt }` in the order of the entry file. The request does not contain the files: the
catalog downloads them from `raw.githubusercontent.com` at the published commit and compares the
hashes. `alt` travels as it is written in the entry: an English text, or an object with `en` and
optionally `cs` and `sk`. The catalog shows the text in the language of the page, otherwise the
English one. Neither field is part of the fingerprint, so the catalog compares them on their own. When it
cannot use an icon or an image, it publishes the entry anyway, and the run shows a warning at the
icon or the entry file. A missing icon never removes a logo from the catalog, while an image that is
no longer listed disappears from the page. The images of an entry are replaced together: when one of
them cannot be used, the page keeps the previous ones. The catalog spends a limited time on downloads
in one run; files it did not get to are reported as `deferred_to_next_run` and need another Publish
run.

Once a week the `Maintain` workflow requests every address and repository, refreshes `stats.json`
and keeps one issue listing dead addresses and archived repositories. It never edits an entry.

## Requirements

- Node.js 22 or newer. The scripts use only built-in modules, so there is nothing to install.
- Git, for `bin/payload.mjs` and `bin/publish.mjs` when `--commit` is not given.

## Create a new list

```sh
git clone https://github.com/open-lists/list-kit
node list-kit/bin/new-list.mjs awesome-sample \
  --title "Awesome Sample" \
  --tagline "One sentence that says what the list collects." \
  --category cat_development \
  --open-source
```

`--category` is the default category code in the catalog, one of
[`data/categories.json`](data/categories.json). `--open-source` sets
`requiresOpenSource`: every entry then needs a public repository and a licence other than
`proprietary`. The script copies `templates/` into the new directory and writes `list.json` with
one section, `general`. Edit the sections, add entries and push the directory as
`open-lists/awesome-sample`.

Three things outside the repository decide whether the first publish works:

- the catalog must know the numeric id of the organization that owns the list,
- the repository name must start with `awesome-`; the catalog refuses any other repository,
- `github-actions[bot]` must be able to push to `main`. GitHub does not let the Actions app
  bypass a ruleset, so a ruleset on `main` can block deletion and force pushes but must not
  require pull requests or status checks.

## Run the tools locally

Every script takes the list directory as its first argument and defaults to the current one.

```sh
node bin/validate.mjs ../awesome-sample             # all entries, no network
node bin/validate.mjs ../awesome-sample --network   # also addresses and the GitHub API
node bin/payload.mjs ../awesome-sample --repository open-lists/awesome-sample
node bin/readme.mjs ../awesome-sample
node bin/maintain.mjs ../awesome-sample --report findings.md
```

`validate.mjs` exits with 0 when it finds no errors, 1 when it finds some and 2 when it could not
run. With `--network`, an address counts as dead on 404, 410, a DNS or TLS failure, or a 5xx or
timeout that repeats after one retry. A 401, 403 or 429 and a licence that GitHub does not
recognise are warnings for the maintainer and do not fail the check. With `--changed <file>` it
checks only the listed paths, and `--outside-contributor` adds the limits for pull requests from
outside the organization: at most 3 entries, where all files of an entry count as one, and no file
other than `entries/*.json`, `descriptions/*.md`, `icons/*.png` and `images/*/*`. Inside GitHub
Actions the problems are printed as `::error` annotations and appended to the run summary.

`publish.mjs` runs the whole publish step: validation, request, lock and README. To try it against
a test catalog, pass a token yourself:

```sh
CATALOG_URL=https://catalog.example.test CATALOG_TOKEN=<token> \
  node bin/publish.mjs ../awesome-sample --repository open-lists/awesome-sample
```

| Variable | Used by | Meaning |
|---|---|---|
| `CATALOG_URL` | `publish.mjs` | Catalog address and OIDC audience. Default `https://katalog.nks-hub.cz`. |
| `CATALOG_TOKEN` | `publish.mjs` | Bearer token for a local trial. Ignored when the OIDC variables are set. |
| `ACTIONS_ID_TOKEN_REQUEST_URL`, `ACTIONS_ID_TOKEN_REQUEST_TOKEN` | `publish.mjs` | Set by GitHub Actions for jobs with `id-token: write`. |
| `GITHUB_REPOSITORY` | `payload.mjs`, `publish.mjs` | Repository name when `--repository` is not given. |
| `GITHUB_TOKEN` | `validate.mjs --network`, `maintain.mjs` | Raises the GitHub API rate limit. |

## Files of a list

| File | Written by | Content |
|---|---|---|
| `list.json` | maintainers | Title, tagline, scope, sections, `requiresOpenSource`, catalog category. Schema: [`schema/list.schema.json`](schema/list.schema.json). |
| `entries/<slug>.json` | contributors | One project. Schema: [`schema/entry.schema.json`](schema/entry.schema.json); the rules are explained in [`templates/AGENTS.md`](templates/AGENTS.md). |
| `descriptions/<slug>.md` | contributors | Long description in Markdown, optional. See the rules below. |
| `icons/<slug>.png` | contributors | Official icon of the project, optional. See the rules below. |
| `images/<slug>/` | contributors | Up to 6 screenshots listed in `images` of the entry, optional. See the rules below. |
| `catalog.lock.json` | bot | `slug` to `{ id, url }` of the entry's page in the catalog. |
| `stats.json` | bot | `slug` to `{ stars, archived }` for GitHub repositories. |
| `README.md` | bot | Generated from the four files above. Only entries present in the lock are listed. |
| `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `LICENSE`, `.github/` | maintainers | Copied from [`templates/`](templates). |

A long description is English Markdown of 200 to 6000 characters with headings `##` and `###`. The
check refuses HTML, images, tables, links other than `https://`, invisible characters and a file
without an entry of the same slug. The catalog refuses HTML on its own and shows only the elements
that `templates/AGENTS.md` allows. The generated README does not contain the text.

An icon is a still PNG, square, 128 to 512 px on each side and at most 102400 bytes. The check reads
the file header and walks its chunks up to `IEND`; it does not decode the image. It also fails on an
icon without an entry of the same slug and on any other file in `icons/`.

An image is a still PNG, JPEG or WebP with sides of 320 to 3840 px and at most 1048576 bytes, and its
extension matches its content. The check walks the chunks or segments of the file to the end without
decoding it. It fails on hidden metadata: EXIF, XMP, IPTC, comments and text chunks. Colour profiles
are allowed. The files in `images/<slug>/` and the records in `images` of the entry must match both
ways. The generated README does not contain the images.

Icons and images belong to their projects and are not covered by the CC0 licence of the lists.

An entry is published in the catalog category of its section. `list.json` sets the default for the
list, a section can override it, and `catalogCategory` in an entry overrides both. The codes are in
[`data/categories.json`](data/categories.json) with their English names. The file mirrors the
category tree of the catalog: a new category is created there first and added here afterwards,
because the catalog rejects an entry with a code it does not know.

`alsoIn` in an entry names one or two more categories, for example `cat_development_databases` for an
MCP server that works with a database. The check refuses the main category there and a category
together with its subcategory, because the catalog shows the projects of a subcategory in its parent
too. The code of a subcategory starts with the code of its parent. The payload carries `alsoIn` next
to `category`. An entry without the field keeps the additional categories the catalog editors gave it.

A tag is a code such as `home-automation`: 2 to 40 lowercase letters and digits that start with a
letter, words joined by single hyphens. [`data/tags.json`](data/tags.json) holds the English names
of known tags. An entry can use a code that is not there: the payload names the tag after its code
(`home-automation` becomes `Home automation`) and the catalog creates the tag under that name. The
catalog creates a tag once and ignores names that arrive later, so a tag that needs a better name,
such as `WebAssembly`, goes into `data/tags.json` first: open a pull request that inserts
`"code": "English name"` in alphabetical order. A new tag should fit at least two projects. There
are no tags for platforms, licences, hosting or whole categories, because those are separate fields
and filters in the catalog; a test compares the tag names with the category names.

An MCP server has `"kind": "mcp_server"` and says how to connect to it: `mcpEndpoint` is the address
of a hosted server, `mcpPackage` the command that starts it locally, and an entry can have both.
`mcpRelation` says whether the maker of the product publishes the server. The catalog has no other
way to learn it and refuses an MCP server without these fields.

A service, program or website whose maker runs an MCP server for it keeps its kind. It has the tag
`mcp` and can have `mcpEndpoint` or `mcpPackage`, without `mcpRelation`. The catalog then shows the
connection on the project's page and finds the project by its MCP filter.

## Files of this repository

| Path | Purpose |
|---|---|
| `data/` | Names of known tags and the catalog categories, each as code and English name. |
| `bin/validate.mjs` | Checks a list or the files of a pull request. |
| `bin/payload.mjs` | Prints the request body for the catalog. |
| `bin/publish.mjs` | Validates, calls the catalog, writes the lock and the README. |
| `bin/readme.mjs` | Regenerates `README.md`. |
| `bin/maintain.mjs` | Collects `stats.json` and the findings for the maintenance issue. |
| `bin/new-list.mjs` | Creates the skeleton of a list. |
| `bin/commit-as-bot.sh` | Commits and pushes the bot's files in the workflows. |
| `lib/` | The code behind the scripts. `lib/schema.mjs` implements the JSON Schema keywords the two schemas use. |
| `.github/workflows/check.yml`, `publish.yml`, `maintain.yml` | Reusable workflows that the lists call. |
| `templates/` | Files every list starts with, including the three calling workflows. |

## Workflow security

- `check.yml` runs on `pull_request`, never on `pull_request_target`, with `contents: read`. The
  pull request is checked out as data; the scripts come from a separate clone of this repository
  outside the workspace.
- The check reads only regular files. A symbolic link in `entries/`, `descriptions/`, `icons/` or
  `images/` is an error and is not followed. At most 24000 bytes of a description, 102400 bytes of an
  icon and 1048576 bytes of an image are read,
  and changed paths are passed on NUL-separated, so a line break in a file name cannot hide a path.
- `publish.yml` runs only for `refs/heads/main` and one run at a time per repository. It asks
  GitHub for an OIDC token whose audience is the catalog address. The catalog accepts the token
  only when the `repository_owner_id` claim is the organization and `job_workflow_ref` starts with
  `open-lists/list-kit/.github/workflows/publish.yml@refs/heads/main`, so a fork or a workflow
  written elsewhere cannot write to the catalog. It also accepts only the `push` and
  `workflow_dispatch` events of an `awesome-*` repository. No secret is stored anywhere.
- The catalog remembers the highest run id it accepted for each repository and answers 409 to an
  older run. Start the Publish workflow again instead of re-running an old run.
- The bot's commit touches `catalog.lock.json`, `README.md` and `stats.json` only. A push made with
  `GITHUB_TOKEN` does not start another run, and the calling workflow also filters on
  `entries/**`, `descriptions/**`, `icons/**`, `images/**` and `list.json`.
- `actions/checkout` is the only third-party action and is pinned to a commit SHA.

A pull request can edit the calling workflow of its own list, and GitHub then runs the edited
version. To make the check binding, require the `check.yml` workflow of this repository in an
organization ruleset.

## Testing

```sh
node --test
```

The tests cover every validation rule with a passing and a failing case, damaged and oversized
icons and images, the fingerprint of the request body, a README snapshot, and `publish.mjs` against a
local HTTP server that plays the catalog and the OIDC provider.

## Contributing

1. Fork the repository.
2. Create a branch.
3. Make the change and add a test for it; `node --test` must pass.
4. Commit with a Conventional Commits message, such as `feat: add tag for home automation`.
5. Open a pull request.

## License

The code is released under the [MIT License](LICENSE). The data of the lists is released under
CC0 1.0; its text is in [`templates/LICENSE`](templates/LICENSE). The icons and images in the lists
belong to their projects and neither licence applies to them.
