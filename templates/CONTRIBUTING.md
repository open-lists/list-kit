# Contributing

## Add or correct a project

Open a pull request that adds or edits one file per project in `entries/`. You can add the
project's official icon, taken from its website or repository, as `icons/<slug>.png`: a square PNG
of 128 to 512 px and at most 102400 bytes. For your own project you can also add up to 6 screenshots
in `images/<slug>/`, each listed with a description in `images` of the entry. A longer text about the
project, in English, goes to `descriptions/<slug>.md`.
If people would also look for the project in another catalog category, name it in `alsoIn`.
[AGENTS.md](AGENTS.md) has the file format, the rules the check enforces and the command that
runs the check on your machine. It applies to people and to coding agents alike.

- A pull request holds at most 3 entries and changes only files in `entries/`, `descriptions/`,
  `icons/` and `images/`.
- `README.md` is generated after the merge. Do not edit it.
- If the project is yours, say so in the pull request.

If the list helped you, star the repository. It is not a condition for the merge. For your own
project on GitHub, AGENTS.md has a badge for its README that links to the project's page in the
catalog.

## Report a problem

Open an issue when an address is dead, a project was abandoned or a description is wrong and you
do not want to send the fix yourself. Use an issue for a new section too; `list.json` is changed
by the maintainers.

A tag that is not in
[`data/tags.json`](https://github.com/open-lists/list-kit/blob/main/data/tags.json) can be used as
it is; the catalog names it after its code. A name with other letter case, such as `WebAssembly`, is
added in [open-lists/list-kit](https://github.com/open-lists/list-kit) first.

## Conduct and licence

The [code of conduct](https://github.com/open-lists/.github/blob/main/CODE_OF_CONDUCT.md) of the
organization applies here. Entries and long descriptions are released under [CC0 1.0](LICENSE); by
contributing you agree to that. Icons and images belong to their projects and CC0 does not apply to
them.
