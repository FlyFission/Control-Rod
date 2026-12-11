# Control Rod card prompt for bash (3.2 and newer): one line, in colour: the card's branch (shortened),
# a marker when the folder has changes, ahead or behind, and the last command's exit code only when it
# was not 0.
#
# How it stays fast: one `git status` per prompt, with a 0.4 s watchdog. When it does not answer in time
# the branch from the last answer is shown with a "…" and no changes marker, rather than making the
# prompt wait. (bash cannot redraw a prompt later, so unlike the zsh prompt this one is not asynchronous.)
#
# Branch names are untrusted text. They reach PS1 only through _cr_clean, which keeps letters, digits
# and . _ / + @ - and turns everything else (including $ ` \ ! and control characters) into ?, so PS1's
# expansions cannot run anything.

_cr_clean() { _cr_r=${1//[^[:alnum:]._\/+@-]/?}; }

_cr_short() {
  _cr_clean "$1"
  local b=${_cr_r#cr/}
  local re='^(.*)-([0-9a-f]{6})$'
  if [ ${#b} -gt 24 ]; then
    if [[ $b =~ $re ]]; then b="${BASH_REMATCH[1]:0:14}…${BASH_REMATCH[2]}"; else b="${b:0:12}…${b: -9}"; fi
  fi
  _cr_r=$b
}

_cr_branch='' _cr_gone=0 _cr_last=''

_cr_prompt() {
  local rc=$?
  if [ "$_cr_gone" = 1 ]; then return $rc; fi
  # Someone else changed the prompt since this one set it: it is theirs from now on.
  if [ -n "$_cr_last" ] && [ "$PS1" != "$_cr_last" ]; then _cr_gone=1; return $rc; fi
  local out line head='' oid='' n=0 a=0 b=0 grc=0 slow=''
  out=$( {
    if [ -n "$_cr_gitdir" ] && { [ "$PWD" = "$_cr_root" ] || [[ $PWD == "$_cr_root"/* ]]; }; then
      # In the card's folder: the Git folder read when the shell started (see bashrc), not .git now.
      command git --git-dir="$_cr_gitdir" --work-tree="$_cr_root" --no-optional-locks -c core.fsmonitor=false status --porcelain=v2 --branch 2>/dev/null &
    else
      command git --no-optional-locks -c core.fsmonitor=false status --porcelain=v2 --branch 2>/dev/null &
    fi
    gp=$!
    ( sleep 0.4; kill $gp ) >/dev/null 2>&1 &
    wp=$!
    wait $gp 2>/dev/null
    r=$?
    kill $wp 2>/dev/null
    echo "#rc $r"
  } )
  while IFS= read -r line; do
    case $line in
      '# branch.oid '*) oid=${line#'# branch.oid '} ;;
      '# branch.head '*) head=${line#'# branch.head '} ;;
      '# branch.ab '*)
        line=${line#'# branch.ab +'}; a=${line%% *}; b=${line##*-}
        case $a$b in *[!0-9]*) a=0 b=0 ;; esac ;;
      '#rc '*) grc=${line#'#rc '} ;;
      [12u\?]\ *) n=$((n + 1)) ;;
    esac
  done <<EOT
$out
EOT
  case $grc in
    0) [ "$head" = '(detached)' ] && head=${oid:0:7}; _cr_branch=$head ;;
    128|127) _cr_branch=''; n=0 a=0 b=0 ;;
    *) slow=1; n=0 a=0 b=0 ;;
  esac
  local seg='' esc=$'\033'
  if [ -n "$_cr_branch" ]; then
    _cr_short "$_cr_branch"
    seg="\\[${esc}[36m\\]$_cr_r\\[${esc}[0m\\]"
    [ -n "$slow" ] && seg="$seg\\[${esc}[90m\\]…\\[${esc}[0m\\]"
    [ "$n" -gt 0 ] && seg="$seg \\[${esc}[33m\\]●\\[${esc}[0m\\]"
    [ "$a" -gt 0 ] && seg="$seg \\[${esc}[90m\\]↑$a\\[${esc}[0m\\]"
    [ "$b" -gt 0 ] && seg="$seg \\[${esc}[90m\\]↓$b\\[${esc}[0m\\]"
    seg="$seg "
  else
    seg="\\[${esc}[36m\\]\\W\\[${esc}[0m\\] "
  fi
  local fail='' mark
  [ "$rc" -ne 0 ] && fail="\\[${esc}[31m\\]✗$rc\\[${esc}[0m\\] "
  if [ "$rc" -ne 0 ]; then mark="\\[${esc}[31m\\]❯\\[${esc}[0m\\] "; else mark="\\[${esc}[32m\\]❯\\[${esc}[0m\\] "; fi
  PS1="$fail$seg$mark"
  _cr_last=$PS1
  return $rc
}

_cr_has_own_prompt() {
  [ "$PS1" != "$_cr_base_ps1" ] && return 0
  case "${PROMPT_COMMAND-}" in
    *starship*|*_omp_*|*oh-my-posh*|*powerline*|*__posh_git*|*_lp_*|*liquidprompt*) return 0 ;;
  esac
  [ -n "${STARSHIP_SHELL-}${POSH_THEME-}${POSH_SHELL-}${_LP_ENABLED-}${POWERLINE_BASH_CONTINUATION-}" ] && return 0
  return 1
}

_cr_install() {
  case $- in *i*) ;; *) return ;; esac
  _cr_has_own_prompt && return
  # First in PROMPT_COMMAND, so the exit code it reads is the command's own.
  if [[ $(declare -p PROMPT_COMMAND 2>/dev/null) == "declare -a"* ]]; then
    PROMPT_COMMAND=(_cr_prompt "${PROMPT_COMMAND[@]}")
  else
    PROMPT_COMMAND="_cr_prompt${PROMPT_COMMAND:+;$PROMPT_COMMAND}"
  fi
}

# Command marks: invisible OSC 133 marks around each command (the shell-integration marks many terminals
# read): A where a prompt starts, C where the command's output starts (from PS0, or a DEBUG trap before bash 4.4),
# D;<exit code> where it ended. The card terminal uses them for each command's exit code and time,
# jumping between commands, and copying the last command's output; it counts a command only once its C
# arrived, so an empty Enter is not one. They go in whatever the prompt is, the person's own included,
# and print nothing visible. First in PROMPT_COMMAND, so the exit code it reads is the command's own.
_cr_mark_started=0

_cr_mark() {
  local rc=$?
  _cr_mark_armed=
  [ "$_cr_mark_started" = 1 ] && printf '\033]133;D;%s\007' "$rc"
  _cr_mark_started=1
  printf '\033]133;A\007'
  return $rc
}

# bash before 4.4 has no PS0 (macOS's own bash is 3.2): C comes from a DEBUG trap instead, once, before
# the first command after a prompt. The last entry in PROMPT_COMMAND arms it and _cr_mark (the first)
# disarms it, so the prompt's own commands never count as one. Used only when no DEBUG trap is set. A
# command that is only a subshell, `( ... )`, fires no trap, so it is not counted.
_cr_mark_armed=

_cr_mark_arm() { _cr_mark_armed=1; }

_cr_mark_preexec() {
  [ -n "$_cr_mark_armed" ] || return 0
  case $BASH_COMMAND in _cr_mark*) return 0 ;; esac
  _cr_mark_armed=
  printf '\033]133;C\007'
}

_cr_marks_install() {
  case $- in *i*) ;; *) return ;; esac
  [ "${TERM-}" = dumb ] && return
  [ -n "${_cr_marks_on-}" ] && return
  _cr_marks_on=1
  if [[ $(declare -p PROMPT_COMMAND 2>/dev/null) == "declare -a"* ]]; then
    PROMPT_COMMAND=(_cr_mark "${PROMPT_COMMAND[@]}")
  else
    PROMPT_COMMAND="_cr_mark${PROMPT_COMMAND:+;$PROMPT_COMMAND}"
  fi
  if (( BASH_VERSINFO[0] > 4 || (BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] >= 4) )); then
    PS0="${PS0-}"$'\033]133;C\007'
  elif [ -z "$(trap -p DEBUG)" ]; then
    PROMPT_COMMAND="${PROMPT_COMMAND:+$PROMPT_COMMAND;}_cr_mark_arm"
    trap '_cr_mark_preexec' DEBUG
  fi
}
