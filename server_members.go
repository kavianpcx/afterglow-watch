package main

import "net/http"

// Requires s.mu. In-flight work is cancelled when a participant loses access.
func (s *watchServer) removeMemberLocked(rm *room, token string, kicked bool) {
	m := rm.members[token]
	if rm.pending != nil && rm.pending.owner == m.ID && (kicked || rm.pending.Status == "preparing") {
		s.clearProposal(rm)
	}
	delete(rm.members, token)
	for i, existing := range rm.order {
		if existing == token {
			rm.order = append(rm.order[:i], rm.order[i+1:]...)
			break
		}
	}
}

func (s *watchServer) memberAction(w http.ResponseWriter, r *http.Request, code string) {
	var req struct {
		MemberID string `json:"memberId"`
		Action   string `json:"action"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	rm, actor, status := s.enter(r, code)
	if status != 0 {
		enterError(w, status)
		return
	}
	if s.roomMode != modeShared || !actor.Host {
		problem(w, http.StatusForbidden, "Only the Shared room host can manage members.")
		return
	}
	for token, target := range rm.members {
		if target.ID != req.MemberID || target.Host {
			continue
		}
		switch req.Action {
		case "grant":
			target.CanAddMedia = true
		case "revoke":
			target.CanAddMedia = false
			if rm.pending != nil && rm.pending.owner == target.ID {
				s.clearProposal(rm)
			}
		case "kick":
			s.removeMemberLocked(rm, token, true)
		default:
			problem(w, http.StatusBadRequest, "Choose an available member action.")
			return
		}
		apiJSON(w, http.StatusOK, map[string]bool{"ok": true})
		return
	}
	problem(w, http.StatusNotFound, "That room member is no longer available.")
}
