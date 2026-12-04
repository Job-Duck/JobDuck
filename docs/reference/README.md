# Reference

Every name a user or a contributor looks up: commands, tools, settings, profile fields and statuses. The design behind them is in [architecture/](../architecture/README.md).

| Page | Lists |
| --- | --- |
| [CLI.md](CLI.md) | The `jobduck` command and each of its subcommands |
| [MCP_TOOLS.md](MCP_TOOLS.md) | The tools an agent calls on the tool server |
| [SETTINGS.md](SETTINGS.md) | Every key in `permissions.toml`: modules, gates, schedule, feedback |
| [PROFILE_FIELDS.md](PROFILE_FIELDS.md) | Every field of the profile, by group |
| [STATUSES.md](STATUSES.md) | The statuses of an application and the evidence each needs |

## How these pages stay true

**A reference table is generated from the code's one source for it, and CI fails when a page is out of date.**

| Page | Generated from |
| --- | --- |
| CLI | The commands' own definitions |
| MCP tools | The tools' names, descriptions and input schemas |
| Settings | The settings schema and its defaults |
| Profile fields | The profile's field schema |
| Statuses | The status list and its allowed changes |

Planned (issue: Restructure the repo): the generator. Until it lands, these pages are written by hand, and where one disagrees with the code, the page is the design.

- **Example.** A new profile field is added to the schema. The generator rewrites the field's row; no one edits the page.
- **Edge case.** A sentence explains why, not what. It lives on an architecture page, and the reference row links to it.
