import { posix, relative, sep } from "node:path";
import { workspace, type Uri } from "vscode";

export const TEST_PREVIEW_SCHEME = "go-review-test";

const languagePatterns = {
  python: ["**/test_*.py", "**/*_test.py"],
  java: ["**/src/{test,androidTest}/**/*.java"],
  kotlin: ["**/src/{test,*Test}/**/*.kt"],
  cSharp: ["**/*{Test,Tests}.cs", "**/{tests,*Tests}/**/*.cs"],
  rust: ["**/tests/**/*.rs"],
  swift: ["**/*Tests/**/*.swift"]
};

export function readOnlyTestUri(uri: Uri): Uri {
  return uri.with({ scheme: TEST_PREVIEW_SCHEME, query: uri.toString() });
}

export function createTestFileFilter(root: Uri): (uri: Uri) => boolean {
  const config = workspace.getConfiguration("goReview.testFilter", root);
  const go = config.get("go") !== false;
  const node = config.get("node") !== false;
  const patterns = Object.entries(languagePatterns)
    .flatMap(([language, rules]) => config.get(language) === true ? rules : []);
  const customPatterns = config.get<unknown>("customPatterns");
  if (Array.isArray(customPatterns)) {
    patterns.push(...customPatterns.filter((pattern): pattern is string => typeof pattern === "string" && pattern.trim() !== ""));
  }

  return uri => {
    const path = relative(root.fsPath, uri.fsPath).split(sep).join("/");
    return (go && path.endsWith("_test.go"))
      || (node && isNodeTestFile(path))
      || patterns.some(pattern => posix.matchesGlob(path, pattern));
  };
}

function isNodeTestFile(path: string): boolean {
  if (!/\.(?:[cm]?[jt]s|[jt]sx)$/.test(path)) {
    return false;
  }

  const name = path.slice(path.lastIndexOf("/") + 1);
  return /(?:^|\/)(?:__tests__|test|tests)\//.test(path)
    || /(?:^|\.)(?:test|spec)\.(?:[cm]?[jt]s|[jt]sx)$/.test(name)
    || name.startsWith("test-");
}
