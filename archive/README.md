# Project archive

The release notes, screenshot, integration notes and alternate artwork are preserved here. Open [the HTML release notes](RELEASE_NOTES.html) alongside the frontend directory so the logo loads.

- [Legacy SQL](backend/) supports the old database fixtures, identity rehearsal and curriculum generators. Keep these files available to local tooling. Current migrations live in [backend/migrations](../backend/migrations/).
- [Historical migration](backend/migrations-pending/) retains its original directory name for traceability. Its presence does not indicate an outstanding deployment.
- [Schematic maker](backend/schematic%20maker/) is a standalone Go module.
- [Original frontend](old_app/frontend/) is a separate Git repository. The parent tracks its commit pointer only. The existing local checkout retains its own history. A fresh clone of the parent alone will not populate that directory.
