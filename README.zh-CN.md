# Git Review Filter

[English](README.md) · [反馈问题](https://github.com/abneil69/git-review-filter/issues)

在 VS Code 独立侧栏中审查 Git 改动。主列表过滤测试文件，侧栏底部的「测试文件」提供只读列表和 diff。

![虚构示例仓库的改动列表和测试文件视图](docs/images/filtered-changes.png)

## 从 GitHub 安装

需要 VS Code 1.146 或以上、Git，以及内置 Git 扩展。

**命令行安装**：在 macOS 或 Linux 上，安装 `gh` 并确保 `code` 命令可用，然后运行：

```sh
download_dir="$(mktemp -d)"
gh release download --repo abneil69/git-review-filter --pattern 'git-review-filter-*.vsix' --dir "$download_dir" &&
  code --install-extension "$download_dir"/git-review-filter-*.vsix &&
  code --list-extensions --show-versions | grep '^abneil69[.]git-review-filter@'
```

**交给 AI 一键安装**：把下面这段提示词复制给能运行本地命令的 AI 助手。

```text
请在我的本机 VS Code 安装 Git Review Filter。从 https://github.com/abneil69/git-review-filter/releases/latest 下载最新版的 git-review-filter-*.vsix 安装包。确认 VS Code 版本至少为 1.146，使用 code --install-extension 加上下载文件的路径执行安装，再用 code --list-extensions --show-versions 确认 abneil69.git-review-filter 已安装。如果没有 code 命令，请告诉我已下载的文件路径，并提示我在 VS Code 中运行 Extensions: Install from VSIX…。请保留其他扩展和设置。
```

**手动安装**：从 [GitHub 最新发布](https://github.com/abneil69/git-review-filter/releases/latest)下载 `git-review-filter-*.vsix`。在 VS Code 命令面板运行 **Extensions: Install from VSIX…**，选择下载的文件。

## 升级插件

从 [GitHub 最新发布](https://github.com/abneil69/git-review-filter/releases/latest)下载新版 VSIX，覆盖安装即可，原有扩展设置会保留。在 macOS 或 Linux 上，可用 `gh` 和 `code` 执行：

```sh
download_dir="$(mktemp -d)"
gh release download --repo abneil69/git-review-filter --pattern 'git-review-filter-*.vsix' --dir "$download_dir" &&
  code --install-extension "$download_dir"/git-review-filter-*.vsix --force &&
  code --list-extensions --show-versions | grep '^abneil69[.]git-review-filter@'
```

**交给 AI 一键升级**：

```text
请升级我本机的 VS Code 扩展 abneil69.git-review-filter。先用 code --list-extensions --show-versions 检查已安装版本，再与 https://github.com/abneil69/git-review-filter/releases/latest 的版本比较。如果有更新，下载该版本的 git-review-filter-*.vsix，用 code --install-extension <下载的 VSIX 路径> --force 覆盖安装，然后验证已安装版本。如果已是同版本或更新的版本，保持现状。请保留我的扩展设置。如果没有 code 命令，请告诉我 VSIX 下载路径，并说明如何用 Extensions: Install from VSIX… 升级。
```

## 使用

1. 打开 Git 仓库，在活动栏点 **Git Review Filter**。
2. 点击文件查看 diff。标题栏可以切换 List 和 Tree。
3. 展开底部的「测试文件」查看被过滤的改动。该区域可独立切换 List 和 Tree。
4. 两个视图的标题栏各用一个按钮切换展开和折叠。有顶层项打开时显示「全部折叠」，全部收起后显示「全部展开」。按钮只作用于当前视图的仓库、改动分组和目录。

![查看虚构示例仓库中 Go 测试文件的只读 diff](docs/images/test-diff.png)

主视图支持多仓库、单文件及批量暂存和取消暂存、打开文件和放弃更改。放弃前会确认。点击提交按钮可以在弹框填写消息并提交暂存区。

**过滤只影响展示。** 全部暂存和提交仍包含符合条件的测试文件，提交范围是整个暂存区。分支、推送和 rebase 继续使用 VS Code 原生源代码管理。

## 过滤设置

在设置里搜索 `@ext:abneil69.git-review-filter`。Go 和 Node.js 默认开启，其他语言按需开启。保存后自动刷新两个视图。

| 设置 | 匹配规则 |
| --- | --- |
| `goReview.testFilter.go` | `*_test.go` |
| `goReview.testFilter.node` | `*.test.*`、`*.spec.*`、`test.*`、`spec.*`、`test-*`，以及 `__tests__/`、`test/`、`tests/` 中的 JS、JSX、MJS、CJS、TS、TSX、MTS、CTS 文件 |
| `goReview.testFilter.python` | `test_*.py`、`*_test.py` |
| `goReview.testFilter.java` | `src/test/`、`src/androidTest/` 中的 `.java` |
| `goReview.testFilter.kotlin` | `src/test/`、`src/*Test/` 中的 `.kt` |
| `goReview.testFilter.cSharp` | `*Test.cs`、`*Tests.cs`，以及 `tests/`、`*Tests/` 中的 `.cs` |
| `goReview.testFilter.rust` | `tests/` 中的 `.rs` |
| `goReview.testFilter.swift` | `*Tests/` 中的 `.swift` |
| `goReview.testFilter.customPatterns` | 相对于每个 Git 仓库根目录的自定义通配规则 |

工作区设置示例：

```json
{
  "goReview.testFilter.python": true,
  "goReview.testFilter.customPatterns": ["**/*_spec.rb", "integration-tests/**"]
}
```

## 隐私

扩展读取本地 Git 状态和文件内容，用于展示列表和 diff。扩展本身没有网络请求或遥测。Git 操作使用 VS Code 内置 Git 支持，尚无首次提交时的取消暂存会调用仅修改暂存区的 Git 命令。文档截图均来自虚构仓库。

## 开发

```sh
npm ci
npm run check
npm test
npm run package
```

集成测试在独立 VS Code 配置和临时 Git 仓库中执行。可以用 `VSCODE_EXECUTABLE_PATH` 指定 VS Code。

发版时，先更新并推送 `package.json` 和 `package-lock.json` 的版本号（`npm version <版本> --no-git-tag-version` 会更新这两个文件），再从对应提交发布标签为 `v<版本>` 的 GitHub Release。**Build VSIX** 工作流会从该标签构建安装包并附到 Release。在 Actions 页手动运行时，只生成可下载的构建产物。

## 许可证

[MIT](LICENSE)。Git API 类型声明保留 [VS Code 上游版权声明](https://github.com/microsoft/vscode/blob/661626d0e72f97806550790a98fb87116c9db825/extensions/git/src/api/git.d.ts)。
