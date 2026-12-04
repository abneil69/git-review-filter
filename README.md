# Git Review Filter

[简体中文](README.zh-CN.md) · [Report an issue](https://github.com/abneil69/git-review-filter/issues)

Review Git changes in a dedicated VS Code sidebar. Git Review Filter separates test changes from the main list and keeps them available in a read-only view at the bottom.

![Git Review Filter showing source changes and tests from a sample repository](docs/images/filtered-changes.png)

## Install from GitHub

Requires VS Code 1.146 or later, Git, and the built-in Git extension.

**Install from the command line** on macOS or Linux with `gh` and `code` available:

```sh
download_dir="$(mktemp -d)"
gh release download --repo abneil69/git-review-filter --pattern 'git-review-filter-*.vsix' --dir "$download_dir" &&
  code --install-extension "$download_dir"/git-review-filter-*.vsix &&
  code --list-extensions --show-versions | grep '^abneil69[.]git-review-filter@'
```

**Install with an AI coding assistant:** Copy this prompt into an assistant that can run local commands.

```text
Install Git Review Filter in my local VS Code. Download the git-review-filter-*.vsix asset from the latest release at https://github.com/abneil69/git-review-filter/releases/latest. Confirm that VS Code is version 1.146 or later, run code --install-extension with the downloaded VSIX path, and verify that abneil69.git-review-filter appears in code --list-extensions --show-versions. If the code CLI is unavailable, give me the downloaded file path and tell me to use Extensions: Install from VSIX… in VS Code. Leave other extensions and settings alone.
```

**Install manually:** Download `git-review-filter-*.vsix` from the [latest GitHub Release](https://github.com/abneil69/git-review-filter/releases/latest). In VS Code, open the Command Palette, run **Extensions: Install from VSIX…**, and select the file.

## Upgrade

Download the new VSIX from the [latest GitHub Release](https://github.com/abneil69/git-review-filter/releases/latest) and install it over the current version. Your extension settings carry over. On macOS or Linux, with `gh` and `code` available:

```sh
download_dir="$(mktemp -d)"
gh release download --repo abneil69/git-review-filter --pattern 'git-review-filter-*.vsix' --dir "$download_dir" &&
  code --install-extension "$download_dir"/git-review-filter-*.vsix --force &&
  code --list-extensions --show-versions | grep '^abneil69[.]git-review-filter@'
```

**Upgrade with an AI coding assistant:**

```text
Upgrade my local VS Code extension abneil69.git-review-filter. Check the installed version using code --list-extensions --show-versions and compare it with the latest release at https://github.com/abneil69/git-review-filter/releases/latest. If the release is newer, download its git-review-filter-*.vsix asset, install it with code --install-extension <downloaded-vsix-path> --force, and verify the installed version. If I already have the same or a newer version, leave it as is. Preserve my extension settings. If the code CLI is unavailable, tell me where the downloaded VSIX is and how to install it via Extensions: Install from VSIX….
```

## Getting started

1. Open a Git repository and select **Git Review Filter** in the Activity Bar.
2. Select a changed file to open its diff. Use the toolbar to switch between List and Tree.
3. Expand **测试文件** (Test Files) to review filtered changes. This view has its own List and Tree controls.
4. In either view, the toolbar uses one button for both actions. It shows **Collapse All** when any top-level item is open, and **Expand All** when all are closed. It acts on the repositories, change groups, and folders in that view.

![Read-only diff for a Go test in the fictional sample repository](docs/images/test-diff.png)

## Features

- Group staged, unstaged, untracked, and conflicting changes by repository.
- Open, stage, unstage, or discard individual changes from the main view. Discard asks for confirmation.
- Stage or unstage all changes and commit the index with the existing commit prompt.
- Review test diffs in a separate, read-only view.

**Filtering changes what you see.** Stage All and Commit still include applicable test files. Commit uses the entire index, including staged tests. For branch, push, or rebase workflows, use VS Code's built-in Source Control.

## Settings

Search for `@ext:abneil69.git-review-filter` in Settings. Go and Node.js are enabled by default. Other language filters are opt-in.

| Setting | Matches |
| --- | --- |
| `goReview.testFilter.go` | `*_test.go` |
| `goReview.testFilter.node` | `*.test.*`, `*.spec.*`, `test.*`, `spec.*`, `test-*`, and files under `__tests__/`, `test/`, or `tests/` with JS, JSX, MJS, CJS, TS, TSX, MTS, or CTS extensions |
| `goReview.testFilter.python` | `test_*.py`, `*_test.py` |
| `goReview.testFilter.java` | `.java` under `src/test/` or `src/androidTest/` |
| `goReview.testFilter.kotlin` | `.kt` under `src/test/` or `src/*Test/` |
| `goReview.testFilter.cSharp` | `*Test.cs`, `*Tests.cs`, and `.cs` under `tests/` or `*Tests/` |
| `goReview.testFilter.rust` | `.rs` under `tests/` |
| `goReview.testFilter.swift` | `.swift` under `*Tests/` |
| `goReview.testFilter.customPatterns` | Additional globs relative to each Git repository root |

For example, add rules in workspace settings. Both views refresh when the settings change.

```json
{
  "goReview.testFilter.python": true,
  "goReview.testFilter.customPatterns": ["**/*_spec.rb", "integration-tests/**"]
}
```

## Privacy

Git Review Filter reads local Git status and file contents to show the list and diffs. It adds no network requests or telemetry of its own. Git actions delegate to VS Code's built-in Git support, except for an index-only Git fallback on repositories with no first commit. The screenshots use a fictional repository.

## Development

```sh
npm ci
npm run check
npm test
npm run package
```

The integration tests install the built VSIX into a separate VS Code profile and use temporary Git repositories. Set `VSCODE_EXECUTABLE_PATH` to test with a specific build.

To release a new version, update and push `package.json` and `package-lock.json` with the new version (`npm version <version> --no-git-tag-version` updates both). Publish a GitHub Release tagged `v<version>` from that commit. The **Build VSIX** workflow builds from the release tag and attaches the installation package. A manual run from the Actions page builds a downloadable artifact without publishing a release.

## License

[MIT](LICENSE). The Git API declarations retain their [upstream VS Code attribution](https://github.com/microsoft/vscode/blob/661626d0e72f97806550790a98fb87116c9db825/extensions/git/src/api/git.d.ts).
