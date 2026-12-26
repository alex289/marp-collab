---
"marp-collab": patch
---

Make editing and presenting survive connection problems: an unedited deck no longer duplicates its content after a reconnect, the editor stays open with its undo history while offline, ending a presentation works while the server is unreachable, project themes stay applied when they fail to reload, and edits to other slides no longer reload the slide on screen. Uploading a new version of an existing file updates its content in open editors, creating a file never overwrites an existing one, and files with Windows line endings can be edited without misplacing text.
