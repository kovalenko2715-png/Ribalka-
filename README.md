# CodyX Mobile IDE

A native Android workspace for mobile coding with:

- Monaco code editing in a React Native/WebView shell
- Recursive GitHub repository file browser
- Branch selection and GitHub commits
- On-device Android shell (limited; no Node.js, npm, or Git)
- OpenAI-compatible AI assistant
- Persistent on-device chat history with the active editor file included in AI requests
- Bounded coding-agent tools for workspace file edits and creating disabled plugins; no arbitrary shell commands or automatic third-party code downloads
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
- Russian-language, touch-first chat workspace with conversation history and direct access to Files, Code, Terminal, Git, and settings

## On-device terminal

The Android app includes a local shell running in its private workspace. It
does not need a computer, Termux, or the CodyX server. The first implementation
uses Android's `/system/bin/sh` and the commands provided by the phone's
`toybox`; it is not yet a full Linux distribution, and Node.js, npm, Git, PTY
sessions, and interactive full-screen programs are not bundled.

The Android-native bridge is in `modules/my-module`. Its workspace is private
to CodyX and isolated from other apps. Files saved from the editor are
available to the local shell. Commands run as the CodyX Android app, with the
same permissions as the app; the workspace is the starting directory, not a
separate Linux security sandbox.

## GitHub account sign-in

CodyX uses GitHub's device authorization flow instead of requiring a personal
access token to be pasted into the app. Register a GitHub OAuth App with
**Enable Device Flow** enabled, then set its public Client ID in
`GITHUB_OAUTH_CLIENT_ID` in `App.tsx` before building. The app requests the
`repo` scope so it can list private repositories and make the GitHub edits
offered in the app. Never put the OAuth app's Client Secret in the mobile app.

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

The backend is optional and is only needed for remote workspaces, the server
AI proxy, and collaboration. The local Android shell does not use it.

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
