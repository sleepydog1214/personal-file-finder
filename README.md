# Personal File Finder

A local, single-user Flask app to search Dropbox and OneDrive together. Search by keyword and optionally filter by extension (for example, `mp4`). Results show the provider, path, modified time and size. OneDrive results can link to the provider; Dropbox results show the path.

## Setup

Requires Python 3.9 or newer.

```sh
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

Create your own provider app registrations and supply their public client IDs. No client secret is needed for the PKCE flow. Do not put tokens or secrets in this repository.

### Dropbox

1. In the Dropbox App Console, create a scoped-access app with Full Dropbox access.
2. Enable the `files.metadata.read` permission and apply the change.
3. Add `http://127.0.0.1:5000/callback/dropbox` as an OAuth 2 redirect URI.
4. Copy the App key and set `DROPBOX_CLIENT_ID` to it.

### OneDrive

1. In Microsoft Entra app registrations, create an app supporting the account types you use.
2. Under Authentication, add a Mobile and desktop applications platform with `http://127.0.0.1:5000/callback/onedrive` as a redirect URI. Allow public-client flows if required.
3. Add delegated Microsoft Graph permissions `Files.Read` and `User.Read`; organizational accounts may need administrator consent.
4. Copy the Application (client) ID and set `ONEDRIVE_CLIENT_ID` to it.

Set either or both IDs in the shell, then start the app:

```sh
export DROPBOX_CLIENT_ID="your-app-key"
export ONEDRIVE_CLIENT_ID="your-client-id"
.venv/bin/python app.py
```

Open http://127.0.0.1:5000 and use each Connect button. Review the provider's consent screen yourself. Search after connecting. The app asks for read-only access and does not move, delete or upload files.

## Scope and privacy

The app binds to localhost and is intended for one local user, not network deployment. Search terms are sent to connected providers. Dropbox searches filenames; OneDrive uses Microsoft Graph search, which may also match indexed content. Provider indexing and account permissions affect results; OneDrive searches the signed-in user's drive, not every shared drive. Results are capped at five pages per provider; narrow the query if a limit is reported.

Short-lived access tokens remain in process memory only and are lost on restart or expiry. Disconnect removes the local token but does not revoke the provider's OAuth grant; revoke it in the provider's account settings if desired. Reconnect when a session expires. No files or search index are stored by this app.

## Tests

```sh
.venv/bin/python -m unittest -v
```

Tests mock provider responses and OAuth token exchange. Live provider setup and end-to-end authorization must be verified with your own registrations and consent.


Microsoft Entra may require adding the 127.0.0.1 redirect URI via the application manifest (publicClient.redirectUris) rather than the portal UI.
