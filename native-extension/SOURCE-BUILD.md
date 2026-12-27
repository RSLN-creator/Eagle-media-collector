# Reproduce the unsigned Firefox/Zen package

The source bundle is a curated snapshot of the precise extension build inputs, not repository history. It contains the original canonical MIT userscript, MIT license, native extension components, manifest, styles, scripts, options, private settings pages, and the inert frame shell. No credentials, user content, library data, binaries, or generated dist directory are included.

Build tested on Windows 11 with Node.js 24.24.0 and Python 3.14.4; no npm package installation or third-party runtime/build dependency needed. These scripts only use Node's fs/path and Python's standard library. A compatible current Node 24 and Python 3 environment on Linux/macOS should work as well; reviewer may use their normal current supported Node/Python.

From the extracted source root:

1. `node native-extension/build.cjs` generates the Firefox standard extension files at `native-extension/dist/`.
2. `python3 native-extension/package.py Eagle-X-Collector-4.0.17-Zen.zip` creates the deterministic unsigned ZIP containing those files.
3. Optional: `web-ext lint --source-dir native-extension/dist` (official Mozilla web-ext 10.10.0; local lint only).
4. The same standard extension is built for Edge with `--edge`. There is only one package per browser; broader direct-capture permission is always optional.

The build does not contact X, Eagle or Mozilla and does not sign or install anything. The ZIP uses fixed timestamps, file modes, sorted entries and uncompressed members. It can be byte-compared to the submitted standard ZIP.

For reviewers: the extension requires the user's local Eagle desktop app and optional X account needed to view a chosen post. Use a disposable/test library, a public post view if available, and your own test account if X requires login; no production credentials are supplied. Click the extension save icon, choose a folder/tags in the private extension page if category selection is enabled, and check actual receipt. The camera/context menu uses native browser pixels. The extension will not work in private browsing. This is an unsigned self-distribution candidate; actual AMO review is not represented as passed.

Firefox/Zen 153+ (native runtime.getDocumentId) is required for authenticated modal frame/document binding; Edge keeps its separate current MV3 build.
