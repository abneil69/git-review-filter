const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const vscode = require("vscode");

const root = process.env.GO_REVIEW_TEST_ROOT;
let api;
let getGroups;
let createTestFileFilter;
const results = [];

function git(repository, ...args) {
  return execFileSync("git", [
    "-c", "core.hooksPath=/dev/null",
    "-c", "commit.gpgsign=false",
    "-c", "user.name=Git Review Filter Test",
    "-c", "user.email=go-review@example.invalid",
    ...args
  ], { cwd: repository, encoding: "utf8" });
}

async function write(repository, relative, contents) {
  const file = path.join(repository, relative);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, contents);
}

async function waitFor(read, description) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const result = read();
    if (result) {
      return result;
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out: ${description}`);
}

function gitState(repository) {
  return {
    status: git(repository, "status", "--porcelain=v1", "--untracked-files=all"),
    index: git(repository, "ls-files", "--stage")
  };
}

async function verifyGroups(repository, expected, testsOnly = false) {
  const before = gitState(repository);
  const gitRepository = api.getRepository(vscode.Uri.file(repository));
  await gitRepository.status();
  const groups = getGroups(api, gitRepository, testsOnly);
  const isTestFile = createTestFileFilter(gitRepository.rootUri);
  const actual = {};

  for (const group of groups) {
    const files = {};
    for (const file of group.files) {
      const relative = path.relative(repository, file.uri.fsPath);
      assert.equal(isTestFile(file.uri), testsOnly, `wrong view for ${group.group}: ${relative}`);
      assert.ok(!(relative in files), `duplicate file in ${group.group}: ${relative}`);
      const contents = [];
      for (const side of [file.original, file.modified]) {
        const text = (await vscode.workspace.openTextDocument(side)).getText();
        if (side.scheme === "go-review-empty") {
          assert.equal(text, "");
          contents.push(undefined);
        } else {
          contents.push(text);
        }
      }
      files[relative] = contents;
    }
    if (group.files.length > 0) {
      actual[group.group] = files;
    }
  }

  assert.deepEqual(actual, expected);
  assert.deepEqual(gitState(repository), before, "reading the review must not change files or the index");
  return groups;
}

async function openReviewFile(expectedPath, group, mode, scheme, viewId = "goReview.changes") {
  const commandPrefix = viewId === "goReview.tests" ? "goReview.tests" : "goReview";
  if (mode) {
    await vscode.commands.executeCommand(`${commandPrefix}.show${mode}`);
  }
  // List navigation commands schedule their focus updates without returning a promise.
  const navigate = async command => {
    await vscode.commands.executeCommand(command);
    await new Promise(resolve => setTimeout(resolve, 40));
  };
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    await navigate(`${viewId}.focus`);
    await navigate("list.collapseAll");
    await navigate("list.focusFirst");
    if (group === "working") {
      await navigate("list.focusDown");
    }
    await navigate("list.expand");
    await navigate("list.focusDown");
    if (mode === "Tree") {
      const depth = path.relative(path.join(root, "repository"), expectedPath).split(path.sep).length - 1;
      for (let directory = 0; directory < depth; directory++) {
        await navigate("list.expand");
        await navigate("list.focusDown");
      }
    }
    await navigate("list.select");
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    const editorLoaded = vscode.window.visibleTextEditors.some(editor =>
      editor.document.uri.scheme === scheme && editor.document.uri.fsPath === expectedPath
    );
    if (tab?.input instanceof vscode.TabInputTextDiff && tab.input.modified.fsPath === expectedPath &&
      tab.input.modified.scheme === scheme && editorLoaded) {
      return tab.input;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Sidebar did not open the expected file: ${expectedPath}; ` + JSON.stringify({
    tabs: vscode.window.tabGroups.all.flatMap(group => group.tabs).map(tab => ({ label: tab.label, input: tab.input })),
    editors: vscode.window.visibleTextEditors.map(editor => editor.document.uri.toString())
  }));
}

async function fileNode(repository, group, relative) {
  await repository.status();
  const node = getGroups(api, repository).find(item => item.group === group)?.files
    .find(file => file.uri.fsPath === path.join(repository.rootUri.fsPath, relative));
  assert.ok(node, `${group} node not found: ${relative}`);
  return node;
}

async function createRepository(name, initial) {
  const directory = path.join(root, name);
  await fs.mkdir(directory);
  git(directory, "init", "-b", "main");
  git(directory, "config", "user.name", "Git Review Filter Test");
  git(directory, "config", "user.email", "go-review@example.invalid");
  git(directory, "config", "commit.gpgsign", "false");
  git(directory, "config", "core.hooksPath", path.join(directory, ".git", "hooks"));
  for (const [file, content] of Object.entries(initial)) {
    await write(directory, file, content);
  }
  git(directory, "add", ".");
  git(directory, "commit", "-m", "Add operation fixtures");
  const repository = await api.openRepository(vscode.Uri.file(directory));
  assert.ok(repository);
  return repository;
}

async function commitFromInput(repository, message, action = "accept") {
  repository.inputBox.value = message;
  return completeQuickInput(vscode.commands.executeCommand("goReview.commit", { repository }), action);
}

