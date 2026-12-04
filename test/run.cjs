const { execFileSync } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { runTests, downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath } = require("@vscode/test-electron");

async function main() {
  const project = path.resolve(__dirname, "..");
  const { name, publisher } = require(path.join(project, "package.json"));
  const date = new Date().toISOString().slice(0, 10);
  const artifacts = `/private/tmp/codex-${date}-vscode-go-review`;
  await fs.mkdir(artifacts, { recursive: true });
  const run = await fs.mkdtemp(path.join(artifacts, "integration-"));
  const extension = path.join(run, "extension");
  await fs.mkdir(extension);

  // Run the driver separately so the installed release is tested unchanged.
  await fs.writeFile(path.join(extension, "package.json"), JSON.stringify({
    name: "go-review-test-driver",
    publisher: "go-review-fixture",
    version: "0.0.0",
    engines: { vscode: "^1.146.0" },
    main: "./test/integration.cjs"
  }));
  await fs.cp(__dirname, path.join(extension, "test"), { recursive: true });

  const repository = path.join(run, "repository");
  await fs.mkdir(repository);
  execFileSync("git", ["init", "-b", "main", repository]);
  const workspace = path.join(run, "review.code-workspace");
  await fs.writeFile(workspace, JSON.stringify({
    folders: [{ path: repository }],
    settings: {
      "git.untrackedChanges": "separate",
      "git.autofetch": false,
      "git.openRepositoryInParentFolders": "never",
      "chat.disableAIFeatures": true,
      "workbench.startupEditor": "none",
      "window.restoreWindows": "none",
      "telemetry.telemetryLevel": "off",
      "update.mode": "none",
      "extensions.autoCheckUpdates": false,
      "extensions.autoUpdate": false
    }
  }));

  let executable = process.env.VSCODE_EXECUTABLE_PATH;
  if (!executable && os.platform() === "darwin") {
    const installed = "/Applications/Visual Studio Code.app/Contents/MacOS/Code";
    try {
      await fs.access(installed);
      executable = installed;
    } catch {
      // Fall through to the official test runner's download on machines without VS Code.
    }
  }
  executable ??= await downloadAndUnzipVSCode({ cachePath: path.join(artifacts, "vscode") });

  console.log(`Integration artifacts: ${run}`);
  const vsix = path.join(run, "go-review.vsix");
  execFileSync(process.execPath, [
    require.resolve("@vscode/vsce/vsce"),
    "package", "--no-dependencies", "--allow-missing-repository", "--out", vsix
  ], { cwd: project, stdio: "inherit" });
  const [cli, ...cliArgs] = resolveCliArgsFromVSCodeExecutablePath(executable, { reuseMachineInstall: true });
  execFileSync(cli, [
    ...cliArgs,
    "--user-data-dir", path.join(run, "user-data"),
    "--extensions-dir", path.join(run, "extensions"),
    "--install-extension", vsix
  ], { stdio: "inherit" });

  await runTests({
    vscodeExecutablePath: executable,
    extensionDevelopmentPath: extension,
    extensionTestsPath: path.join(extension, "test", "integration.cjs"),
    extensionTestsEnv: { GO_REVIEW_TEST_ROOT: run, GO_REVIEW_EXTENSION_ID: `${publisher}.${name}` },
    launchArgs: [
      workspace,
      "--user-data-dir", path.join(run, "user-data"),
      "--extensions-dir", path.join(run, "extensions"),
      "--disable-workspace-trust",
      "--log", "error",
      "--skip-welcome",
      "--skip-release-notes"
    ]
  });
  console.log(await fs.readFile(path.join(run, "results.json"), "utf8"));
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
