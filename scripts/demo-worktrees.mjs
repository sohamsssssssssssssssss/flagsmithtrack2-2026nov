// Parse git worktree list --porcelain -z so spaces and quotes in paths stay literal.
export function fixWorktreePaths(list) {
  return list.split("\0\0").flatMap((record) => {
    const fields = record.split("\0");
    const path = fields[0];
    return path?.startsWith("worktree ") && fields.some((field) => field.startsWith("branch refs/heads/blast/fix-"))
      ? [path.slice("worktree ".length)] : [];
  });
}
