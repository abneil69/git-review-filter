import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { API, Repository } from "./git";

const runGit = promisify(execFile);

export async function unstage(git: API, repository: Repository, paths: string[]): Promise<void> {
  if (repository.state.HEAD?.commit) {
    await repository.revert(paths);
    return;
  }

  if (repository.state.indexChanges.length === 0) {
    return;
  }

  // The Git API omits -f for unborn branches, so it fails on partially staged additions.
  // --cached removes only index entries and keeps every working file intact.
  await runGit(git.git.path, ["rm", "--cached", "-r", "-f", "--", ...(paths.length ? paths : ["."])], {
    cwd: repository.rootUri.fsPath
  });
  await repository.status();
}
