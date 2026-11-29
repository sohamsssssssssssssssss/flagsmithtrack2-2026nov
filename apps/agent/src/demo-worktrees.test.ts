import { expect, it } from "vitest";
import { fixWorktreePaths } from "../../../scripts/demo-worktrees.mjs";

it("finds checked-out fix branches without git branch markers or path splitting", () => {
  const list = [
    ["worktree /Users/example/flagsmith track2", "HEAD main", "branch refs/heads/demo"],
    ["worktree /Users/example/flagsmith track2/.blast/sandboxes/1", "HEAD fix", "branch refs/heads/blast/fix-1"],
    ['worktree /tmp/fix "with quotes" ', "HEAD fix", "branch refs/heads/blast/fix-2", "prunable gitdir file points to non-existent location"],
    ["worktree /tmp/detached", "HEAD fix", "detached"],
    ["worktree /tmp/unrelated", "HEAD fix", "branch refs/heads/archive/blast/fix-3"],
  ].map((record) => record.join("\0")).join("\0\0") + "\0\0";
  expect(fixWorktreePaths(list)).toEqual([
    "/Users/example/flagsmith track2/.blast/sandboxes/1",
    '/tmp/fix "with quotes" ',
  ]);
  expect(fixWorktreePaths("")).toEqual([]);
});
