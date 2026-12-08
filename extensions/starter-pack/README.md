# Engineering Workbench Starter Pack

An Extension Pack for developers working across **C++**, **C#**, **Java** and **XML** repositories. Installing it installs all of these:

- **C/C++** (`ms-vscode.cpptools`)
- **CMake Tools** (`ms-vscode.cmake-tools`)
- **C# Dev Kit** (`ms-dotnettools.csdevkit`)
- **Extension Pack for Java** (`vscjava.vscode-java-pack`)
- **XML Language Support** (`redhat.vscode-xml`)
- **GitLens** (`eamodio.gitlens`)
- **EditorConfig** (`editorconfig.editorconfig`)

You can uninstall any of them individually afterwards.

## Offline install

On machines without Marketplace access, build the `.vsix` files (`npm run package` in the repo root) and install them with the repo's scripts:

```bash
# macOS / Linux
./scripts/install-team-extensions.sh

# Skip this Marketplace pack and install only the local .vsix files
./scripts/install-team-extensions.sh --offline-only
```

```powershell
# Windows PowerShell
.\scripts\install-team-extensions.ps1

# Skip this Marketplace pack and install only the local .vsix files
.\scripts\install-team-extensions.ps1 -OfflineOnly
```
