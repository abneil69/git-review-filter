import { basename, dirname, relative, sep } from "node:path";
import * as vscode from "vscode";
import type { API, Repository } from "./git";
import { getGroups, type ReviewFile, type ReviewGroup } from "./changes";
import { readOnlyTestUri } from "./testFiles";

interface ReviewRepository {
  readonly kind: "repository";
  readonly repository: Repository;
  readonly groups: ReviewGroup[];
}

interface ReviewFolder {
  readonly kind: "folder";
  readonly path: string;
  readonly group: ReviewGroup;
  readonly children: ReviewNode[];
}

type ReviewNode = ReviewRepository | ReviewGroup | ReviewFolder | ReviewFile;

export class ReviewView implements vscode.TreeDataProvider<ReviewNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  private readonly view: vscode.TreeView<ReviewNode>;
  private readonly repositoryListeners = new Map<Repository, vscode.Disposable>();
  private readonly subscriptions: vscode.Disposable[];
  private viewMode: "tree" | "list";
  private readonly viewModeKey: string;
  private readonly viewModeContext: string;

  constructor(
    private readonly git: API,
    private readonly context: vscode.ExtensionContext,
    private readonly testsOnly = false
  ) {
    this.viewModeKey = testsOnly ? "tests.viewMode" : "viewMode";
    this.viewModeContext = testsOnly ? "goReview.testsViewMode" : "goReview.viewMode";
    this.viewMode = context.workspaceState.get<"tree" | "list">(this.viewModeKey, "list");
    void vscode.commands.executeCommand("setContext", this.viewModeContext, this.viewMode);
    this.view = vscode.window.createTreeView(testsOnly ? "goReview.tests" : "goReview.changes", { treeDataProvider: this });
    this.subscriptions = [
      git.onDidOpenRepository(repository => {
        this.watchRepository(repository);
        this.refresh();
      }),
      git.onDidCloseRepository(repository => {
        this.repositoryListeners.get(repository)?.dispose();
        this.repositoryListeners.delete(repository);
        this.refresh();
      }),
      this.view.onDidChangeVisibility(event => {
        if (event.visible) {
          this.refresh();
        }
      })
    ];

    for (const repository of git.repositories) {
      this.watchRepository(repository);
    }
  }

  refresh(): void {
    this.changed.fire();
  }

  async setViewMode(mode: "tree" | "list"): Promise<void> {
    await this.context.workspaceState.update(this.viewModeKey, mode);
    this.viewMode = mode;
    await vscode.commands.executeCommand("setContext", this.viewModeContext, mode);
    this.refresh();
  }

  private watchRepository(repository: Repository): void {
    this.repositoryListeners.set(repository, repository.state.onDidChange(() => this.refresh()));
  }

  getChildren(element?: ReviewNode): ReviewNode[] {
    if (element?.kind === "file") {
      return [];
    }
    if (element?.kind === "folder") {
      return element.children;
    }
    if (element?.kind === "group") {
      return this.viewMode === "tree" ? this.fileTree(element) : element.files;
    }
    if (element?.kind === "repository") {
      return element.groups;
    }

    const repositories: ReviewRepository[] = this.git.repositories.map(repository => ({
      kind: "repository",
      repository,
      groups: getGroups(this.git, repository, this.testsOnly)
    }));
    const groups = repositories.flatMap(repository => repository.groups);
    const count = groups.reduce((total, group) => total + group.files.length, 0);
    this.view.description = `${count} 项`;
    this.view.badge = !this.testsOnly && count > 0 ? { value: count, tooltip: "排除测试后的改动项数" } : undefined;
    this.view.message = undefined;

    if (repositories.length === 0) {
      this.view.message = "请打开一个 Git 仓库。";
    } else if (groups.length === 0) {
      this.view.message = this.testsOnly ? "没有测试文件的改动。" : "没有改动。";
    } else if (count === 0) {
      this.view.message = "改动均为测试文件，可在下方查看；全部暂存和提交仍包含这些文件。";
    }

    return repositories.length === 1 ? repositories[0].groups : repositories;
  }

  private fileTree(group: ReviewGroup): ReviewNode[] {
    const roots: ReviewNode[] = [];
    const folders = new Map<string, ReviewFolder>();

    for (const file of group.files) {
      const parts = relative(group.repository.rootUri.fsPath, file.uri.fsPath).split(sep);
      let children = roots;
      for (let depth = 1; depth < parts.length; depth++) {
        const path = parts.slice(0, depth).join(sep);
        let folder = folders.get(path);
        if (!folder) {
          folder = { kind: "folder", path, group, children: [] };
          folders.set(path, folder);
          children.push(folder);
        }
        children = folder.children;
      }
      children.push(file);
    }
    return roots;
  }

  getTreeItem(element: ReviewNode): vscode.TreeItem {
    if (element.kind === "repository") {
      const item = new vscode.TreeItem(basename(element.repository.rootUri.fsPath), vscode.TreeItemCollapsibleState.Expanded);
      item.id = element.repository.rootUri.toString();
      item.contextValue = this.testsOnly ? "testRepository" : "repository";
      item.tooltip = element.repository.rootUri.fsPath;
      item.iconPath = new vscode.ThemeIcon("repo");
      return item;
    }
    if (element.kind === "group") {
      const item = new vscode.TreeItem(element.label, vscode.TreeItemCollapsibleState.Expanded);
      item.id = `${element.repository.rootUri}/${element.group}`;
      item.contextValue = this.testsOnly ? "testGroup" : `${element.group}Group`;
      const hidden = element.total - element.files.length;
      item.description = hidden > 0 ? `${element.files.length} 项，另有 ${hidden} 个测试已隐藏` : `${element.total}`;
      return item;
    }
    if (element.kind === "folder") {
      const item = new vscode.TreeItem(basename(element.path), vscode.TreeItemCollapsibleState.Expanded);
      item.id = `${element.group.repository.rootUri}/${element.group.group}/${element.path}`;
      return item;
    }

    const item = new vscode.TreeItem(basename(element.uri.fsPath));
    item.id = `${element.group}:${element.uri}`;
    item.contextValue = this.testsOnly ? "testFile" : `${element.group}File`;
    item.resourceUri = element.uri;
    item.iconPath = vscode.ThemeIcon.File;
    item.description = this.viewMode === "list"
      ? relative(element.repository.rootUri.fsPath, dirname(element.uri.fsPath))
      : undefined;
    item.tooltip = element.uri.fsPath;
    const modified = this.testsOnly && element.modified.scheme === "file"
      ? readOnlyTestUri(element.modified)
      : element.modified;
    item.command = element.group === "merge" && !this.testsOnly
      ? { command: "git.openChange", title: "查看冲突", arguments: [element.uri] }
      : {
        command: "vscode.diff",
        title: "查看改动",
        arguments: [element.original, modified,
          `${basename(element.uri.fsPath)} · ${element.group === "index" ? "已暂存" : "更改"} · Git Review Filter`, { preview: true }]
      };
    return item;
  }

  dispose(): void {
    for (const listener of this.repositoryListeners.values()) {
      listener.dispose();
    }
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
    this.view.dispose();
    this.changed.dispose();
  }
}
