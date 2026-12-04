import type { Uri } from "vscode";
import { Status, type API, type Change, type Repository } from "./git";
import { createTestFileFilter } from "./testFiles";

export type ChangeGroup = "index" | "working" | "merge";

export interface ReviewFile {
  readonly kind: "file";
  readonly repository: Repository;
  readonly group: ChangeGroup;
  readonly change: Change;
  readonly uri: Uri;
  readonly original: Uri;
  readonly modified: Uri;
}

export interface ReviewGroup {
  readonly kind: "group";
  readonly repository: Repository;
  readonly group: ChangeGroup;
  readonly label: string;
  readonly total: number;
  readonly files: ReviewFile[];
}

export function getGroups(git: API, repository: Repository, testsOnly = false): ReviewGroup[] {
  const isTestFile = createTestFileFilter(repository.rootUri);
  const groups: { group: ChangeGroup; label: string; changes: Change[] }[] = [
    { group: "merge", label: "合并更改", changes: repository.state.mergeChanges },
    { group: "index", label: "已暂存的更改", changes: repository.state.indexChanges },
    {
      group: "working",
      label: "更改",
      changes: [...repository.state.workingTreeChanges, ...repository.state.untrackedChanges]
    }
  ];

  return groups.filter(group => group.changes.length > 0).map(({ group, label, changes }): ReviewGroup => {
    const files = changes
      .filter(change => isTestFile(change.uri) === testsOnly)
      .map(change => {
        const empty = change.uri.with({ scheme: "go-review-empty" });
        let original = empty;
        let modified = change.uri;

        if (group === "index") {
          if (change.status !== Status.INDEX_ADDED && change.status !== Status.INDEX_COPIED) {
            original = git.toGitUri(change.originalUri, "HEAD");
          }
          modified = change.status === Status.INDEX_DELETED ? empty : git.toGitUri(change.uri, "");
        } else if (group === "working") {
          if (change.status !== Status.UNTRACKED && change.status !== Status.INTENT_TO_ADD) {
            original = git.toGitUri(change.uri, "");
          }
          if (change.status === Status.INTENT_TO_RENAME) {
            original = git.toGitUri(change.originalUri, "HEAD");
          }
          if (change.status === Status.DELETED) {
            modified = empty;
          }
        } else if (change.status !== Status.BOTH_ADDED) {
          original = git.toGitUri(change.uri, ":1");
          if (change.status === Status.BOTH_DELETED) {
            modified = empty;
          }
        }

        return { kind: "file" as const, repository, group, change, uri: change.uri, original, modified };
      })
      .sort((left, right) => left.uri.path.localeCompare(right.uri.path));
    return { kind: "group", repository, group, label, total: testsOnly ? files.length : changes.length, files };
  }).filter(group => !testsOnly || group.files.length > 0);
}
