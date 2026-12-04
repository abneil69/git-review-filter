import { basename } from "node:path";
import * as vscode from "vscode";
import { Status, type API, type GitExtension, type Repository } from "./git";
import type { ReviewFile } from "./changes";
import { ReviewView } from "./reviewView";
import { unstage } from "./unstage";
import { createTestFileFilter, readOnlyTestUri, TEST_PREVIEW_SCHEME } from "./testFiles";

type RepositoryContext = { readonly repository: Repository };

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const extension = vscode.extensions.getExtension<GitExtension>("vscode.git");
  if (!extension) {
    throw new Error("VS Code 内置 Git 扩展不可用。");
  }

  const git = (await extension.activate()).getAPI(1);
  const review = new ReviewView(git, context);
  const tests = new ReviewView(git, context, true);
  const testDocumentChanged = new vscode.EventEmitter<vscode.Uri>();

  context.subscriptions.push(
    review,
    tests,
    testDocumentChanged,
    vscode.workspace.registerTextDocumentContentProvider(TEST_PREVIEW_SCHEME, {
      onDidChange: testDocumentChanged.event,
      provideTextDocumentContent: async uri =>
        (await vscode.workspace.openTextDocument(vscode.Uri.parse(uri.query))).getText()
    }),
    vscode.workspace.onDidChangeTextDocument(event => {
      if (event.document.uri.scheme === "file") {
        testDocumentChanged.fire(readOnlyTestUri(event.document.uri));
      }
    }),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration("goReview.testFilter")) {
        review.refresh();
        tests.refresh();
      }
    }),
    vscode.workspace.registerTextDocumentContentProvider("go-review-empty", {
      provideTextDocumentContent: () => ""
    }),
    vscode.commands.registerCommand("goReview.refresh", async () => {
      await Promise.all(git.repositories.map(repository => repository.status()));
      review.refresh();
      tests.refresh();
    }),
    vscode.commands.registerCommand("goReview.showTree", () => review.setViewMode("tree")),
    vscode.commands.registerCommand("goReview.showList", () => review.setViewMode("list")),
    vscode.commands.registerCommand("goReview.tests.showTree", () => tests.setViewMode("tree")),
    vscode.commands.registerCommand("goReview.tests.showList", () => tests.setViewMode("list")),
    vscode.commands.registerCommand("goReview.expandAll", () => review.setExpanded(true)),
    vscode.commands.registerCommand("goReview.collapseAll", () => review.setExpanded(false)),
    vscode.commands.registerCommand("goReview.tests.expandAll", () => tests.setExpanded(true)),
    vscode.commands.registerCommand("goReview.tests.collapseAll", () => tests.setExpanded(false)),
    vscode.commands.registerCommand("goReview.openFile", async (file: ReviewFile) => {
      if (file.change.status !== Status.DELETED && file.change.status !== Status.INDEX_DELETED) {
        await vscode.commands.executeCommand("git.openFile", file.uri);
      }
    }),
    vscode.commands.registerCommand("goReview.discard", async (file: ReviewFile) => {
      const untracked = file.change.status === Status.UNTRACKED;
      const choice = await vscode.window.showQuickPick([
        {
          label: "放弃更改",
          detail: untracked
            ? "未跟踪文件将按 Git 设置移到废纸篓或删除。"
            : "恢复到暂存区版本，只放弃未暂存的改动；已暂存内容保留。"
        },
        { label: "取消" }
      ], {
        title: `放弃 ${basename(file.uri.fsPath)} 的未暂存更改？`,
        placeHolder: file.uri.fsPath,
        ignoreFocusOut: true
      });
      if (choice?.label !== "放弃更改") {
        return;
      }
      await file.repository.clean([file.uri.fsPath]);
    }),
    vscode.commands.registerCommand("goReview.stage", (file: ReviewFile) =>
      file.repository.add([file.uri.fsPath])
    ),
    vscode.commands.registerCommand("goReview.unstage", (file: ReviewFile) =>
      unstage(git, file.repository, file.change.status === Status.INDEX_RENAMED
        ? [file.change.originalUri.fsPath, file.uri.fsPath]
        : [file.uri.fsPath])
    ),
    vscode.commands.registerCommand("goReview.stageAll", async (node?: RepositoryContext) => {
      const repository = await selectRepository(git, node);
      if (!repository) {
        return;
      }
      if (repository.state.mergeChanges.length > 0) {
        throw new Error("请先解决合并冲突，再全部暂存。");
      }
      await repository.add([]);
    }),
    vscode.commands.registerCommand("goReview.unstageAll", async (node?: RepositoryContext) => {
      const repository = await selectRepository(git, node);
      if (repository) {
        await unstage(git, repository, []);
      }
    }),
    vscode.commands.registerCommand("goReview.commit", async (node?: RepositoryContext) => {
      const repository = await selectRepository(git, node);
      if (!repository) {
        return;
      }
      if (repository.state.rebaseCommit) {
        throw new Error("当前正在 rebase，请先在源代码管理中完成 rebase。");
      }
      if (repository.state.indexChanges.length === 0) {
        void vscode.window.showInformationMessage("没有已暂存的更改，请先暂存文件。");
        return;
      }

      const isTestFile = createTestFileFilter(repository.rootUri);
      const hidden = repository.state.indexChanges.filter(change => isTestFile(change.uri)).length;
      const message = await vscode.window.showInputBox({
        title: `提交 · ${basename(repository.rootUri.fsPath)}`,
        prompt: `提交暂存区共 ${repository.state.indexChanges.length} 项，包含 ${hidden} 个隐藏的测试文件`,
        placeHolder: "提交消息",
        value: repository.inputBox.value,
        ignoreFocusOut: true,
        validateInput: value => value.trim() ? undefined : "请输入提交消息。"
      });
      if (message === undefined) {
        return;
      }

      repository.inputBox.value = message;
      await repository.commit(message, { all: false, postCommitCommand: null });
    })
  );
}

async function selectRepository(git: API, node?: RepositoryContext): Promise<Repository | undefined> {
  let repository = node?.repository;
  if (!repository && git.repositories.length === 1) {
    repository = git.repositories[0];
  } else if (!repository && git.repositories.length > 1) {
    const selected = await vscode.window.showQuickPick(
      git.repositories.map(repository => ({
        label: basename(repository.rootUri.fsPath),
        description: repository.rootUri.fsPath,
        repository
      })),
      { placeHolder: "选择 Git 仓库" }
    );
    repository = selected?.repository;
  }

  if (repository) {
    await repository.status();
  } else if (git.repositories.length === 0) {
    void vscode.window.showInformationMessage("请先打开一个 Git 仓库。");
  }
  return repository;
}
