# Glossary

cadflow uses one word for one thing, in its screens, its api and its docs. Use these words and no synonyms.

| Word | Meaning |
|---|---|
| Package | What a person installs: a folder with a manifest, built code and data |
| Page code | The part of a package that runs in a tab |
| Host code | The part of a package that runs in its host |
| Host | The separate process where a package does work outside the page |
| Command | A named action that can be run, bound to a key, wrapped and run from outside |
| Binding | A key or sequence of keys tied to a command in a place |
| Place | Where the person is: the app, an Onshape page, a Part Studio, an Assembly, a Drawing, or a named site |
| Event | Something that happened (after) or is about to happen (before), which packages handle |
| Chain | The handlers for one before-event, run in a fixed order |
| Step | The changes to the model one `partStudio.change` or `assembly.change` makes, which one undo takes back |
| Onshape command | One of Onshape's own toolbar and tool-search commands, which `cadflow.onshape` runs. It is not a cadflow command |
| Function | A named call a package offers other packages, declared in its manifest |
| Setting | A named value the person can change |
| Panel | A package's own place on screen, beside the document or over a corner of the 3D view, declared in its manifest |
| Toolkit | The functions a package uses to read the model, control the view, change the model and use the screen |
| Outside control | The command line, socket and MCP server through which other programs drive cadflow |
| Paired program | An outside program the person approved, with its own token and access level |
| Approval | A change a paired program asked for, waiting for the person to allow or refuse it |
| Developer | Someone who builds packages, often through an AI agent |
| Scenario | A script that drives the real app through outside control, used as a test |
| Shell | cadflow's own screen around the tabs |
| Bars | The tab strip and address bar at the top of the shell |
| Tab | One page open in the window. In an Onshape document, also one Part Studio, Assembly, Drawing or Variable Studio, as Onshape's tab bar shows it; the toolkit names its id `elementId` |
| User folder | The one folder that holds everything the person chose |
| Profile | Chromium's own data for the app, such as cookies and caches. It is not part of the user folder |
| Shapes | Temporary geometry a package adds to the 3D view with `view.addShapes`: never part of the model, and gone when the package stops or another tab shows |
| Self-test | The check, on each document open, that Onshape's page is as the toolkit expects |
| Release | A package as people get it: a zip of its built folder and the `cadflow-package.json` naming the archive's SHA-512, attached to a GitHub release |
| Review | What the person sees before a package is installed: its name, developer, what it adds and what it asks for |
| Dev mode | A package run from the developer's working folder, loaded in place and read again each time it is built |
| Package log | What one package handled and called, how long each took, and what failed, kept in memory for outside control |
