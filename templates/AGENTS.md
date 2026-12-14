# Adding or editing an entry

This file is for people and coding agents who want to add a project to this list or correct one.
One project is one JSON file in `entries/`, with an optional icon in `icons/`. A pull request
changes those files and nothing else.

## Before you start

- Read `list.json`. `scope` says what belongs in the list, `sections` holds the section ids, and
  `requiresOpenSource` says whether every project needs a public repository.
- Search `entries/` for the project's address and its repository. A project is listed once; if it
  is already there, edit the existing file.
- Open the project's website and repository and take every field from there. Do not fill in a
  licence, an address or a platform from memory.

## Steps

1. Fork the repository and create a branch.
2. Create `entries/<slug>.json`. The slug is the project name in lowercase letters, digits and
   single hyphens, at most 60 characters: `entries/tracy.json`.
3. Fill in the fields described below.
4. If the project has an icon, add it as `icons/<slug>.png` (see "The icon").
5. Run the check on your machine (see "Run the check locally") and fix what it reports.
6. Open a pull request and fill in its template, including your relation to the project.

## The entry file

```json
{
  "name": "Tracy",
  "url": "https://tracy.nette.org/",
  "repository": "https://github.com/nette/tracy",
  "description": "Debugging tool for PHP that shows errors, logs and a debug bar.",
  "kind": "software",
  "section": "nette",
  "tags": ["debugging", "php"],
  "license": "BSD-3-Clause",
  "platforms": ["web"]
}
```

| Field | Required | Rule |
|---|---|---|
| `name` | yes | 2 to 80 characters, written the way the project writes it. |
| `url` | yes | `https://` address of the project's own website. Use the repository address only when the project has no website. |
| `repository` | when `requiresOpenSource` is `true` | Public repository on `github.com`, `gitlab.com` or `codeberg.org`, in the form `https://github.com/owner/name` without a trailing slash or `.git`. |
| `description` | yes | One English sentence, 30 to 200 characters, ending with a period. It says what the project does. |
| `kind` | yes | `software`, `website`, `service` or `mcp_server`. |
| `section` | yes | An `id` from `sections` in `list.json`. |
| `tags` | yes | 1 to 6 codes from [`data/tags.json`](https://github.com/open-lists/list-kit/blob/main/data/tags.json) in list-kit. |
| `license` | with `repository` | SPDX identifier from the repository, such as `MIT` or `Apache-2.0`. `proprietary` is accepted only when `requiresOpenSource` is `false`. |
| `platforms` | no | Any of `web`, `windows`, `macos`, `linux`, `android`, `ios`, `cli`, `self-hosted`. |
| `mcpEndpoint` | no | `https://` address of a hosted MCP server. Only with `"kind": "mcp_server"`. |

No other fields are allowed. The file is UTF-8 without a byte order mark.

### Writing the description

State what the project does and for what: the task, the input, the protocol, the platform.

- Good: `Debugging tool for PHP that shows errors, logs and a debug bar.`
- Rejected: `A modern and powerful debugger. Easy to use!` It has two sentences, promotional
  words and no period at the end.

The check rejects these words: modern, fast, powerful, seamless, robust, blazing, best, awesome,
amazing, revolutionary, cutting-edge, next-generation, easy-to-use, simple yet. It also rejects
emoji, links and line breaks.

### Missing tag or section

If no tag in `data/tags.json` fits, open a pull request against
[open-lists/list-kit](https://github.com/open-lists/list-kit) that adds it, and use an existing
tag here in the meantime. If no section fits, open an issue in this repository; sections are
changed by the maintainers.

## The icon

The icon of `entries/tracy.json` is `icons/tracy.png`: the same slug, with the extension `.png`.
It is optional, and the JSON file does not mention it. The catalog shows it as the logo on the
project's page.

| Property | Rule |
|---|---|
| Format | PNG, not animated. Convert an SVG, ICO, JPEG or WebP file; renaming it is not enough. |
| Shape | Square, 128 to 512 px on each side. |
| File size | At most 102400 bytes. |
| Source | The official icon of the project, from its own website or repository. |

- Export the icon from the largest original or the SVG you find there. Do not enlarge a small one.
- Center a logo that is not square on a transparent square. Do not stretch or crop it.
- Do not draw an icon yourself and do not use a generic symbol. A project without an icon of its
  own gets no file.

Icons belong to their projects. The CC0 licence of this list does not apply to them.

## What the check enforces

Every pull request runs the `Check` workflow. It reports problems as annotations on the changed
files and in the run summary, each with the fix. It checks that:

- the file name is a valid slug and the file is valid JSON with the fields above,
- `section` and every tag exist,
- no other entry has the same `url` or `repository` (a trailing slash and letter case of the host
  do not make an address different),
- the description follows the rules above,
- when the list has `requiresOpenSource`, `repository` is present and `license` is not
  `proprietary`,
- `url` answers, the GitHub repository exists, is not archived, has not moved, and its licence
  matches `license`,
- an icon follows the rules for format, shape and file size above and has an entry with the same
  slug, and `icons/` holds no other files.

A site that refuses automated requests (401, 403, 429) and a licence that GitHub does not
recognise produce a warning, not a failure. A maintainer checks those by hand.

## What a pull request must not change

A pull request from outside the organization may add or edit only `entries/<slug>.json` and
`icons/<slug>.png`, for at most 3 entries at a time. An entry and its icon count as one. The check
fails when the pull request touches anything else:

- `README.md`, `catalog.lock.json` and `stats.json` are written by a bot,
- `list.json`, `.github/`, `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md` and `LICENSE` are changed
  by the maintainers.

## Own projects and bulk submissions

- You may add your own project. Say so in the pull request: author, maintainer, employee or any
  other tie to it. A pull request that presents an own project as an independent recommendation
  is closed.
- Do not open pull requests generated in bulk, and do not split one batch into many pull requests
  to get around the limit of 3 entries.
- An agent adds a project only when the person running it asked for that project. The agent reads
  the project's website and repository first, and the person reviews the result before the pull
  request is opened.

## Run the check locally

The check needs Node.js 22 or newer and a clone of list-kit. It has no dependencies to install.

```sh
git clone https://github.com/open-lists/list-kit ../list-kit
node ../list-kit/bin/validate.mjs .            # every entry, no network
node ../list-kit/bin/validate.mjs . --network  # also requests addresses and the GitHub API
```

To repeat exactly what the pull request check does for an outside contributor:

```sh
git diff --name-only --no-renames main...HEAD > ../changed.txt
node ../list-kit/bin/validate.mjs . --changed ../changed.txt --outside-contributor --network
```

Exit code 0 means the check passed. Set `GITHUB_TOKEN` if the GitHub API reports a rate limit.

## After the merge

A maintainer merges the pull request. The `Publish` workflow then sends the list to the
[NKS Hub catalog](https://katalog.nks-hub.cz), where the entry gets its own page with the icon as
its logo. Catalog editors add the Czech and Slovak text there. The bot writes `catalog.lock.json`
and regenerates `README.md`, where the project name links to the catalog page. Do not edit
`README.md` by hand; the next run overwrites it.

Editing the entry file or replacing the icon later updates the catalog page. Deleting the entry
file hides the page in the catalog; delete its icon in the same pull request. Deleting only the
icon does not remove the logo from the catalog.

By contributing you agree that your entry is released under [CC0 1.0](LICENSE). This does not
include the icon, which stays the property of its project.
