# Onshape's page

The toolkit is not built yet. Until it is, the knowledge it will rely on is in the [Onshape internals research notes](https://claude.ai/artifact/WB4Z7H65bjNMWpNAn5Ddka). Read them with a Claude Docs connector before writing any toolkit code. When the toolkit lands, this page keeps only what it relies on and the traps; the research notes keep the rest.

## Traps to know before touching Onshape at all

- **Messages that wedge an element.** Message `859`, and `544` sent after a `551` with `measureDuringDragCall: null`, were never answered. Every later call to that element then queued for about two minutes, and a reload did not help. Never send them, and put a timeout on every call.
- **Dropped edits look like success.** An edit for an unregistered element, or with no open session, answers cleanly and changes nothing. Read the state back.
- **Signed out, a document still loads.** The whole app starts, then the address changes to `/signin` about a second later. "A document is open" means the address starts with `/documents/` and the document controller exists.
- **Module numbers and export names change every build.** Find code by its text, never by number or export name.
- **Client-only changes do not last.** Colours reset on the next model update, and fades reset across tab switches.
