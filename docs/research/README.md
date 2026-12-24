# Research notes

These notes were written on 2026-12-23, before any code, to decide how to build Bam. They are kept
for the sources they cite and the reasoning behind the decisions. They do not document the current
code.

- Start with `SYNTHESIS.md`. The other files are the individual studies it draws on.
- Where a note disagrees with the code or with `docs/api.md`, the code is right. Some plans changed
  while Bam was built. For example, the notes plan an SQLite file and an SSAP client of the server's
  own; the server keeps its state in JSON files and starts the television app with LG's `ares-*`
  tools.
- "The Pi" means the always-on home server Bam runs on; a Raspberry Pi 5 was the target.
- When the notes say that nothing was tested on a television, a phone or a provider, that was true
  when they were written. What has been verified since is listed under "Status and limits" in the
  repository's `README.md`.