async function completeQuickInput(pending, action = "accept") {
  let done = false;
  pending.then(() => { done = true; }, () => { done = true; });
  const started = Date.now();
  const deadline = started + 15000;
  while (!done && Date.now() < deadline) {
    const cancel = action === "cancel" || (action === "invalid" && Date.now() - started > 750);
    await vscode.commands.executeCommand(cancel
      ? "workbench.action.closeQuickOpen"
      : "workbench.action.acceptSelectedQuickOpenItem");
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  if (!done) {
    await vscode.commands.executeCommand("workbench.action.closeQuickOpen");
    await pending;
    throw new Error("Quick input did not complete");
  }
  return pending;
}

async function check(name, run) {
  await run();
  results.push(name);
  console.log(`PASS ${name}`);
}

exports.run = async function run() {
  const repository = path.join(root, "repository");
  const initial = {
    "aaa/runner.test.ts": "export const testValue = 1;\n",
    "main.go": "package main\n\nconst value = 1\n",
    "staged.go": "package main\n\nconst staged = 1\n",
    "partial.go": "package main\n\nconst partial = 1\n",
    "deleted.go": "package main\n\nconst deleted = 1\n",
    "staged_deleted.go": "package main\n\nconst deletedFromIndex = 1\n",
    "old.go": "package main\n\nconst renamed = 1\n\nfunc unchanged() string {\n\treturn \"enough unchanged content for Git to recognize this rename\"\n}\n",
    "hide.go": "package main\n\nconst hiddenRename = 1\n",
    "promote_test.go": "package main\n\nconst promoted = 1\n",
    "net_zero.go": "package main\n\nconst netZero = 1\n",
    "main_test.go": "package main\n\nconst testValue = 1\n",
    "deleted_test.go": "package main\n",
    "README.md": "Before\n",
    ".gitignore": "ignored.txt\n"
  };

  for (const [relative, contents] of Object.entries(initial)) {
    await write(repository, relative, contents);
  }
  git(repository, "config", "diff.renames", "true");
  git(repository, "add", ".");
  git(repository, "commit", "-m", "Add review fixtures");

  await write(repository, "aaa/runner.test.ts", "export const testValue = 2;\n");
  await write(repository, "staged.go", "package main\n\nconst staged = 2\n");
  await write(repository, "partial.go", "package main\n\nconst partial = 2\n");
  await write(repository, "staged_new.go", "package main\n\nconst added = 1\n");
  await write(repository, "staged_test.go", "package main\n");
  await write(repository, "net_zero.go", "package main\n\nconst netZero = 2\n");
  git(repository, "add", ".");
  await fs.mkdir(path.join(repository, "nested"));
  git(repository, "mv", "old.go", "nested/renamed file 中文.go");
  git(repository, "mv", "hide.go", "hide_test.go");
  git(repository, "mv", "promote_test.go", "promoted.go");
  git(repository, "rm", "staged_deleted.go");

  const current = {
    "aaa/runner.test.ts": "export const testValue = 3;\n",
    "main.go": "package main\n\nconst value = 2\n",
    "partial.go": "package main\n\nconst partial = 3\n",
    "staged_new.go": "package main\n\nconst added = 2\n",
    "nested/renamed file 中文.go": initial["old.go"].replace("renamed = 1", "renamed = 2"),
    "new.go": "package main\n\nconst untracked = 1\n",
    "main_test.go": "package main\n\nconst testValue = 2\n",
    "nested/path with space 中文_test.go": "package main\n",
    "contest.go": "package main\n\nconst contest = 1\n",
    "foo_test.go.txt": "Keep this non-Go file\n",
    "README.md": "After\n",
    "ignored.txt": "Do not include ignored files\n"
  };
  for (const [relative, contents] of Object.entries(current)) {
    await write(repository, relative, contents);
  }
  await write(repository, "net_zero.go", initial["net_zero.go"]);
  await fs.unlink(path.join(repository, "deleted.go"));
  await fs.unlink(path.join(repository, "deleted_test.go"));
  assert.match(git(repository, "diff", "--name-status", "HEAD"), /R\d+\s+old\.go\s+/);

  const expected = {
    index: {
      "staged.go": [initial["staged.go"], "package main\n\nconst staged = 2\n"],
      "partial.go": [initial["partial.go"], "package main\n\nconst partial = 2\n"],
      "staged_new.go": [undefined, "package main\n\nconst added = 1\n"],
      "staged_deleted.go": [initial["staged_deleted.go"], undefined],
      "nested/renamed file 中文.go": [initial["old.go"], initial["old.go"]],
      "promoted.go": [initial["promote_test.go"], initial["promote_test.go"]],
      "net_zero.go": [initial["net_zero.go"], "package main\n\nconst netZero = 2\n"]
    },
    working: {
      "main.go": [initial["main.go"], current["main.go"]],
      "partial.go": ["package main\n\nconst partial = 2\n", current["partial.go"]],
      "staged_new.go": ["package main\n\nconst added = 1\n", current["staged_new.go"]],
      "deleted.go": [initial["deleted.go"], undefined],
      "nested/renamed file 中文.go": [initial["old.go"], current["nested/renamed file 中文.go"]],
      "net_zero.go": ["package main\n\nconst netZero = 2\n", initial["net_zero.go"]],
      "new.go": [undefined, current["new.go"]],
      "contest.go": [undefined, current["contest.go"]],
      "foo_test.go.txt": [undefined, current["foo_test.go.txt"]],
      "README.md": [initial["README.md"], current["README.md"]]
    }
  };

  try {
    const gitExtension = await vscode.extensions.getExtension("vscode.git").activate();
    api = gitExtension.getAPI(1);
    await waitFor(() => api.getRepository(vscode.Uri.file(repository)), "Git repository discovery");
    const extension = vscode.extensions.getExtension(process.env.GO_REVIEW_EXTENSION_ID);
    assert.ok(extension, "release VSIX must be installed");
    assert.equal(extension.packageJSON.enabledApiProposals, undefined);
    assert.equal(extension.isActive, false, "extension should activate only when used");

    await check("activity-bar entry activates the sidebar without opening editor tabs", async () => {
      await vscode.commands.executeCommand("workbench.action.closeAllEditors");
      await vscode.commands.executeCommand("goReview.changes.focus");
      await waitFor(() => extension.isActive, "view automatic activation");
      assert.equal(vscode.window.tabGroups.all.flatMap(group => group.tabs).length, 0);
      assert.equal(extension.packageJSON.contributes.menus["scm/title"], undefined);
      assert.equal(extension.packageJSON.contributes.viewsContainers.activitybar[0].id, "goReview");
    });

    getGroups = require(path.join(extension.extensionPath, "out", "changes.js")).getGroups;
    createTestFileFilter = require(path.join(extension.extensionPath, "out", "testFiles.js")).createTestFileFilter;

    await check("Go and Node classification follows test names and directories without hiding production files", async () => {
      const tests = [
        "pkg/main_test.go", "main.test.js", "main.spec.ts", "view.test.tsx", "view.spec.jsx",
        "app.test.mjs", "app.spec.cjs", "app.test.mts", "app.spec.cts", "test.js", "spec.ts",
        "test-api.mjs", "__tests__/nested/helper.ts", "test/runtime.cjs", "tests/support.mts"
      ];
      const production = [
        "pkg/main.go", "contest.ts", "src/testing.ts", "testing/helper.ts", "src/test_helpers.ts",
        "src/main.test.json", "tests/fixture.json", "__tests__/snapshot.snap", "test/helper.go"
      ];
      const repoInTestDirectory = vscode.Uri.file(path.join(root, "tests", "repo"));
      const isTestFile = createTestFileFilter(repoInTestDirectory);
      for (const file of tests) assert.equal(isTestFile(vscode.Uri.joinPath(repoInTestDirectory, file)), true, file);
      for (const file of production) assert.equal(isTestFile(vscode.Uri.joinPath(repoInTestDirectory, file)), false, file);
    });

    await check("staged and working groups: correct baselines, partial staging, rename, add, delete", async () => {
      const groups = await verifyGroups(repository, expected);
      assert.ok(groups.every(group => group.total > group.files.length), "hidden tests must remain in group totals");
    });

    await check("List layout opens the staged snapshot instead of unstaged contents", async () => {
      const diff = await openReviewFile(path.join(repository, "nested/renamed file 中文.go"), "index", "List", "git");
      assert.equal((await vscode.workspace.openTextDocument(diff.modified)).getText(), initial["old.go"]);
      assert.equal(JSON.parse(diff.modified.query).ref, "");
    });

    await check("Tree layout navigates a real directory and opens the same staged file", async () => {
      const diff = await openReviewFile(path.join(repository, "nested/renamed file 中文.go"), "index", "Tree", "git");
      assert.equal((await vscode.workspace.openTextDocument(diff.modified)).getText(), initial["old.go"]);
    });

    await check("Git status events refresh working files while new Go tests remain hidden", async () => {
      await write(repository, "000_test.go", "package main\n");
      await write(repository, "001_refresh.go", "package main\n\nconst refreshed = true\n");
      await api.getRepository(vscode.Uri.file(repository)).status();
      await openReviewFile(path.join(repository, "001_refresh.go"), "working", "List", "file");
      await vscode.commands.executeCommand("workbench.action.closeAllEditors");
      await fs.unlink(path.join(repository, "000_test.go"));
      await fs.unlink(path.join(repository, "001_refresh.go"));
      await api.getRepository(vscode.Uri.file(repository)).status();
    });

    await check("the bottom test view contains the filtered Go/Node staged and working changes", async () => {
      await verifyGroups(repository, {
        index: {
          "aaa/runner.test.ts": [initial["aaa/runner.test.ts"], "export const testValue = 2;\n"],
          "hide_test.go": [initial["hide.go"], initial["hide.go"]],
          "staged_test.go": [undefined, "package main\n"]
        },
        working: {
          "aaa/runner.test.ts": ["export const testValue = 2;\n", current["aaa/runner.test.ts"]],
          "deleted_test.go": [initial["deleted_test.go"], undefined],
          "main_test.go": [initial["main_test.go"], current["main_test.go"]],
          "nested/path with space 中文_test.go": [undefined, current["nested/path with space 中文_test.go"]]
        }
      }, true);
      const repo = api.getRepository(vscode.Uri.file(repository));
      const sources = new Set(getGroups(api, repo).flatMap(group => group.files.map(file => file.uri.toString())));
      const tests = new Set(getGroups(api, repo, true).flatMap(group => group.files.map(file => file.uri.toString())));
      assert.ok([...sources].every(file => !tests.has(file)));
      const all = new Set([...repo.state.indexChanges, ...repo.state.workingTreeChanges, ...repo.state.untrackedChanges]
        .map(change => change.uri.toString()));
      assert.deepEqual(new Set([...sources, ...tests]), all);
    });

    await check("test-view menus expose only layout and navigation controls and retain primary Git actions", async () => {
      assert.deepEqual(extension.packageJSON.contributes.views.goReview.map(view => view.id), ["goReview.changes", "goReview.tests"]);
      const menus = extension.packageJSON.contributes.menus;
      assert.deepEqual(menus["view/title"].filter(item => item.when.startsWith("view == goReview.tests"))
        .map(item => item.command).sort(), ["goReview.refresh", "goReview.tests.collapseAll", "goReview.tests.expandAll", "goReview.tests.showList", "goReview.tests.showTree"]);
      assert.ok(menus["view/item/context"].every(item => !item.when.includes("goReview.tests")));
      assert.ok(menus["view/title"].some(item => item.command === "goReview.commit" && item.when === "view == goReview.changes"));
    });

    await check("bottom test view supports List and Tree navigation to staged Node tests", async () => {
      const file = path.join(repository, "aaa/runner.test.ts");
      for (const mode of ["List", "Tree"]) {
        const diff = await openReviewFile(file, "index", mode, "git", "goReview.tests");
        assert.equal((await vscode.workspace.openTextDocument(diff.original)).getText(), initial["aaa/runner.test.ts"]);
        assert.equal((await vscode.workspace.openTextDocument(diff.modified)).getText(), "export const testValue = 2;\n");
      }
    });

    await check("working test previews are read-only, update with file changes and leave Git untouched", async () => {
      const file = path.join(repository, "aaa/runner.test.ts");
      const before = gitState(repository);
      const diff = await openReviewFile(file, "working", "Tree", "go-review-test", "goReview.tests");
      const document = await vscode.workspace.openTextDocument(diff.modified);
      assert.equal((await vscode.workspace.openTextDocument(diff.original)).getText(), "export const testValue = 2;\n");
      assert.equal(document.getText(), current["aaa/runner.test.ts"]);
      assert.equal(vscode.window.activeTextEditor.document.uri.scheme, "go-review-test");
      await vscode.commands.executeCommand("type", { text: "must not edit the test preview" });
      assert.equal(document.getText(), current["aaa/runner.test.ts"]);
      assert.equal(await fs.readFile(file, "utf8"), current["aaa/runner.test.ts"]);
      const updated = "export const testValue = 4;\n";
      await fs.writeFile(file, updated);
      await waitFor(() => document.getText() === updated, "read-only test preview update");
      await fs.writeFile(file, current["aaa/runner.test.ts"]);
      await waitFor(() => document.getText() === current["aaa/runner.test.ts"], "read-only test preview restore");
      assert.deepEqual(gitState(repository), before);
      await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    });

    await check("filter settings move Go, Node and custom matches between both views", async () => {
      const repo = api.getRepository(vscode.Uri.file(repository));
      const configuration = vscode.workspace.getConfiguration("goReview.testFilter", repo.rootUri);
      const target = vscode.ConfigurationTarget.Workspace;
      const customFile = "000/test_review.py";
      const fixture = {
        [customFile]: "test contents\n",
        "test_root.py": "root-level test\n",
        "fixtures/review.txt": "root fixture\n",
        "pkg/fixtures/review.txt": "unmatched nested fixture\n"
      };
      const filteredPaths = () => [...new Set(getGroups(api, repo, true).flatMap(group => group.files.map(file =>
        path.relative(repository, file.uri.fsPath))))];

      for (const [file, contents] of Object.entries(fixture)) {
        await write(repository, file, contents);
      }
      git(repository, "add", customFile);
      await write(repository, customFile, "test working contents\n");
      await repo.status();
      const before = gitState(repository);
      const defaultPaths = filteredPaths();
      const goPaths = defaultPaths.filter(file => file.endsWith("_test.go"));
      const nodePath = "aaa/runner.test.ts";
      await openReviewFile(path.join(repository, nodePath), "index", "List", "git", "goReview.tests");

      try {
        await configuration.update("node", false, target);
        assert.deepEqual(filteredPaths(), goPaths);
        await configuration.update("go", false, target);
        assert.deepEqual(filteredPaths(), []);
        await configuration.update("customPatterns", ["**/test_*.py", "fixtures/**"], target);
        assert.deepEqual(new Set(filteredPaths()), new Set([customFile, "test_root.py", "fixtures/review.txt"]));
        const visible = getGroups(api, repo).flatMap(group => group.files.map(file =>
          path.relative(repository, file.uri.fsPath)));
        for (const file of [...goPaths, nodePath, "pkg/fixtures/review.txt"]) {
          assert.ok(visible.includes(file), `${file} must be in the main review`);
        }
        assert.ok(filteredPaths().every(file => !visible.includes(file)));

        const diff = await openReviewFile(path.join(repository, customFile), "working", undefined, "go-review-test", "goReview.tests");
        const preview = await vscode.workspace.openTextDocument(diff.modified);
        assert.equal(preview.getText(), "test working contents\n");
        await configuration.update("customPatterns", [], target);
        await write(repository, customFile, "updated test contents\n");
        await waitFor(() => preview.getText() === "updated test contents\n", "open custom test preview update");
        assert.deepEqual(filteredPaths(), []);
        assert.deepEqual(gitState(repository), before);
      } finally {
        await vscode.commands.executeCommand("workbench.action.closeAllEditors");
        for (const setting of ["go", "node", "customPatterns"]) {
          await configuration.update(setting, undefined, target);
        }
        git(repository, "restore", "--staged", customFile);
        for (const file of Object.keys(fixture)) {
          await fs.unlink(path.join(repository, file));
        }
        await repo.status();
      }
    });

    await check("both Git untracked display modes preserve groups and contents", async () => {
      await vscode.workspace.getConfiguration("git").update("untrackedChanges", "mixed", vscode.ConfigurationTarget.Workspace);
      await verifyGroups(repository, expected);
    });

    await check("repository without HEAD keeps staged additions and their working modifications separate", async () => {
      const fresh = path.join(root, "no-head");
      await fs.mkdir(fresh);
      git(fresh, "init", "-b", "main");
      await write(fresh, "new.go", "package main\n\nconst fresh = 1\n");
      await write(fresh, "removed.go", "package main\n");
      await write(fresh, "new_test.go", "package main\n");
      git(fresh, "add", ".");
      await fs.unlink(path.join(fresh, "removed.go"));
      const final = "package main\n\nconst fresh = 2\n";
      await write(fresh, "new.go", final);
      await write(fresh, "untracked.go", "package main\n");
      await write(fresh, "untracked_test.go", "package main\n");
      const freshRepository = await api.openRepository(vscode.Uri.file(fresh));
      assert.ok(freshRepository);
      await verifyGroups(fresh, {
        index: {
          "new.go": [undefined, "package main\n\nconst fresh = 1\n"],
          "removed.go": [undefined, "package main\n"]
        },
        working: {
          "new.go": ["package main\n\nconst fresh = 1\n", final],
          "removed.go": ["package main\n", undefined],
          "untracked.go": [undefined, "package main\n"]
        }
      });
      await vscode.commands.executeCommand("goReview.unstageAll", { repository: freshRepository });
      assert.equal(git(fresh, "ls-files"), "");
      assert.equal(await fs.readFile(path.join(fresh, "new.go"), "utf8"), final);
    });

    await check("multiple repositories keep independent staged and working groups", async () => {
      assert.ok(api.repositories.length > 1);
      await verifyGroups(repository, expected);
    });

    await check("single-file stage, unstage, deletion and unstage rename preserve working contents", async () => {
      const repo = await createRepository("operations", {
        "main.go": "one\n", "main_test.go": "test one\n", "old.go": initial["old.go"],
        "deleted.go": "delete me\n", ".gitignore": "ignored.txt\n"
      });
      const directory = repo.rootUri.fsPath;
      await write(directory, "main.go", "two\n");
      await write(directory, "main_test.go", "test two\n");
      await write(directory, "new_test.go", "hidden new test\n");
      await write(directory, "ignored.txt", "keep ignored\n");
      git(directory, "mv", "old.go", "renamed.go");
      await fs.unlink(path.join(directory, "deleted.go"));
      await vscode.commands.executeCommand("goReview.stage", await fileNode(repo, "working", "main.go"));
      assert.equal(git(directory, "show", ":main.go"), "two\n");
      assert.equal(git(directory, "show", ":main_test.go"), "test one\n");
      await write(directory, "main.go", "three\n");
      await vscode.commands.executeCommand("goReview.unstage", await fileNode(repo, "index", "main.go"));
      assert.equal(git(directory, "show", ":main.go"), "one\n");
      assert.equal(await fs.readFile(path.join(directory, "main.go"), "utf8"), "three\n");
      await vscode.commands.executeCommand("goReview.stage", await fileNode(repo, "working", "deleted.go"));
      assert.match(git(directory, "diff", "--cached", "--name-status"), /D\s+deleted.go/);
      await vscode.commands.executeCommand("goReview.unstage", await fileNode(repo, "index", "renamed.go"));
      assert.ok(git(directory, "ls-files", "old.go").trim());
      assert.equal(git(directory, "diff", "--cached", "--", "old.go", "renamed.go"), "");
      assert.equal(await fs.readFile(path.join(directory, "renamed.go"), "utf8"), initial["old.go"]);
    });

    await check("stage all includes hidden tracked and untracked tests; unstage all preserves files", async () => {
      const repo = api.getRepository(vscode.Uri.file(path.join(root, "operations")));
      const directory = repo.rootUri.fsPath;
      await vscode.commands.executeCommand("goReview.stageAll", { repository: repo });
      const staged = git(directory, "diff", "--cached", "--name-only").trim().split("\n");
      assert.ok(staged.includes("main_test.go"));
      assert.ok(staged.includes("new_test.go"));
      assert.ok(staged.includes("deleted.go"));
      assert.ok(!staged.includes("ignored.txt"));
      await vscode.commands.executeCommand("goReview.unstageAll", { repository: repo });
      assert.equal(git(directory, "diff", "--cached"), "");
      assert.equal(await fs.readFile(path.join(directory, "main_test.go"), "utf8"), "test two\n");
      assert.equal(await fs.readFile(path.join(directory, "new_test.go"), "utf8"), "hidden new test\n");
    });

    await check("file-row actions match native Git and open the editable working file", async () => {
      const inlineActions = context => extension.packageJSON.contributes.menus["view/item/context"]
        .filter(item => item.when === `view == goReview.changes && viewItem == ${context}` && item.group.startsWith("inline@"))
        .sort((left, right) => left.group.localeCompare(right.group))
        .map(item => item.command);
      assert.deepEqual(inlineActions("workingFile"), ["goReview.openFile", "goReview.discard", "goReview.stage"]);
      assert.deepEqual(inlineActions("indexFile"), ["goReview.openFile", "goReview.unstage"]);

      const repo = await createRepository("discard", {
        "main.go": "head\n", "other.go": "other head\n", "deleted.go": "restore me\n",
        "main_test.go": "hidden head\n", "old.go": "rename baseline\n"
      });
      const directory = repo.rootUri.fsPath;
      await write(directory, "main.go", "index\n");
      git(directory, "add", "main.go");
      await write(directory, "main.go", "working\n");
      await write(directory, "other.go", "other working\n");
      await write(directory, "main_test.go", "hidden working\n");
      const before = gitState(directory);
      await vscode.commands.executeCommand("goReview.openFile", await fileNode(repo, "index", "main.go"));
      const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
      assert.ok(tab.input instanceof vscode.TabInputText);
      assert.equal(tab.input.uri.fsPath, path.join(directory, "main.go"));
      assert.equal(vscode.window.activeTextEditor.document.getText(), "working\n");
      assert.deepEqual(gitState(directory), before);
    });

    await check("cancel discard preserves the working file and index", async () => {
      const repo = api.getRepository(vscode.Uri.file(path.join(root, "discard")));
      const directory = repo.rootUri.fsPath;
      const node = await fileNode(repo, "working", "main.go");
      const before = gitState(directory);
      await completeQuickInput(vscode.commands.executeCommand("goReview.discard", node), "cancel");
      assert.equal(await fs.readFile(path.join(directory, "main.go"), "utf8"), "working\n");
      assert.deepEqual(gitState(directory), before);
    });

    await check("discard restores only the selected file from index and refreshes its editor", async () => {
      const repo = api.getRepository(vscode.Uri.file(path.join(root, "discard")));
      const directory = repo.rootUri.fsPath;
      const node = await fileNode(repo, "working", "main.go");
      const index = git(directory, "ls-files", "--stage");
      await completeQuickInput(vscode.commands.executeCommand("goReview.discard", node));
      assert.equal(await fs.readFile(path.join(directory, "main.go"), "utf8"), "index\n");
      assert.equal(git(directory, "show", "HEAD:main.go"), "head\n");
      assert.equal(git(directory, "show", ":main.go"), "index\n");
      assert.equal(git(directory, "ls-files", "--stage"), index);
      assert.equal(await fs.readFile(path.join(directory, "other.go"), "utf8"), "other working\n");
      assert.equal(await fs.readFile(path.join(directory, "main_test.go"), "utf8"), "hidden working\n");
      await waitFor(() => vscode.window.activeTextEditor?.document.getText() === "index\n", "discarded file editor reload");
      await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    });

    await check("discard restores a deleted file and preserves a staged rename", async () => {
      const repo = api.getRepository(vscode.Uri.file(path.join(root, "discard")));
      const directory = repo.rootUri.fsPath;
      await fs.unlink(path.join(directory, "deleted.go"));
      await completeQuickInput(vscode.commands.executeCommand("goReview.discard", await fileNode(repo, "working", "deleted.go")));
      assert.equal(await fs.readFile(path.join(directory, "deleted.go"), "utf8"), "restore me\n");
      git(directory, "mv", "old.go", "renamed.go");
      await write(directory, "renamed.go", "unstaged rename edits\n");
      const index = git(directory, "ls-files", "--stage");
      await completeQuickInput(vscode.commands.executeCommand("goReview.discard", await fileNode(repo, "working", "renamed.go")));
      assert.equal(await fs.readFile(path.join(directory, "renamed.go"), "utf8"), "rename baseline\n");
      assert.equal(git(directory, "ls-files", "--stage"), index);
      assert.match(git(directory, "diff", "--cached", "--name-status"), /R\d+\s+old.go\s+renamed.go/);
    });

    await check("discard of an untracked file deletes only that selected temporary file", async () => {
      const repo = api.getRepository(vscode.Uri.file(path.join(root, "discard")));
      const directory = repo.rootUri.fsPath;
      await vscode.workspace.getConfiguration("git").update("discardUntrackedChangesToTrash", false, vscode.ConfigurationTarget.Workspace);
      await write(directory, "new.go", "selected untracked\n");
      await write(directory, "keep.go", "keep this untracked\n");
      const node = await fileNode(repo, "working", "new.go");
      const index = git(directory, "ls-files", "--stage");
      await completeQuickInput(vscode.commands.executeCommand("goReview.discard", node), "cancel");
      assert.equal(await fs.readFile(path.join(directory, "new.go"), "utf8"), "selected untracked\n");
      await completeQuickInput(vscode.commands.executeCommand("goReview.discard", node));
      await assert.rejects(fs.access(path.join(directory, "new.go")), { code: "ENOENT" });
      assert.equal(await fs.readFile(path.join(directory, "keep.go"), "utf8"), "keep this untracked\n");
      assert.equal(git(directory, "ls-files", "--stage"), index);
    });

    await check("a failed discard caused by an index lock preserves working content and index", async () => {
      const repo = api.getRepository(vscode.Uri.file(path.join(root, "discard")));
      const directory = repo.rootUri.fsPath;
      await write(directory, "main.go", "keep on failure\n");
      const node = await fileNode(repo, "working", "main.go");
      const index = git(directory, "ls-files", "--stage");
      const lock = path.join(directory, ".git", "index.lock");
      await fs.writeFile(lock, "deliberate test lock");
      try {
        await assert.rejects(completeQuickInput(vscode.commands.executeCommand("goReview.discard", node)));
        assert.equal(await fs.readFile(path.join(directory, "main.go"), "utf8"), "keep on failure\n");
        assert.equal(git(directory, "ls-files", "--stage"), index);
      } finally {
        await fs.unlink(lock);
      }
    });

    await check("commit cancellation makes no Git changes", async () => {
      const repo = await createRepository("commit", { "main.go": "one\n", "main_test.go": "test one\n" });
      const directory = repo.rootUri.fsPath;
      await write(directory, "main.go", "two\n");
      await write(directory, "main_test.go", "test two\n");
      await vscode.commands.executeCommand("goReview.stageAll", { repository: repo });
      const before = gitState(directory);
      const head = git(directory, "rev-parse", "HEAD");
      await commitFromInput(repo, "Cancel this commit", "cancel");
      assert.equal(git(directory, "rev-parse", "HEAD"), head);
      assert.deepEqual(gitState(directory), before);
    });

    await check("empty and whitespace-only commit messages cannot submit the index", async () => {
      const repo = api.getRepository(vscode.Uri.file(path.join(root, "commit")));
      const directory = repo.rootUri.fsPath;
      const before = gitState(directory);
      const head = git(directory, "rev-parse", "HEAD");
      for (const message of ["", "   "]) {
        await commitFromInput(repo, message, "invalid");
        assert.equal(git(directory, "rev-parse", "HEAD"), head);
        assert.deepEqual(gitState(directory), before);
      }
    });

    await check("commit submits the full index including hidden tests, leaving unstaged edits untouched", async () => {
      const repo = api.getRepository(vscode.Uri.file(path.join(root, "commit")));
      const directory = repo.rootUri.fsPath;
      await write(directory, "main.go", "three\n");
      await write(directory, "later.go", "not staged\n");
      const parent = git(directory, "rev-parse", "HEAD").trim();
      await commitFromInput(repo, "Commit staged snapshot");
      assert.equal(git(directory, "log", "-1", "--format=%s").trim(), "Commit staged snapshot");
      assert.equal(git(directory, "rev-parse", "HEAD^" ).trim(), parent);
      assert.equal(git(directory, "show", "HEAD:main.go"), "two\n");
      assert.equal(git(directory, "show", "HEAD:main_test.go"), "test two\n");
      assert.equal(await fs.readFile(path.join(directory, "main.go"), "utf8"), "three\n");
      assert.match(git(directory, "status", "--porcelain"), /\?\? later.go/);
      assert.equal(git(directory, "diff", "--cached"), "");
    });

    await check("failed commit hook preserves HEAD, index and the commit message", async () => {
      const repo = api.getRepository(vscode.Uri.file(path.join(root, "commit")));
      const directory = repo.rootUri.fsPath;
      await write(directory, "main.go", "four\n");
      await vscode.commands.executeCommand("goReview.stageAll", { repository: repo });
      await write(directory, ".git/hooks/pre-commit", "#!/bin/sh\necho deliberate-hook-failure >&2\nexit 1\n");
      await fs.chmod(path.join(directory, ".git/hooks/pre-commit"), 0o755);
      const before = gitState(directory);
      const head = git(directory, "rev-parse", "HEAD");
      await assert.rejects(commitFromInput(repo, "Keep this failed draft"));
      assert.equal(git(directory, "rev-parse", "HEAD"), head);
      assert.deepEqual(gitState(directory), before);
      assert.equal(repo.inputBox.value, "Keep this failed draft");
    });

    await check("only hidden tests remain operable through stage all and commit", async () => {
      const repo = await createRepository("tests-only", { "main_test.go": "test one\n" });
      const directory = repo.rootUri.fsPath;
      await write(directory, "main_test.go", "test two\n");
      await write(directory, "new_test.go", "new hidden test\n");
      const groups = await verifyGroups(directory, {});
      assert.ok(groups.some(group => group.total === 2 && group.files.length === 0));
      await vscode.commands.executeCommand("goReview.stageAll", { repository: repo });
      await commitFromInput(repo, "Commit hidden tests");
      assert.equal(git(directory, "show", "HEAD:new_test.go"), "new hidden test\n");
      assert.equal(git(directory, "status", "--porcelain"), "");
    });

    await check("empty index never auto-stages or commits even with Git smart commit enabled", async () => {
      const repo = await createRepository("empty-index", { "main.go": "before\n" });
      const directory = repo.rootUri.fsPath;
      await write(directory, "main.go", "after\n");
      await vscode.workspace.getConfiguration("git").update("enableSmartCommit", true, vscode.ConfigurationTarget.Workspace);
      const before = gitState(directory);
      const head = git(directory, "rev-parse", "HEAD");
      await vscode.commands.executeCommand("goReview.commit", { repository: repo });
      assert.equal(git(directory, "rev-parse", "HEAD"), head);
      assert.deepEqual(gitState(directory), before);
    });

    await check("stage all cannot silently resolve a hidden test merge conflict", async () => {
      const repo = await createRepository("conflict", { "main_test.go": "base\n" });
      const directory = repo.rootUri.fsPath;
      git(directory, "switch", "-c", "feature");
      await write(directory, "main_test.go", "feature\n");
      git(directory, "add", ".");
      git(directory, "commit", "-m", "Change test on feature");
      git(directory, "switch", "main");
      await write(directory, "main_test.go", "main\n");
      git(directory, "add", ".");
      git(directory, "commit", "-m", "Change test on main");
      assert.throws(() => git(directory, "merge", "feature"));
      await repo.status();
      const merge = getGroups(api, repo).find(group => group.group === "merge");
      assert.equal(merge.total, 1);
      assert.equal(merge.files.length, 0);
      const before = gitState(directory);
      await assert.rejects(vscode.commands.executeCommand("goReview.stageAll", { repository: repo }), /合并冲突/);
      assert.deepEqual(gitState(directory), before);
    });

    await check("Node test paths are filtered while test additions and deletions remain visible below", async () => {
      const repo = await createRepository("node-tests", {
        "src/main.ts": "production one\n", "src/main.test.ts": "test one\n",
        "src/feature.spec.js": "spec one\n", "__tests__/nested/helper.ts": "helper one\n",
        "tests/support.mts": "support one\n", "test/runtime.cjs": "runtime one\n",
        "contest.ts": "contest one\n"
      });
      const directory = repo.rootUri.fsPath;
      await write(directory, "src/main.test.ts", "test two\n");
      git(directory, "add", "src/main.test.ts");
      await write(directory, "src/main.test.ts", "test three\n");
      await write(directory, "src/main.ts", "production two\n");
      await write(directory, "src/feature.spec.js", "spec two\n");
      await write(directory, "__tests__/nested/helper.ts", "helper two\n");
      await write(directory, "test/runtime.cjs", "runtime two\n");
      await write(directory, "contest.ts", "contest two\n");
      await fs.unlink(path.join(directory, "tests/support.mts"));
      await write(directory, "client.test.tsx", "tsx test\n");
      await write(directory, "client.spec.cts", "cts spec\n");
      await write(directory, "test-request.mjs", "mjs test\n");
      await verifyGroups(directory, { working: {
        "src/main.ts": ["production one\n", "production two\n"],
        "contest.ts": ["contest one\n", "contest two\n"]
      }});
      await verifyGroups(directory, {
        index: { "src/main.test.ts": ["test one\n", "test two\n"] },
        working: {
          "src/main.test.ts": ["test two\n", "test three\n"],
          "src/feature.spec.js": ["spec one\n", "spec two\n"],
          "__tests__/nested/helper.ts": ["helper one\n", "helper two\n"],
          "test/runtime.cjs": ["runtime one\n", "runtime two\n"],
          "tests/support.mts": ["support one\n", undefined],
          "client.test.tsx": [undefined, "tsx test\n"],
          "client.spec.cts": [undefined, "cts spec\n"],
          "test-request.mjs": [undefined, "mjs test\n"]
        }
      }, true);
    });

    await check("main-view stage all and commit still include hidden Node tests", async () => {
      const repo = api.getRepository(vscode.Uri.file(path.join(root, "node-tests")));
      const directory = repo.rootUri.fsPath;
      await vscode.commands.executeCommand("goReview.stageAll", { repository: repo });
      assert.equal(git(directory, "show", ":src/main.test.ts"), "test three\n");
      assert.equal(git(directory, "show", ":client.spec.cts"), "cts spec\n");
      const testGroup = getGroups(api, repo, true).find(group => group.group === "index");
      assert.equal(testGroup.files.length, 8);
      await commitFromInput(repo, "Commit Node test coverage");
      assert.equal(git(directory, "show", "HEAD:src/main.test.ts"), "test three\n");
      assert.equal(git(directory, "show", "HEAD:client.spec.cts"), "cts spec\n");
      assert.equal(git(directory, "status", "--porcelain"), "");
    });

    await check("each added language only filters its own test paths when enabled", async () => {
      const repo = await createRepository("language-filters", { "README.md": "Mixed-language repository\n" });
      const directory = repo.rootUri.fsPath;
      const config = vscode.workspace.getConfiguration("goReview.testFilter", repo.rootUri);
      const target = vscode.ConfigurationTarget.Workspace;
      const testPaths = {
        python: ["test_api.py", "pkg/worker_test.py"],
        java: ["app/src/test/java/ClientTest.java", "src/androidTest/java/DeviceTest.java"],
        kotlin: ["src/test/kotlin/AuthTest.kt", "shared/src/commonTest/kotlin/AuthTest.kt", "src/jvmTest/kotlin/ClockTest.kt"],
        cSharp: ["App.Tests/UnitTest1.cs", "tests/Fixture.cs", "ServiceTest.cs", "modules/ClientTests.cs"],
        rust: ["tests/cli.rs", "crates/runner/tests/support/mod.rs"],
        swift: ["swift-package/Tests/LibraryTests/LibrarySpec.swift", "AppUITests/AppLaunch.swift"]
      };
      const unmatchedPaths = [
        "tests/helpers.py", "test_api.py.bak", "app/src/main/java/TestSupport.java", "src/test/resources/data.json",
        "shared/src/commonMain/kotlin/Auth.kt", "src/Service.cs", "App.Tests/settings.json", "src/lib.rs",
        "tests/fixture.toml", "Sources/AppTestsSupport.swift", "swift-package/Tests/config.json"
      ];
      const allPaths = [...Object.values(testPaths).flat(), ...unmatchedPaths];
      for (const file of allPaths) {
        await write(directory, file, file === "src/lib.rs" ? "#[cfg(test)] mod tests {}\n" : "fixture\n");
      }
      await repo.status();
      const before = gitState(directory);
      const viewPaths = testsOnly => new Set(getGroups(api, repo, testsOnly).flatMap(group => group.files.map(file =>
        path.relative(directory, file.uri.fsPath).split(path.sep).join("/"))));
      assert.deepEqual(viewPaths(true), new Set());
      assert.deepEqual(viewPaths(false), new Set(allPaths));

      for (const [language, expected] of Object.entries(testPaths)) {
        assert.equal(config.inspect(language).defaultValue, false, language);
        try {
          await config.update(language, true, target);
          assert.deepEqual(viewPaths(true), new Set(expected), language);
          assert.deepEqual(viewPaths(false), new Set(allPaths.filter(file => !expected.includes(file))), language);
        } finally {
          await config.update(language, undefined, target);
        }
      }
      assert.deepEqual(gitState(directory), before);
    });

  } finally {
    await fs.writeFile(path.join(root, "results.json"), JSON.stringify({
      vscode: vscode.version,
      passed: results
    }, null, 2));
  }
};
