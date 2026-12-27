/* MV3 service worker: all listeners register synchronously on startup. */
"use strict";
importScripts("edge-platform.js","policy.js","migration.js","archive-lock.js","snapshot-journal.js","edge-session.js","edge-capture.js","background.js");
