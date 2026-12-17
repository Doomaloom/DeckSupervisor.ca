# Swimming design guide

Download [index.html](index.html) and open it directly in a browser. This single file contains the guides, search index, diagrams and table definitions. It can be moved or shared by itself. No build step, account or server is required. The application revision described is `f469fff`.

Start with the **System walkthrough** and **How to read the schema** links. Press **/** to search by feature, route, source path, table or column. Use **Print or save PDF** inside a chapter for an individual copy.

## Database review

[Full ERD as SVG](schema.svg) is a separate vector image for large displays. Its links open table details when kept beside the HTML file. Within the site, select **Database ERD**, then **Fit** for the entire scheduling domain or **Full schema** for every table. Switch domains, drag to pan, zoom with the wheel or buttons and select any table. **Save SVG** exports a diagram for offline viewing.

- Arrows point from the referencing table to the referenced table. A bar indicates at most one child per referenced key. A fork allows multiple children. These markers use unconditional unique indexes on the referencing columns. They do not infer conditional business rules or require a parent to have children.
- PK, FK and UQ mark columns participating in primary keys, foreign keys and unique constraints. A question mark indicates a nullable column. Use the table inspector for composite definitions, deletion behavior, checks, indexes and row-level security status.
- Domain diagrams include direct neighbors. All 155 edges come from foreign keys, including multiple constraints between two tables. The diagrams omit logical references in JSON, application joins and workflow dependencies without declared foreign keys.
- The catalog covers ordinary and partitioned tables in public, app_private and auth. The only auth table is a development stub. Stored functions, policies, views and triggers require separate inspection in the migrations. No application rows are included.

## Maintenance

From the repository root, run `python3 -B docs/design/build.py` with Python-Markdown and Graphviz installed. This regenerates the HTML and full SVG from the Markdown, site template, JavaScript, CSS and schema snapshot.

After schema changes, first run `bash docs/design/catalog.sh` with PostgreSQL client and server tools installed as an unprivileged user. The script creates a private disposable cluster without TCP, applies migrations with the local auth stub, captures metadata, then stops and removes that cluster. Update domain membership in `build.py` if tables change. Check the guide ordering, domain links and revision in `site.js` when refreshing the text.

## Chapter sources

- [01 · Authentication and account recovery](features/01.md)
- [02 · Private workspace and browser storage](features/02.md)
- [03 · Workspaces, dashboards and page help](features/03.md)
- [04 · Redux, bootstrap and request lifecycles](features/04.md)
- [05 · Swimming sessions and instructor assignments](features/05.md)
- [06 · Teams, staff identity and appointments](features/06.md)
- [07 · Shift coverage and cancellation](features/07.md)
- [08 · CSV imports and swimmer identity](features/08.md)
- [09 · Rosters, custom groups and level edits](features/09.md)
- [10 · Instructor requests and full-time planning](features/10.md)
- [11 · Session schematics](features/11.md)
- [12 · Session planning and participant calls](features/12.md)
- [13 · Staff notes and session reports](features/13.md)
- [14 · Instructor classes and lesson plans](features/14.md)
- [15 · Activity library, workouts and curriculum publication](features/15.md)
- [16 · Attendance and result revisions](features/16.md)
- [17 · Report cards and assessment](features/17.md)
- [18 · Print packets and roster updates](features/18.md)
- [19 · Device exports and tablet pairing](features/19.md)
- [20 · HTTP server and service boundaries](features/20.md)
- [21 · Authorization and database policy](features/21.md)
- [22 · Schema builds and release gates](features/22.md)
- [23 · Database architecture review](features/23.md)
- [24 · System architecture walkthrough](features/24.md)
