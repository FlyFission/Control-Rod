package tui

import (
	"crypto/sha256"
	"fmt"
	"reflect"
	"regexp"
	"strconv"
	"strings"
)

func chatModelTag(name string) string {
	return strings.TrimSuffix(strings.ToLower(strings.TrimSpace(name)), ":latest")
}

func (c ChatState) onOpinion() bool {
	return len(c.Turns) > 0 && c.Turns[len(c.Turns)-1].ChallengeOf != ""
}

func samePassages(a, b []ChatCitation) bool {
	// Quick has no source events, but the read endpoint returns [].
	return (len(a) == 0 && len(b) == 0) || reflect.DeepEqual(a, b)
}

// Refuse a preview if the terminal would hide part of its input.
func visibleScope(text string) bool {
	if strings.TrimSpace(text) == "" {
		return false
	}
	for _, r := range text {
		if r != '\n' && !plainRune(r) {
			return false
		}
	}
	return true
}

func (t ChatTurn) soloAnswer() bool {
	return !t.Lookup && t.Seats == nil && t.Depth != "council" && t.Model != "" &&
		t.Model == strings.TrimSpace(t.Model) && chatText(t.Model) == t.Model &&
		t.Model != "TSV lookup" && t.Model != "Source check"
}

func (c *ChatState) compare() {
	c.dialog("Compare", "No linked second opinion here. Open its branch in /threads.")
	if !c.Binding.paired() || c.Revoked || c.Demo || c.Loading || c.ThreadID == "" {
		return
	}
	for i := len(c.Turns) - 1; i >= 0; i-- {
		second := c.Turns[i]
		if second.ChallengeOf == "" {
			continue
		}
		first := second.original
		if first == nil || second.opinionThread != c.ThreadID || first.TurnID != second.ChallengeOf || first.TurnID == second.TurnID ||
			first.Question != second.Question || !visibleScope(first.Question) ||
			!first.soloAnswer() || !second.soloAnswer() || chatModelTag(first.Model) == chatModelTag(second.Model) {
			c.Info = "Comparison unavailable. Check the linked answers with /refresh."
			return
		}
		var b strings.Builder
		if first.Destinations != nil || second.Destinations != nil {
			if len(first.Destinations) != 1 || len(second.Destinations) != 1 || first.Destinations[0] != first.Model || second.Destinations[0] != second.Model || !validProviders([]string{first.Model, second.Model}) {
				c.Info = "Comparison unavailable. Check the saved providers with /refresh."
				return
			}
			b.WriteString("Two subscription providers. Both can make the same mistake.\n")
		} else {
			b.WriteString("Two answers, shared local runtime. Both can make the same mistake.\n")
		}
		complete := first.State == "completed" && second.State == "completed" && strings.TrimSpace(first.Answer) != "" && strings.TrimSpace(second.Answer) != ""
		if !complete {
			b.WriteString("Incomplete answers. Citation comparison unavailable.\n")
		} else {
			if first.Depth != second.Depth || !first.frozenScope() || !samePassages(first.Citations, second.Citations) {
				c.Info = "Comparison unavailable. Check the saved passages with /refresh."
				return
			}
			writeUsage(&b, *first, second)
		}
		fmt.Fprintf(&b, "Question · %s\nOriginal · %s · %s\n%s\nSecond opinion · %s · %s\n%s", first.Question, first.Model, first.State, first.Answer, second.Model, second.State, second.Answer)
		if complete {
			writePassages(&b, first.Citations)
		}
		c.Info = b.String()
		return
	}
}

var references = regexp.MustCompile(`\[[0-9]+\]`)

var passageLine = regexp.MustCompile(`^L[1-9][0-9]*$`)
var contentDigest = regexp.MustCompile(`^[a-f0-9]{64}$`)

func (t ChatTurn) frozenScope() bool {
	if t.Depth == "quick" {
		return len(t.Citations) == 0
	}
	if (t.Depth != "grounded" && t.Depth != "research") || len(t.Citations) == 0 || len(t.Citations) > 6 {
		return false
	}
	seen := map[string]bool{}
	for _, p := range t.Citations {
		if p.ID == "" || seen[p.ID] || p.SourceID == "" || !visibleScope(p.Title) || !visibleScope(p.Revision) || p.Authority == "" || p.Historical == nil ||
			len(p.Date) == 0 || (string(p.Date) != "null" && p.Date[0] != '"') || !visibleScope(p.Quote) ||
			!passageLine.MatchString(p.Locator) || !contentDigest.MatchString(p.Digest) || fmt.Sprintf("%x", sha256.Sum256([]byte(p.Quote))) != p.ExcerptDigest {
			return false
		}
		seen[p.ID] = true
	}
	return true
}

func writePassages(b *strings.Builder, passages []ChatCitation) {
	for i, p := range passages {
		fmt.Fprintf(b, "\n[%d] %s · %s · %s\n%s", i+1, p.Title, p.Revision, p.Locator, p.Quote)
	}
}

// Only literal ASCII digits inside brackets count. Check canonical spelling
// before indexing. A reference to the same passage twice still uses it once.
func writeUsage(b *strings.Builder, first, second ChatTurn) {
	usage := make([]int, len(first.Citations))
	if len(usage) == 0 {
		b.WriteString("No frozen passages.\n")
	} else {
		b.WriteString("Literal [n] references only. Check the passages against each answer.\n")
	}
	for i, t := range []ChatTurn{first, second} {
		var invalid []string
		for _, ref := range references.FindAllString(t.Answer, -1) {
			n, err := strconv.Atoi(ref[1 : len(ref)-1])
			if err != nil || ref[1] == '0' || n > len(usage) {
				invalid = append(invalid, ref)
				continue
			}
			usage[n-1] |= 1 << i
		}
		if len(invalid) > 0 {
			fmt.Fprintf(b, "Invalid (%s) %s\n", t.Model, strings.Join(invalid, " "))
		}
	}
	for _, group := range []struct {
		mask  int
		label string
	}{{3, "Both answers"}, {1, "Original only"}, {2, "Second opinion only"}, {0, "Uncited"}} {
		var ids []string
		for j, mask := range usage {
			if mask == group.mask {
				ids = append(ids, fmt.Sprintf("[%d]", j+1))
			}
		}
		if len(ids) > 0 {
			fmt.Fprintf(b, "%s %s\n", group.label, strings.Join(ids, " "))
		}
	}
}
