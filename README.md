# CodyX Mobile IDE

A native Android workspace for mobile coding with:

- Monaco code editing in a React Native/WebView shell
- Recursive GitHub repository file browser
- Branch selection and GitHub commits
- Local command console
- OpenAI-compatible AI assistant
- Apply AI-generated code blocks directly in the editor
- HTML preview
- Custom JavaScript plugins
- Local file import/export
- GitHub Actions APK build workflow
- Securely stored GitHub and AI credentials
- Monaco completion suggestions
- Branch creation and branch merge through GitHub API
- Commit history and direct GitHub commits
- Plugin JSON import

## CodyX backend

```bash
npm run server
```

The backend provides:

- Real shell command execution inside `/workspace` or a cloned repository
- Authenticated repository cloning and file read/write for the mobile editor
- Git clone, status, pull, push, branch, merge, commit and log operations
- Server-side OpenAI-compatible AI proxy
- Room-based live collaboration over WebSocket

Configure secrets with environment variables:

```bash
export CODYX_ACCESS_TOKEN="$(openssl rand -hex 24)"
export CODYX_AI_KEY="..."
npm run server
```

The server generates and prints an access token at startup if
`CODYX_ACCESS_TOKEN` is not set. Enter that token and the server's reachable
URL in CodyX Settings. On a phone, `localhost` refers to the phone itself;
use the server computer's LAN address, or a trusted HTTPS endpoint.

Clone a repository from Explorer to create a server-side workspace. Files
opened from that workspace are edited on the server; Save writes the file,
and Source Control can commit, pull, push and inspect history. The GitHub
fine-grained token is used only for the request and is not saved in the clone's
remote URL.

Docker:

```bash
CODYX_ACCESS_TOKEN="$(openssl rand -hex 24)" CODYX_AI_KEY="..." docker compose up --build
```

Set the CodyX backend URL in the app's Settings tab. The built-in terminal
uses the backend URL; if it is unavailable, the app reports a backend error.

## Run locally

```bash
npm install
npm run android
npx expo export --platform web
```

## Android build

Push to GitHub and run the **Build Android APK** workflow from the Actions tab. It builds a release variant with the JavaScript bundle embedded, signed using the generated debug key for sideload testing. Download the APK artifact named `CodyX-APK`. This debug-key signature is not suitable for Play Store publication.

## GitHub setup

In the app's Settings tab, add a fine-grained personal access token with **Contents: read** and, if you want to commit later, **Contents: read and write**.
