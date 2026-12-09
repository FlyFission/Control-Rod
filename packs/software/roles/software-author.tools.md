# Tools for software authoring. Pre-check runs never receive any network line.
Read
Write
Edit
Glob
Grep
Bash(git:*)
Bash(pnpm:*)
Bash(npm:*)
Bash(node:*)
Bash(python3:*)
Bash(cargo:*)
Bash(go:*)
# File and formatting commands. They add nothing the sandbox does not already grant:
# reads, writes and network stay confined by the command sandbox, not by this list.
Bash(ls:*)
Bash(cat:*)
Bash(head:*)
Bash(tail:*)
Bash(wc:*)
Bash(mkdir:*)
Bash(cp:*)
Bash(mv:*)
Bash(rm:*)
Bash(touch:*)
Bash(diff:*)
Bash(sort:*)
Bash(uniq:*)
Bash(find:*)
Bash(grep:*)
Bash(sed:*)
Bash(awk:*)
Bash(gofmt:*)
Bash(rustfmt:*)
Bash(tsc:*)
Bash(vitest:*)
Bash(turbo:*)
Bash(make:*)
