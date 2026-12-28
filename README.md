# Personal File Finder

A single-user Flask app to search Dropbox and OneDrive together. Search by keyword and optionally filter by extension (for example, `mp4`). Results show the provider, path, modified time and size. OneDrive results can link to the provider; Dropbox results show the path.

## Thumbnails and downloads

Look for a thumbnail beside each supported image in **Find a file**. The browser
loads previews as you scroll. If the provider cannot generate a preview, the
file type is shown instead. Previews use provider thumbnails, never originals.

Select **Download** on a file or video result, including while a scan is paused.
Your browser gets the original directly from the provider, not through Render.
The provider and browser control whether a file is saved or opens in a viewer.
Treat the temporary destination like a private link. Don't share it. If a result
expires, reconnect if needed and repeat the search. Some access policies and
file types can prevent download. Nothing is moved, uploaded or deleted.

OneDrive uses the existing read permission. For Dropbox, **Connect Dropbox**
keeps metadata-only search. To also show previews and download files, enable
`files.content.read` alongside `files.metadata.read` in the Dropbox App Console
under **Permissions**, apply, then select **Connect with previews and downloads**
(or **Enable previews and downloads**) and review Dropbox's consent prompt.
Search again after reconnecting. No write permissions are needed.

## Find a video without a filename (alpha)

Use **Find a video by size**, enter an approximate size per file (5 GB for
example), optionally suggest a format, and choose a drive or both. Leave the
format blank if unsure. Suggested MP4 does not rule out AVI. There is no file
count filter. Sizes are decimal GB, not GiB. Modified date is not recording date.

The finder lists metadata recursively in the selected drives, not video content.
It temporarily holds video candidates and OneDrive folder information in the
server process. Only recognized videos within 25% of the size you enter are
listed, closest first, up to 100.
A scan stops at 100,000 entries per provider and marks incomplete coverage.
Large drives may take minutes. Pause after the current page, resume in the same
tab, or use Continue search without JavaScript. A new scan replaces the previous
one. Abandoned scans expire after 15 minutes of inactivity. A restart, connection
change or disconnect also ends the scan. No disk index or background worker is needed.

If one drive asks you to wait, the other can continue. With scripts enabled,
the tab retries a temporary failure up to three times on that page. Without
scripts, use **Continue search** after the delay. Once automatic retries are
exhausted, **Retry Dropbox** or **Retry OneDrive** gives that drive one more
attempt. The server checks the wait even if you click early or start over.

**Pause** keeps your place on both drives. **Cancel** stops just the selected
drive after the current page and removes its partial matches from the scan.
It does not delete files, disconnect your account or alter the other drive.
Incomplete coverage does not mean the missing file is absent.

For exact keyword search, the extension remains a strict filter. Its five-page
limit applies only to that search. The browser sends keywords to Flask
in a CSRF-protected form, not a search URL. Flask passes them to the chosen providers. Old keyword bookmarks return
to the blank form. Provider requests still contain the terms. Don't log
request bodies, OAuth callback URLs, file handles or redirect destinations.

## Setup

Use Python 3.10 or newer (3.14 in CI) with the pinned requirements.

```sh
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

Create your own provider app registrations and supply their public client IDs. No client secret is needed for the PKCE flow. Do not put tokens or secrets in this repository.

### Dropbox

1. In the Dropbox App Console, create a scoped-access app with Full Dropbox access.
2. Enable `files.metadata.read` and apply the change. For optional image previews and downloads, see [Thumbnails and downloads](#thumbnails-and-downloads).
3. Add `http://127.0.0.1:5000/callback/dropbox` as an OAuth 2 redirect URI.
4. Copy the App key and set `DROPBOX_CLIENT_ID` to it.

### OneDrive

1. In Microsoft Entra app registrations, create an app supporting personal Microsoft accounts. This build uses the consumers endpoint.
2. Under Authentication, add a Mobile and desktop applications platform with `http://127.0.0.1:5000/callback/onedrive` as a redirect URI. Allow public-client flows if required.
3. Add delegated Microsoft Graph permissions `Files.Read` and `User.Read`.
4. Copy the Application (client) ID and set `ONEDRIVE_CLIENT_ID` to it.

Set either or both IDs in the shell, then start the app:

```sh
export DROPBOX_CLIENT_ID="your-app-key"
export ONEDRIVE_CLIENT_ID="your-client-id"
.venv/bin/python app.py
```

Open http://127.0.0.1:5000 and use each Connect button. Review the provider's consent screen yourself. Search after connecting. The app asks for read-only access and does not move, delete or upload files.

## Scope and privacy

By default, the app binds to localhost and is intended for one local user, not network deployment. Search terms are sent to connected providers. Dropbox searches filenames; OneDrive uses Microsoft Graph search, which may also match indexed content. Provider indexing and account permissions affect results; OneDrive searches the signed-in user's drive, not every shared drive. Results are capped at five pages per provider; narrow the query if a limit is reported.

Short-lived access tokens remain in process memory only and are lost on restart or expiry. A connection belongs to the browser that made it; connect again in each browser you use. Disconnect removes the local token but does not revoke the provider's OAuth grant; revoke it in the provider's account settings if desired. Reconnect when a session expires. No files or search index are written to disk by this app.

## Project handoff

Read [the project guide](knowledge/README.md) and [agent instructions](AGENTS.md)
before each change. Run `mkdir -p scratch` for local temporary work; it is ignored.

## Tests

```sh
.venv/bin/python -m unittest -v
```

The [offline workflow](.github/workflows/offline.yml) runs on pull requests.
See [test commands](knowledge/tests.md#a07-candidate-checks) for the local hosted
smoke, entry limits, Node suites and temporary PostgreSQL contract. All tests
use synthetic data; no cloud login or hosted database is needed.

The [catalog candidate](catalog/README.md) tests metadata and keyword search
in isolation. The running Flask app does not yet import personal files, analyze
photos or connect to a permanent database.

Microsoft Entra may require adding the 127.0.0.1 redirect URI via the application manifest (publicClient.redirectUris) rather than the portal UI.

### Reviewing the hosted code in PyCharm

A fresh clone normally opens the old local-only `master` branch. Fetch first,
check `git status -sb`, and select the PR branch to test a candidate or
`origin/render-hosting` to review merged hosted changes. Do not push to the
deployment branch. Use the project interpreter directly or, in zsh, run
`source .venv/bin/activate`. The Fish and C shell scripts are for other shells.

## Hosted single-user mode

The default remains local-only. Hosted mode requires an HTTPS origin and HTTP Basic authentication. Drive connections stay with the browser that made them, but the password still opens the app, so use a unique, randomly generated ASCII secret of at least 32 characters and keep it out of the repository.

On Render, run from the repository root so Gunicorn reads `gunicorn.conf.py`.
Use one worker: build with `pip install -r requirements.txt` and start with `gunicorn --workers 1 --threads 4 --bind 0.0.0.0:$PORT app:app`. Set `HOSTED_MODE=1`, `HOSTED_BASE_URL` to the exact HTTPS service origin, and `HOSTED_PASSWORD` to the secret in Render's environment settings. The username is `owner`. The app fails to start if the origin or password is invalid.

Register `<HOSTED_BASE_URL>/callback/dropbox` and `<HOSTED_BASE_URL>/callback/onedrive` with the respective provider apps and set the public client IDs. Hosted provider registration and consent must be verified separately. Tokens and sessions are in memory and disappear on restart or free-instance spin-down; reconnect after that.
