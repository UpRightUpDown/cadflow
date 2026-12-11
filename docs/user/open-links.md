# Open Onshape links in cadflow

A link to an Onshape page opens in your usual browser. To carry on in cadflow, send the page over with the **Open in cadflow** bookmarklet: a bookmark that sends the page you are on to a new cadflow tab. It works whether cadflow is running or not.

cadflow never makes itself your default browser, so every other link still opens where it did.

## Add the bookmarklet

1. In cadflow, choose **Copy the Open in cadflow bookmarklet** in the palette.
2. In your other browser, add a bookmark to the bookmarks bar, and paste what you copied as its address (URL). Name it "Open in cadflow".

## Use it

On an Onshape page in that browser, click **Open in cadflow**. The first time, the browser asks whether to open cadflow; allow it, and tick the box to always allow it if your browser offers one.

The bookmarklet sends only Onshape pages. On any other site, cadflow says so and opens nothing.

The link type behind it, `cadflow://open?url=<address>`, comes with installed cadflow. A link of your own, such as one in a script or a note, can use it too; percent-encode the address, or everything after its first `&` is lost.

## Stop

Delete the bookmark. On Windows, uninstalling cadflow also removes its link type. On Linux, cadflow keeps the link type in `~/.local/share/applications/cadflow-links.desktop`; delete that file to remove it.
