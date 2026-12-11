# Control Rod card prompt for zsh: one line, in colour: the card's branch (shortened), a marker when the
# folder has changes, how far it is ahead of or behind its upstream, and the last command's exit code
# only when it was not 0. No user, host or long path.
#
# How it stays fast: the prompt is drawn at once from the last answer (nothing yet on the very first one). One `git status` then runs in the
# background (zle -F), with a 2 s watchdog, and the prompt is redrawn when it answers. It never blocks
# typing, and a huge repository only makes the marker arrive later.
#
# Branch names are untrusted text. They reach the prompt only through _cr_clean, which keeps letters,
# digits and . _ / + @ - and turns everything else (including $ ` \ % { } and control characters) into ?,
# so neither prompt_subst nor the prompt's own % escapes can run anything.

# The text, made safe for the prompt: sets REPLY.
_cr_clean() { emulate -L zsh; REPLY=${1//[^A-Za-z0-9._\/+@-]/\?} }

# The branch as shown: no "cr/" prefix, and a long name cut to its start plus the card's short id.
_cr_short() {
  emulate -L zsh
  _cr_clean $1
  local b=${REPLY#cr/}
  if (( ${#b} > 24 )) && [[ $b =~ '^(.*)-([0-9a-f]{6})$' ]]; then
    b="${match[1][1,14]}…${match[2]}"
  elif (( ${#b} > 24 )); then
    b="${b[1,12]}…${b[-9,-1]}"
  fi
  REPLY=$b
}

typeset -g _cr_branch='' _cr_dirty=0 _cr_ahead=0 _cr_behind=0 _cr_slow=0 _cr_fd='' _cr_last='' _cr_gone=0 _cr_known=0

# Draws the prompt from what is known now.
_cr_build() {
  emulate -L zsh
  local seg=''
  if [[ -n $_cr_branch ]]; then
    _cr_short $_cr_branch
    seg="%F{6}${REPLY}%f"
    (( _cr_slow )) && seg+="%F{244}…%f"
    (( _cr_dirty )) && seg+=" %F{3}●%f"
    (( _cr_ahead )) && seg+=" %F{244}↑${_cr_ahead}%f"
    (( _cr_behind )) && seg+=" %F{244}↓${_cr_behind}%f"
    seg+=" "
  elif (( _cr_known )); then
    seg="%F{6}%1~%f "   # not a git folder
  fi
  local dir=''
  [[ $PWD != "$_cr_root" && -n $_cr_branch ]] && dir="%F{244}%1~%f "
  PROMPT="%(?..%F{1}✗%?%f )${seg}${dir}%(?.%F{2}.%F{1})❯%f "
  _cr_last=$PROMPT
}

# What `git status --porcelain=v2 --branch` says, in the background; "#rc N" at the end tells how it ended.
_cr_job() {
  emulate -L zsh
  if [[ -n $_cr_gitdir && ( $PWD == "$_cr_root" || $PWD == "$_cr_root"/* ) ]]; then
    # In the card's folder: the Git folder read when the shell started (see zshenv), not .git now.
    command git --git-dir="$_cr_gitdir" --work-tree="$_cr_root" --no-optional-locks -c core.fsmonitor=false status --porcelain=v2 --branch 2>/dev/null &
  else
    command git --no-optional-locks -c core.fsmonitor=false status --porcelain=v2 --branch 2>/dev/null &
  fi
  local gp=$!
  ( sleep 2; kill $gp ) >/dev/null 2>&1 &
  local wp=$!
  wait $gp 2>/dev/null
  local rc=$?
  kill $wp 2>/dev/null
  print -r -- "#rc $rc"
}

_cr_apply() {
  emulate -L zsh
  local data=$1 line oid='' head='' rc=0 n=0 ab_a=0 ab_b=0
  for line in "${(@f)data}"; do
    case $line in
      '# branch.oid '*) oid=${line#'# branch.oid '} ;;
      '# branch.head '*) head=${line#'# branch.head '} ;;
      '# branch.ab '*) [[ $line =~ '^# branch.ab \+([0-9]+) -([0-9]+)$' ]] && { ab_a=$match[1]; ab_b=$match[2]; } ;;
      '#rc '*) rc=${line#'#rc '} ;;
      [12u?]\ *) (( n++ )) ;;
    esac
  done
  if [[ $rc == 128 || $rc == 127 ]]; then
    _cr_branch='' _cr_dirty=0 _cr_ahead=0 _cr_behind=0 _cr_slow=0 _cr_known=1
  elif [[ $rc != 0 ]]; then
    _cr_slow=1   # watchdog or failure: keep what was known, and say it is stale
  else
    [[ $head == '(detached)' ]] && head=${oid[1,7]}
    _cr_branch=$head _cr_dirty=$(( n > 0 )) _cr_ahead=$ab_a _cr_behind=$ab_b _cr_slow=0 _cr_known=1
  fi
}

typeset -g _cr_buf=''

# Takes in whatever the background job has written so far, without ever waiting. Returns 0 when the answer
# is complete (its "#rc N" last line has arrived, or the job ended) and has been applied; 1 when it is not
# complete yet (nothing is parsed from a half-written answer).
_cr_drain() {
  emulate -L zsh
  [[ -n $_cr_fd ]] || return 1
  zmodload zsh/system 2>/dev/null || return 1
  local chunk st fin=0
  while true; do
    sysread -i $_cr_fd -t 0 chunk 2>/dev/null
    st=$?
    (( st == 0 )) || break
    _cr_buf+=$chunk
  done
  # 4: nothing more right now. The answer is complete once its last line "#rc N" has arrived, or when the
  # stream has ended (5) or failed.
  [[ $_cr_buf == (|*$'\n')'#rc '<->$'\n' ]] && fin=1
  (( st == 4 && ! fin )) && return 1
  # A stream that ended without the last line (the job was killed): count it as a failed answer.
  (( fin )) || _cr_buf+=$'\n#rc 1\n'
  zle -F $_cr_fd 2>/dev/null
  exec {_cr_fd}<&-
  _cr_fd=''
  local data=$_cr_buf
  _cr_buf=''
  (( _cr_gone )) || _cr_apply "$data"
  return 0
}

# The line editor is idle and the job's answer arrived: take it up and redraw.
_cr_on_answer() {
  emulate -L zsh
  _cr_drain || return 0
  (( _cr_gone )) && return
  if [[ $PROMPT == "$_cr_last" ]]; then
    _cr_build
    zle && zle reset-prompt
  fi
}

_cr_precmd() {
  emulate -L zsh
  # Someone else changed the prompt since this one set it: it is theirs from now on.
  if [[ $PROMPT != "$_cr_last" ]]; then _cr_off; return; fi
  # An answer that finished while a command ran is taken up now, so this prompt is not a command behind.
  _cr_drain
  _cr_build
  if [[ -z $_cr_fd ]]; then
    _cr_buf=''
    exec {_cr_fd}< <(_cr_job)
    zle -F $_cr_fd _cr_on_answer
  fi
}

_cr_off() {
  emulate -L zsh
  _cr_gone=1
  add-zsh-hook -d precmd _cr_precmd 2>/dev/null
  if [[ -n $_cr_fd ]]; then zle -F $_cr_fd 2>/dev/null; exec {_cr_fd}<&-; _cr_fd=''; fi
}

# Whether the person's own files already brought a prompt: a changed PROMPT or RPROMPT (every framework
# does this), or one of the known frameworks' functions or variables.
_cr_has_own_prompt() {
  emulate -L zsh
  [[ $PROMPT != "$_cr_base_prompt" ]] && return 0
  [[ ${RPROMPT-} != "$_cr_base_rprompt" ]] && return 0
  [[ -n ${prompt_theme-} ]] && return 0
  [[ -n ${ZSH_THEME-}${POWERLEVEL9K_MODE-}${STARSHIP_SHELL-}${SPACESHIP_VERSION-}${POSH_THEME-}${POSH_SHELL-}${P9K_VERSION-} ]] && return 0
  local f
  for f in ${(k)functions}; do
    case $f in
      prompt_*_setup|prompt_*_precmd|starship_*|_omp_*|_p9k_*|p10k|spaceship_*|_pure_*|prompt_pure_*) return 0 ;;
    esac
  done
  return 1
}

_cr_install() {
  emulate -L zsh
  # Anything but a real terminal session, or an old zsh without what this needs: leave it alone.
  [[ -o interactive ]] || return
  autoload -Uz add-zsh-hook 2>/dev/null || return
  _cr_has_own_prompt && return
  _cr_build
  add-zsh-hook precmd _cr_precmd
}

# Command marks: invisible OSC 133 marks around each command (the shell-integration marks many terminals
# read): A where a prompt starts, C where the command's output starts, D;<exit code> where it ended. The
# card terminal uses them for each command's exit code and time, jumping between commands, and copying
# the last command's output. They go in whatever the prompt is, the person's own included, and print
# nothing visible. The first hook in precmd, so the exit code it reads is the command's own.
_cr_mark_precmd() {
  local rc=$?
  (( _cr_mark_started )) && builtin print -n -- "\e]133;D;${rc}\a"
  typeset -g _cr_mark_started=1
  builtin print -n -- "\e]133;A\a"
  return $rc
}

_cr_mark_preexec() { builtin print -n -- "\e]133;C\a" }

_cr_marks_install() {
  emulate -L zsh
  [[ -o interactive ]] || return
  [[ $TERM == dumb ]] && return
  autoload -Uz add-zsh-hook 2>/dev/null || return
  (( ${+_cr_marks_on} )) && return
  typeset -g _cr_marks_on=1 _cr_mark_started=0
  precmd_functions=(_cr_mark_precmd ${precmd_functions:#_cr_mark_precmd})
  add-zsh-hook preexec _cr_mark_preexec
}
