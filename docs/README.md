# Run the documentation library

This directory is a standalone npm project. Use Node.js 22 or newer. From
the repository root, run

```sh
cd docs
npm ci
npm start
```

Open [the library](http://127.0.0.1:18943/). The site builds from the files
here and listens on this computer only. It works with the app and database
stopped. To use a different port, run `PORT=18944 npm start`.

## Open on an iPhone with Rex

Keep Rex open on the phone. With the server running on its default port,
run `npm run phone` from a second terminal in this directory. Rex forwards
the port privately and opens the page. If Rex disconnects, reopen it and
repeat that command. The phone's localhost address works while the forward
is connected.

## Edit and build

- `npm run dev` watches the documents and styles. Reload the browser after
  a change. Restart this command after changing the build or server code.
- `npm run build` writes the static library to `dist/`.
- `npm run preview` serves the existing build.
- `npm test` builds and checks the index, guide links and output boundaries.
- Press Ctrl+C in the server terminal to stop it.

The library indexes Markdown headings, titles and filenames. Interactive
HTML guides keep their original paths. Markdown pages get a separate
`.md.html` reader so both formats can share a name. Links into app source
open the optimize branch on GitHub and may require repository access.
The [design guide](design/README.md) and [architecture guide](architecture/README.md)
have separate instructions for regenerating their existing HTML.

See [optional municipal single sign-on](municipal-sso.md) for the discussion and open questions.
