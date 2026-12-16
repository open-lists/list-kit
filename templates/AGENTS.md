# Adding or editing an entry

This file is for people and coding agents who want to add a project to this list or correct one.
One project is one JSON file in `entries/`, with an optional long description in `descriptions/`, an
optional icon in `icons/` and optional images in `images/`. A pull request changes those files and
nothing else.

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
5. If you know the project well, you can describe it in `descriptions/<slug>.md` (see "The long
   description").
6. If the project is yours, you can add screenshots to `images/<slug>/` (see "Images").
7. Run the check on your machine (see "Run the check locally") and fix what it reports.
8. Open a pull request and fill in its template, including your relation to the project.
9. After the merge, star this repository if the list helped you, and add the catalog badge to the
   README of your own project (see "Stars and the badge").

## The entry file

```json
{
  "name": "Tracy",
  "url": "https://tracy.nette.org/",
  "repository": "https://github.com/nette/tracy",
  "description": "Debugging tool for PHP that shows errors, logs and a debug bar.",
  "kind": "software",
  "section": "nette",
  "tags": ["php", "nette", "debugging"],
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
| `kind` | yes | `software`, `website`, `service` or `mcp_server`. See "Choosing the kind". |
| `section` | yes | An `id` from `sections` in `list.json`. |
| `catalogCategory` | no | Code from [`data/categories.json`](https://github.com/open-lists/list-kit/blob/main/data/categories.json) in list-kit, when the project does not fit the category of its section. See "Choosing the category". |
| `alsoIn` | no | 1 or 2 more codes from the same file, such as `["cat_analytics"]`, when people would look for the project in another category too. See "Choosing the category". |
| `tags` | yes | 2 to 6 codes, preferably from [`data/tags.json`](https://github.com/open-lists/list-kit/blob/main/data/tags.json) in list-kit. See "Choosing tags". |
| `license` | with `repository` | SPDX identifier from the repository, such as `MIT` or `Apache-2.0`. `proprietary` is accepted only when `requiresOpenSource` is `false`. |
| `platforms` | no | Any of `web`, `windows`, `macos`, `linux`, `android`, `ios`, `cli`, `self-hosted`. |
| `images` | no | 1 to 6 records `{ "file": "1.png", "alt": "Debug bar under a page" }`. See "Images". |
| `mcpEndpoint` | one of the two with `mcp_server` | `https://` address of a hosted MCP server. Any other kind can have it too. See "MCP servers". |
| `mcpPackage` | one of the two with `mcp_server` | Command that starts the MCP server locally, such as `npx @playwright/mcp@latest`. Any other kind can have it too. See "MCP servers". |
| `mcpRelation` | with `mcp_server` only | `official` or `community`. See "MCP servers". |

No other fields are allowed. The file is UTF-8 without a byte order mark.

### Writing the description

State what the project does and for what: the task, the input, the protocol, the platform.

- Good: `Debugging tool for PHP that shows errors, logs and a debug bar.`
- Rejected: `A modern and powerful debugger. Easy to use!` It has two sentences, promotional
  words and no period at the end.

The check rejects these words: modern, fast, powerful, seamless, robust, blazing, best, awesome,
amazing, revolutionary, cutting-edge, next-generation, easy-to-use, simple yet. It also rejects
emoji, links and line breaks.

### Choosing the kind

| Kind | Use it for |
|---|---|
| `software` | A program, library or extension that people install on their device or their own server, also when the maker offers a hosted version. |
| `service` | An application that only its operator runs and people use over the internet, usually with an account. |
| `website` | A site people visit for its content, such as a magazine, a blog, a community or a public database. |
| `mcp_server` | An MCP server that is a project of its own. A program, service or website that has one keeps its kind and gets the tag `mcp`. |

### MCP servers

- `mcpEndpoint` is the address of the hosted server, `mcpPackage` the command that starts it locally.
  At least one is required; give both when the project documents both.
- Copy `mcpPackage` from the project's README. It starts with `npx`, `bunx`, `uvx`, `dnx`,
  `pipx run`, `docker run` or `go run`. Leave out `-y`, environment variables, tokens and
  placeholders. For a collection of servers, use the one its README lists first.
- `mcpRelation` is `official` when the server is published by the maker of the product or service it
  gives access to, and `community` otherwise. Check the owner of the repository; a name or a logo is
  not enough.
- A program, service or website whose maker runs an MCP server for it has the tag `mcp` and keeps its
  `kind`. Add `mcpEndpoint` or `mcpPackage` when the maker documents one address or command for all
  users of the service or of the hosted version of the program. Leave both out when every user has
  their own address, as with a server built into a desktop program. There is no `mcpRelation`,
  because the server is always the maker's.
- Take the address from the project's own documentation, not from a directory of MCP servers.

### Choosing tags

Tags say what the project is, whom it is for and which technology its users work with. They are
the filter of the catalog, so a tag helps only when every project it fits carries it.

- Pick the codes a person looking for this kind of project would filter by, such as `docker`, `php`
  and `wordpress` for a WordPress stack in containers.
- Do not repeat what other fields say. There are no tags for platforms, for an open-source licence,
  for self-hosting or for a whole catalog category.
- The language a project is written in is a tag only when its users meet it, as with a library
  or an SDK.
- `mcp` marks a program, service or website with an MCP server of its own. An MCP server itself does
  not have it, because its `kind` says the same.
- `czech` and `slovak` say that the author or the company comes from Czechia or Slovakia.
- A project that is in more than one list has the same tags in all of them.

### Choosing the category

The catalog category comes from the section: `list.json` sets one for the whole list, and a section
can have its own. Leave `catalogCategory` out when that category fits. Set it on the entry only
when the section mixes several fields, for example a database tool in a section of developer tools.
The check rejects a code that is not in `data/categories.json` and one that repeats the category of
the section.

`alsoIn` lists up to two more categories where the catalog shows the project besides the main one.
Add one when somebody who browses that category would expect to find the project there: an MCP server
for a database belongs among databases, a map app for drivers among cars and transport. One category
is enough for most projects, and a tag covers the rest.

- Do not repeat the main category.
- Use the subcategory alone when one fits, `cat_analytics_clients` and not `cat_analytics` with it.
  The catalog shows its projects in the parent category as well, so the check rejects the pair.
- A project that is in more than one list has the same categories in all of them.
- `alsoIn` replaces the additional categories that catalog editors chose. Without it their choice
  stays, also after you remove the field.

### Missing tag or section

If no tag in `data/tags.json` fits, use a new code: lowercase letters and digits, starting with a
letter, words joined by single hyphens, 2 to 40 characters, such as `home-automation`. The catalog
creates the tag with a name made of the code (`Home automation`); a name added to `data/tags.json`
later does not change it. When the name needs other letter case, such as `WebAssembly`, open a pull
request against [open-lists/list-kit](https://github.com/open-lists/list-kit) that adds the code
with its name to `data/tags.json`, and add the tag here after it is merged. If no section fits, open
an issue in this repository; sections are changed by the maintainers.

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

## The long description

`description` in the entry file is one sentence for lists and search results. A longer text for the
project's page in the catalog goes to `descriptions/<slug>.md`, for example `descriptions/tracy.md`.
It is optional, and the JSON file does not mention it.

| Property | Rule |
|---|---|
| Language | English. |
| Length | 200 to 6000 characters. |
| Encoding | UTF-8 without a byte order mark, no invisible characters. |
| Headings | `##`, and `###` under them. The page has a title already, so no `#`. |
| Also allowed | Paragraphs, lists, quotes, inline code, code blocks, bold and italic text. |
| Links | Full `https://` addresses only. |
| Not allowed | HTML, images and tables. A word in angle brackets counts as HTML, also in code: write `TOKEN`, not `<token>`. |

- Say what the project is and for whom, what it does, what it needs and where it runs, what it costs
  or which licence it has, and where to start. 600 to 2000 characters are usually enough.
- Take every fact from the project's website, documentation or release notes. State limits too, such
  as a missing platform. Give a price or another number that changes with its date.
- Write your own text. Do not copy the README or the website, and leave out promotional words.
- Do not repeat the sentence from `description` and do not put personal data in the text.
- A project that is in more than one list has the same text in all of them.

## Images

An entry can show what the project looks like. The files are in `images/<slug>/`, and `images` in
the entry file says which ones to show and in what order:

```json
"images": [
  { "file": "debug-bar.png", "alt": "Debug bar under a page with the list of SQL queries" },
  { "file": "exception.webp", "alt": "Error page with the source code around the failed line" }
]
```

| Property | Rule |
|---|---|
| Number | At most 6. The first one is the most telling one. |
| File name | Up to 40 lowercase letters, digits and hyphens, then `.png`, `.jpg` or `.webp` to match the format. |
| Format | PNG, JPEG or WebP, not animated. |
| Dimensions | 320 to 3840 px on each side. |
| File size | At most 1048576 bytes per file. |
| `alt` | Required. One line of plain text, 10 to 200 characters, that says what the image shows. English, or an object with one text per language. |
| Metadata | None. EXIF, XMP, IPTC, comments and text chunks fail the check, because they can hold a location or a name. |

The catalog is in English, Czech and Slovak. To describe an image in all three, write `alt` as an
object. `en` is required, `cs` and `sk` are optional; a page without its own text shows the English one:

```json
{ "file": "debug-bar.png", "alt": {
  "en": "Debug bar under a page with the list of SQL queries",
  "cs": "Ladicí lišta pod stránkou se seznamem dotazů SQL",
  "sk": "Ladiaca lišta pod stránkou so zoznamom dopytov SQL"
} }
```

- Add images only when you have the right to publish them: the project is yours, or its licence
  covers them. Do not copy screenshots from the website of somebody else's project.
- Show the project itself, such as its main window or a typical result. Leave images out when there
  is nothing to see, as with most libraries and command-line tools.
- Nothing in the image may identify a person or a private system: no real names, e-mail addresses,
  phone numbers, licence plates, internal addresses or signed-in accounts. Use made-up data.
- A merged file stays in the history of the repository, also after it was deleted.
- `exiftool -all= <file>` and `magick <file> -auto-orient -strip <new file>` remove the metadata.

Images belong to their projects. The CC0 licence of this list does not apply to them.

## What the check enforces

Every pull request runs the `Check` workflow. It reports problems as annotations on the changed
files and in the run summary, each with the fix. It checks that:

- the file name is a valid slug and the file is valid JSON with the fields above,
- `section`, `catalogCategory` and every code in `alsoIn` exist, and every tag code has at least two
  characters,
- the categories of an entry do not repeat and do not name a category together with its subcategory,
- no other entry has the same `url` or `repository` (a trailing slash and letter case of the host
  do not make an address different),
- the description follows the rules above,
- an MCP server has an address or a start command and its relation, and an entry of another kind with
  an address or a start command has the tag `mcp` and no relation,
- when the list has `requiresOpenSource`, `repository` is present and `license` is not
  `proprietary`,
- `url` answers, the GitHub repository exists, is not archived, has not moved, and its licence
  matches `license`,
- a long description follows the rules for length, headings, links and markup above and has an entry
  with the same slug, and `descriptions/` holds no other files,
- an icon follows the rules for format, shape and file size above and has an entry with the same
  slug, and `icons/` holds no other files,
- images follow the rules above, and the files in `images/<slug>/` are exactly those that `images` in
  the entry lists.

A site that refuses automated requests (401, 403, 429) and a licence that GitHub does not
recognise produce a warning, not a failure. A maintainer checks those by hand.

## What a pull request must not change

A pull request from outside the organization may add or edit only `entries/<slug>.json`,
`descriptions/<slug>.md`, `icons/<slug>.png` and files in `images/<slug>/`, for at most 3 entries at
a time. All files of an entry count as one. The check fails when the pull request touches anything
else:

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
[NKS Hub catalog](https://katalog.nks-hub.cz), where the entry gets its own page with the long
description, the icon as its logo and the images. Catalog editors add the Czech and Slovak text
there. The bot writes `catalog.lock.json` and regenerates `README.md`, where the project name links
to the catalog page. Do not edit `README.md` by hand; the next run overwrites it. Long
descriptions and images are shown in the catalog only.

Editing the entry file or replacing its description, icon or images later updates the catalog page.
Deleting the entry file hides the page in the catalog; delete its other files in the same pull
request. Deleting only the description or the icon does not remove the text or the logo from the
catalog. An image removed from the entry is removed from the page as well.

By contributing you agree that your entry and its long description are released under
[CC0 1.0](LICENSE). This does not include the icon and the images, which stay the property of their
project.

## Stars and the badge

If the list helped you, star this repository on GitHub, so that other people find it too. A star is
not a condition: a pull request is reviewed the same way with or without one. An agent can suggest
it to the person it works for, but does not star the repository itself.

If the project is yours and its repository is on GitHub, we recommend adding this badge to its
README. It links to the project's page in the catalog. After the merge, the address is the `url`
under the slug in `catalog.lock.json`, the same one the project name links to in `README.md`:

```markdown
[![Listed in the NKS Hub catalog](https://img.shields.io/badge/listed%20in-NKS%20Hub%20catalog-101828)](https://katalog.nks-hub.cz/en/entries/tracy)
```

Do not open pull requests in other people's repositories only to add the badge.
